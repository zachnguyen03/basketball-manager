/**
 * Clip DSL + baker. No DOM needed (runs in node tests).
 *
 * Authoring a clip (see clipDefs/base.ts):
 *   { name, duration, loop, keys: [[t, pose], ...], markers?, strideFt? }
 *   - t in seconds. Loop clips: keys in [0, duration), the last key blends back into the first (wraps).
 *     One-shots: first key at 0, last at duration; ends clamp.
 *   - pose = { BoneName: [xDeg, yDeg, zDeg] (XYZ Euler), hipsY, hipsZ } (hips offsets are fractions of H).
 *     A bone missing from a key keeps its previous value; missing from every key = no track (stays free for layering).
 *   - Axis reminders (rest = standing, arms hanging, faces +Z): UpLeg +X = leg back, -X = hip flexion; Leg +X = knee flexion;
 *     UpperArm -X = raise forward; ForeArm -X = elbow flexion; Spine/Chest +X = lean forward;
 *     left limb +Z = outward, right limb -Z = outward. Hip lowering must be matched by knee bend (hipsY -.06 ~ knee 55).
 *   - Handed clips: add the name to HANDED; the library also gets `${name}_m` (L/R mirrored).
 *   - Register a def array in DEF_SETS below.
 */
import * as THREE from 'three'
import { BONES, LOWER, UPPER, type BoneName } from './rig'
import { baseDefs } from './clipDefs/base'
import { actionDefs, ACTION_HANDED } from './clipDefs/actions'

export type Deg3 = [number, number, number]
export type Pose = { [K in BoneName]?: Deg3 } & { hipsY?: number; hipsZ?: number }
export interface ClipDef {
  name: string
  duration: number
  loop: boolean
  keys: [t: number, pose: Pose][]
  markers?: Record<string, number>
  /** Feet travel per cycle (ft) at H = 6.6. */
  strideFt?: number
}
export interface LibraryEntry { def: ClipDef; full: THREE.AnimationClip; lower: THREE.AnimationClip; upper: THREE.AnimationClip }

export const HANDED = new Set(['dribbleR', 'slideL', 'closeout', ...ACTION_HANDED])
const DEF_SETS: ClipDef[][] = [baseDefs, actionDefs]

const FPS = 30
const D2R = Math.PI / 180
const mod = (a: number, n: number) => ((a % n) + n) % n

/** Per-key values of one channel; missing keys carry the previous value, else the next, else 0. */
function channel(def: ClipDef, get: (p: Pose) => number | undefined): number[] | null {
  const raw = def.keys.map(([, p]) => get(p))
  if (raw.every((v) => v === undefined)) return null
  const first = raw.find((v) => v !== undefined)!
  const out: number[] = []
  raw.forEach((v, i) => out.push(v ?? (i > 0 ? out[i - 1] : first)))
  return out
}

/**
 * Catmull-Rom over key values as cubic Hermite with time-scaled tangents, so uneven key spacing
 * eases evenly (uniform spacing reduces to the classic formula). Loops wrap neighbours, one-shots clamp.
 */
function sample(vals: number[], times: number[], loop: boolean, dur: number, t: number): number {
  const n = vals.length
  if (n === 1) return vals[0]
  if (loop && t >= dur - 1e-9) t = 0
  let i = -1
  for (let k = 0; k < n; k++) if (times[k] <= t + 1e-9) i = k
  if (!loop) {
    if (i < 0) return vals[0]
    if (i >= n - 1) return vals[n - 1]
  }
  const idx = (k: number) => (loop ? mod(k, n) : Math.min(Math.max(k, 0), n - 1))
  const time = (k: number) => times[idx(k)] + (loop ? Math.floor(k / n) * dur : 0)
  const [t0, t1, t2, t3] = [time(i - 1), time(i), time(i + 1), time(i + 2)]
  const [p0, p1, p2, p3] = [vals[idx(i - 1)], vals[idx(i)], vals[idx(i + 1)], vals[idx(i + 2)]]
  const h = t2 - t1
  if (h <= 0) return p1
  const u = (t - t1) / h
  // Slope at each end of the segment; wrap through the neighbours in loops, one-sided at clamped ends.
  const m1 = loop || i > 0 ? (p2 - p0) / (t2 - t0 || 1) : (p2 - p1) / h
  const m2 = loop || i + 2 < n ? (p3 - p1) / (t3 - t1 || 1) : (p2 - p1) / h
  const u2 = u * u, u3 = u2 * u
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * h * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * h * m2
}

