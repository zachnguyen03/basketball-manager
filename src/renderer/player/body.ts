import * as THREE from 'three'
import type { PlayerInfo } from '../../engine/types'
import { BONES, type BoneName } from './bones'

export interface BodyShape { H: number; g: number; muscle: number; armLen: number }
export type BodyPart = 'torso' | 'neck' | 'armL' | 'armR' | 'legL' | 'legR'
export const BODY_PARTS: readonly BodyPart[] = ['torso', 'neck', 'armL', 'armR', 'legL', 'legR']

const SEGS = 16
/** Skin texture v where the white sock band starts; only leg parts map into [SOCK_V, 1]. */
export const SOCK_V = 0.8 // crew socks to mid-shin (~0.15H)
type UvMap = (part: BodyPart, u: number, v: number) => [number, number]
const bodyUV: UvMap = (part, u, v) => (part === 'legL' || part === 'legR' ? [u, 0.5 + 0.5 * v] : [u, 0.5 * v]) // legs: upper half of the skin texture, everything else: lower half
const BLEND = 0.25 // joint blend half-width as a fraction of the shorter adjacent segment
const SHOULDER = 0.25 // shoulder swings ~180 degrees: a tighter blend keeps rings from sitting at 50/50 across the whole arc
const BEND = 0.4 // same for elbow, knee and shoulder: wider, so a deep bend spreads over several ring gaps
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

export function shapeOf(info: PlayerInfo): BodyShape {
  const H = info.heightIn / 12
  return {
    H,
    g: Math.sqrt((703 * info.weightLb) / (info.heightIn * info.heightIn) / 25),
    muscle: clamp((info.r.strength - 40) / 55, 0, 1),
    armLen: info.wingspanIn / 24 - 0.11 * H,
  }
}

/** Hermite spline through [x, ...values] rows sorted by ascending x (Catmull-Rom tangents). */
function interp(p: number[][], x: number): number[] {
  const n = p.length
  let i = 0
  while (i < n - 2 && x > p[i + 1][0]) i++
  const x0 = p[i][0], x1 = p[i + 1][0], dx = x1 - x0, u = clamp((x - x0) / dx, 0, 1)
  const h00 = 2 * u ** 3 - 3 * u * u + 1, h10 = u ** 3 - 2 * u * u + u, h01 = -2 * u ** 3 + 3 * u * u, h11 = u ** 3 - u * u
  return p[i].slice(1).map((v0, k) => {
    const v1 = p[i + 1][k + 1]
    const m0 = i > 0 ? (v1 - p[i - 1][k + 1]) / (x1 - p[i - 1][0]) : (v1 - v0) / dx
    const m1 = i + 2 < n ? (p[i + 2][k + 1] - v0) / (p[i + 2][0] - x0) : (v1 - v0) / dx
    return h00 * v0 + h10 * dx * m0 + h01 * v1 + h11 * dx * m1
  })
}

interface Joint { bone: BoneName; s: number; w: number }
type Influence = [number, number][]

/** Chain weights at coordinate s: joint k+1 takes over from the bone before it with smoothstep(-w, w) around its position. */
function chainWeights(chain: Joint[], s: number): Influence {
  const out: Influence = []
  let carry = 1
  chain.forEach((j, k) => {
    const next = k + 1 < chain.length ? smooth(chain[k + 1].s - chain[k + 1].w, chain[k + 1].s + chain[k + 1].w, s) : 0
    out.push([BONES.indexOf(j.bone), carry * (1 - next)])
    carry *= next
  })
  return out
}

interface Ring { y: number; cx: number; cz: number; hw: number; hd: number; v: number; infl: Influence }

interface PartDef { rings: Ring[]; dy: 1 | -1 }

/** Rest-pose world (root-local) joint heights and spacing, read from the rig. */
function skeletonFrame(bones: Record<BoneName, THREE.Bone>) {
  const root = bones.Hips.parent!
  root.updateMatrixWorld(true)
  const p = (n: BoneName) => root.worldToLocal(bones[n].getWorldPosition(new THREE.Vector3()))
  const len = (a: BoneName, b: BoneName) => p(a).distanceTo(p(b))
  return { p, len }
}

function buildPart(part: BodyPart, frame: ReturnType<typeof skeletonFrame>, shape: BodyShape): PartDef {
  const { H, g, muscle: m, armLen } = shape
  const { p, len } = frame
  const side = part.endsWith('L') ? 'L' : 'R'
  const B = (n: string) => `${n}${side}` as BoneName
  /** Joint at `bone`'s rest height along the chain (sgn 1 = chain runs up, -1 = down); `adj` = the shorter adjacent segment. */
  const joint = (bone: BoneName, adj: number, sgn: 1 | -1, blend = BLEND): Joint => ({ bone, s: sgn * p(bone).y, w: blend * adj })
  const root = (bone: BoneName): Joint => ({ bone, s: 0, w: 0 })
  const mk = (ys0: number[], dy: 1 | -1, prof: (y: number) => [number, number, number], chain: Joint[]): PartDef => {
    // Replace the uniform rings inside each wide joint band with 7 evenly spaced ones (6 gaps across 2w), endpoints kept.
    const lo = Math.min(ys0[0], ys0[ys0.length - 1]), hi = Math.max(ys0[0], ys0[ys0.length - 1])
    const bands = chain.filter((j) => j.w > 0.02 * H).map((j) => [dy * j.s, j.w])
    const ys = ys0.filter((y, i) => i === 0 || i === ys0.length - 1 || !bands.some(([c, w]) => Math.abs(y - c) <= w))
    for (const [c, w] of bands) for (let k = 0; k <= 6; k++) { const y = c - w + (k * w) / 3; if (y > lo && y < hi) ys.push(y) }
    ys.sort((a, b) => dy * (a - b))
    const y0 = ys[0], y1 = ys[ys.length - 1]
    return {
      dy,
      rings: ys.map((y) => { const [hw, hd, cx] = prof(y); return { y, cx, cz: 0, hw, hd, v: (y - y0) / (y1 - y0), infl: chainWeights(chain, dy * y) } }),
    }
  }
  const lin = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1))

  if (part === 'torso') {
    const pts = [
      // V-taper: narrow pelvis and waist, lats flaring to a broad chest, trapezius sloping to the neck
      [0.46, 0.084, 0.058], [0.50, 0.090, 0.062], [0.56, 0.080 + 0.004 * m, 0.057], [0.62, 0.072, 0.052],
      [0.69, 0.086 + 0.006 * m, 0.057], [0.75, 0.106 + 0.014 * m, 0.061 + 0.004 * m], [0.80, 0.112 + 0.012 * m, 0.057 + 0.004 * m], [0.82, 0.086 + 0.006 * m, 0.048], [0.845, 0.058, 0.03],
    ]
    const hs = len('Hips', 'Spine'), sc = len('Spine', 'Chest')
    const chain = [root('Hips'), joint('Spine', Math.min(hs, sc), 1), joint('Chest', Math.min(sc, len('Chest', 'Neck')), 1)]
    return mk(lin(0.46 * H, 0.84 * H, 28), 1, (y) => { const [hw, hd] = interp(pts, y / H); return [hw * g * H, hd * g * H, 0] }, chain)
  }
  if (part === 'neck') {
    const chain = [root('Chest'), joint('Neck', len('Chest', 'Neck'), 1)]
    const ng = Math.sqrt(g)
    return mk(lin(0.80 * H, 0.865 * H, 6), 1, (y) => { const f = (y / H - 0.80) / 0.065; return [(0.030 - 0.005 * f) * ng * H, (0.031 - 0.004 * f) * ng * H, 0] }, chain)
  }
  if (part === 'armL' || part === 'armR') {
    const ysh = p(B('Shoulder')).y, cx = p(B('UpperArm')).x
    const pts = ([ // [u = distance below the shoulder / armLen, radius / H, muscle bulge, depth / width]
      [-0.07, 0.03, 0, 1], [0, 0.04, 0.006, 1], [0.08, 0.041, 0.007, 0.9], [0.18, 0.034, 0.005, 0.85], [0.28, 0.034, 0.004, 0.8], [0.42, 0.027, 0, 0.45], [0.52, 0.032, 0.004, 0.7], [0.64, 0.025, 0.002, 0.85], [0.75, 0.019, 0, 0.9],
    ]).map(([u, r, k, ar]) => [ysh / H - (u * armLen) / H, r, k, ar]).reverse()
    const ua = len(B('UpperArm'), B('ForeArm')), fa = len(B('ForeArm'), B('Hand'))
    const chain: Joint[] = [
      root('Chest'),
      { bone: B('Shoulder'), s: -(ysh + 0.03 * H), w: 0.012 * H },
      { bone: B('UpperArm'), s: -ysh, w: SHOULDER * ua },
      joint(B('ForeArm'), Math.min(ua, fa), -1, BEND),
      joint(B('Hand'), 0.25 * fa, -1),
    ]
    return mk(lin(ysh - 0.015 * H, p(B('Hand')).y, 26), -1, (y) => { const [r, k, ar] = interp(pts, y / H); const rr = (r + m * k) * g * H; return [rr, ar * rr, cx] }, chain)
  }
  const x = p(B('UpLeg')).x
  const pts = [
    [0.06, 0.025, 1], [0.12, 0.031, 1], [0.20, 0.041 + 0.005 * m, 0.8], [0.265, 0.036, 0.5], [0.33, 0.048 + 0.004 * m, 0.85],
    [0.42, 0.057 + 0.008 * m, 1.05], [0.50, 0.047, 1.1], [0.54, 0.036, 1.05], // top tucked inside the pelvis: no hip lumps through the shorts
  ]
  const ul = len(B('UpLeg'), B('Leg')), ll = len(B('Leg'), B('Foot'))
  const chain = [root('Hips'), joint(B('UpLeg'), ul, -1), joint(B('Leg'), Math.min(ul, ll), -1, BEND), joint(B('Foot'), ll, -1)]
  return mk(lin(0.54 * H, 0.06 * H, 30), -1, (y) => { const [r, ar] = interp(pts, y / H); return [r * g * H, r * ar * g * H, x] }, chain)
}