export function bake(def: ClipDef, H: number): THREE.AnimationClip {
  const keyT = def.keys.map(([t]) => t)
  const times: number[] = []
  for (let i = 0; i / FPS < def.duration - 1e-9; i++) times.push(i / FPS)
  times.push(def.duration)
  const at = (vals: number[]) => times.map((t) => sample(vals, keyT, def.loop, def.duration, t))
  const tracks: THREE.KeyframeTrack[] = []

  for (const bone of BONES) {
    const ch = [0, 1, 2].map((c) => channel(def, (p) => p[bone]?.[c]))
    if (ch.every((c) => !c)) continue
    const [x, y, z] = ch.map((c) => at(c ?? def.keys.map(() => 0)))
    const values: number[] = []
    const q = new THREE.Quaternion(), prev = new THREE.Quaternion(), e = new THREE.Euler()
    times.forEach((_, i) => {
      q.setFromEuler(e.set(x[i] * D2R, y[i] * D2R, z[i] * D2R, 'XYZ'))
      if (i > 0 && q.dot(prev) < 0) q.set(-q.x, -q.y, -q.z, -q.w)
      prev.copy(q); values.push(q.x, q.y, q.z, q.w)
    })
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values))
  }

  const hy = channel(def, (p) => p.hipsY), hz = channel(def, (p) => p.hipsZ)
  if (hy || hz) {
    const ys = at(hy ?? def.keys.map(() => 0)), zs = at(hz ?? def.keys.map(() => 0))
    const values = times.flatMap((_, i) => [0, 0.53 * H + ys[i] * H, zs[i] * H])
    tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, values))
  }
  return new THREE.AnimationClip(def.name, def.duration, tracks)
}

const swapLR = (b: string) => (b.endsWith('L') ? b.slice(0, -1) + 'R' : b.endsWith('R') ? b.slice(0, -1) + 'L' : b)
const neg = (v: number) => (v === 0 ? 0 : -v)

export function mirror(def: ClipDef): ClipDef {
  const keys = def.keys.map(([t, pose]) => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(pose)) {
      out[Array.isArray(v) ? swapLR(k) : k] = Array.isArray(v) ? [v[0], neg(v[1]), neg(v[2])] : v
    }
    return [t, out as Pose] as [number, Pose]
  })
  return { ...def, name: def.name.endsWith('_m') ? def.name.slice(0, -2) : def.name + '_m', keys }
}

export function split(clip: THREE.AnimationClip): { lower: THREE.AnimationClip; upper: THREE.AnimationClip } {
  const part = (names: readonly BoneName[]) =>
    new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.filter((t) => (names as readonly string[]).includes(t.name.split('.')[0])))
  return { lower: part(LOWER), upper: part(UPPER) }
}

/** Baked libraries by height in inches: players' heights are whole inches, so the bake is exact and shared. */
const libraryCache = new Map<number, Map<string, LibraryEntry>>()

export function buildLibrary(H: number): Map<string, LibraryEntry> {
  const inches = Math.round(H * 12)
  const cached = libraryCache.get(inches)
  if (cached) return cached
  const lib = new Map<string, LibraryEntry>()
  const add = (def: ClipDef) => {
    const full = bake(def, inches / 12)
    lib.set(def.name, { def, full, ...split(full) })
  }
  for (const def of DEF_SETS.flat()) {
    add(def)
    if (HANDED.has(def.name)) add(mirror(def))
  }
  libraryCache.set(inches, lib)
  return lib
}