const CAPS: [number, number][] = [[0.35, 0.85], [0.7, 0.5], [0.95, 0]] // [offset as a fraction of the ring's depth, radius scale]

interface Arrays { pos: number[]; uv: number[]; idx: number[]; si: number[]; sw: number[] }

function emit(def: PartDef, out: Arrays, scaleAt: (t: number) => number, uvAt: (u: number, v: number) => [number, number]) {
  const first = def.rings[0], last = def.rings[def.rings.length - 1]
  // cap rings keep the end ring's weights, so each dome moves rigidly
  const cap = (r: Ring, sgn: 1 | -1): Ring[] => CAPS.map(([o, s]) => {
    const y = r.y + sgn * def.dy * o * r.hd
    return { ...r, y, hw: r.hw * s, hd: r.hd * s }
  })
  const rings: Ring[] = [...cap(first, -1).reverse(), ...def.rings, ...cap(last, 1)]
  const base = out.pos.length / 3
  for (const r of rings) {
    const k = scaleAt(r.v)
    // top four influences, renormalised
    const inf = [...r.infl].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = inf.reduce((a, b) => a + b[1], 0)
    for (let j = 0; j <= SEGS; j++) {
      const u = j / SEGS, a = u * Math.PI * 2
      out.pos.push(r.cx + r.hw * k * Math.sin(a), r.y, r.cz + r.hd * k * Math.cos(a))
      out.uv.push(...uvAt(u, r.v))
      for (let q = 0; q < 4; q++) { out.si.push(inf[q]?.[0] ?? 0); out.sw.push(inf[q] ? inf[q][1] / sum : 0) }
    }
  }
  const W = SEGS + 1
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < SEGS; j++) {
      const a = base + i * W + j, b = a + 1, c = a + W, d = c + 1
      if (def.dy > 0) out.idx.push(a, b, c, b, d, c)
      else out.idx.push(a, c, b, b, c, d)
    }
  }
}

function toGeometry(out: Arrays): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2))
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out.si, 4))
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(out.sw, 4))
  geo.setIndex(out.idx)
  geo.computeVertexNormals()
  // weld normals across the u = 0/1 seam
  const n = geo.getAttribute('normal'), W = SEGS + 1
  for (let i = 0; i < n.count; i += W) {
    const x = n.getX(i) + n.getX(i + SEGS), y = n.getY(i) + n.getY(i + SEGS), z = n.getZ(i) + n.getZ(i + SEGS)
    const l = Math.hypot(x, y, z) || 1
    n.setXYZ(i, x / l, y / l, z / l); n.setXYZ(i + SEGS, x / l, y / l, z / l)
  }
  return geo
}

/** Same lofts as the body, radii scaled by `inflate(part, v)` and limited to `parts`. */
export function loftParts(
  bones: Record<BoneName, THREE.Bone>, shape: BodyShape, parts: BodyPart[], inflate: (part: BodyPart, t: number) => number, uv: UvMap = (_p, u, v) => [u, v],
): THREE.BufferGeometry {
  const out: Arrays = { pos: [], uv: [], idx: [], si: [], sw: [] }
  const frame = skeletonFrame(bones)
  for (const part of parts) emit(buildPart(part, frame, shape), out, (t) => inflate(part, t), (u, v) => uv(part, u, v))
  return toGeometry(out)
}

export const buildBodyGeometry = (bones: Record<BoneName, THREE.Bone>, shape: BodyShape): THREE.BufferGeometry =>
  loftParts(bones, shape, [...BODY_PARTS], () => 1, bodyUV)

export function buildBody(bones: Record<BoneName, THREE.Bone>, shape: BodyShape, skin: THREE.Material): THREE.SkinnedMesh {
  const root = bones.Hips.parent!
  const mesh = new THREE.SkinnedMesh(buildBodyGeometry(bones, shape), skin)
  mesh.castShadow = true; mesh.frustumCulled = false
  mesh.name = 'Body'
  root.add(mesh)
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton(BONES.map((n) => bones[n])))
  return mesh
}
