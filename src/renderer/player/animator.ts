import * as THREE from 'three'
import type { Action, Hand } from '../../engine/types'
import type { BoneName, Rig } from './rig'
import { HANDED, type LibraryEntry } from './clips'
import { dribbleBallPos, floorSpot, type DribbleCtx } from './dribble'
import { solveTwoBone } from './ik'

export interface AnimInput {
  /** Sim seconds, already × speed. */
  dt: number
  now: number
  /** ft/s relative to facing; side positive = character's left. */
  velLocal: { fwd: number; side: number }
  action: Action
  upper: 'armSwing' | 'dribble' | 'hold' | 'defense'
  dribble?: { phase: number; hand: Hand; /** Seconds per bounce, for the floor-spot velocity lead. */ period?: number }
  lookAt?: THREE.Vector3
  /** World positions the ball should be held at, per hand. */
  ik?: { L?: THREE.Vector3; R?: THREE.Vector3; weight: number }
}

type LayerMode = 'armSwing' | 'dribbleR' | 'dribbleR_m' | 'hold' | 'defenseHands'
const MODES: LayerMode[] = ['armSwing', 'dribbleR', 'dribbleR_m', 'hold', 'defenseHands']
const LOCO = ['idle', 'jog', 'sprint', 'backpedal', 'slideL', 'slideL_m']
const D2R = Math.PI / 180
const clamp = (x: number, a: number, b: number) => Math.min(Math.max(x, a), b)
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
const wrap = (x: number, n: number) => ((x % n) + n) % n

const ENTER_FADE: Record<string, number> = {
  dribbleMove: 0.08, shoot: 0.12, layup: 0.15, dunk: 0.15, pass: 0.08, catch: 0.1, contest: 0.1,
  rebound: 0.1, boxOut: 0.2, screen: 0.25, stumble: 0.08, closeout: 0.12,
}
const EXIT_FADE = 0.25
const UPPER_ONLY = new Set(['pass', 'catch'])

function upperFade(from: LayerMode, to: LayerMode): number {
  if (to === 'defenseHands') return 0.2
  const dr = (m: LayerMode) => m.startsWith('dribble')
  if ((from === 'armSwing' && dr(to)) || (to === 'armSwing' && dr(from))) return 0.18
  if ((dr(from) && to === 'hold') || (from === 'hold' && dr(to))) return 0.12
  return dr(from) && dr(to) ? 0.12 : 0.15
}

function clipName(a: Action): string | null {
  const v = a.variant
  let n: string
  switch (a.kind) {
    case 'shoot': n = v === 'ft' ? 'freeThrow' : v === 'stepback' ? 'pullup' : v; break
    case 'layup': case 'dunk': n = v; break
    case 'dribbleMove': n = v === 'stepback' ? 'stepbackMove' : v; break
    case 'pass': n = `${v}Pass`; break
    case 'catch': n = 'catchBall'; break
    case 'rebound': n = 'reboundJump'; break
    case 'screen': n = 'screenSet'; break
    case 'contest': case 'stumble': case 'closeout': case 'boxOut': n = a.kind; break
    default: return null
  }
  return a.hand === 'L' && HANDED.has(n) ? `${n}_m` : n
}

interface Layered { entry: LibraryEntry; lower: THREE.AnimationAction; upper: THREE.AnimationAction }
interface Shot { key: string; name: string; layered: Layered; full: boolean; t: number; w: number; target: 0 | 1; fade: number }

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler()
const POST_BONES: BoneName[] = ['Neck', 'Head', 'UpperArmL', 'ForeArmL', 'UpperArmR', 'ForeArmR']

/** One per on-court player: blends locomotion/upper/one-shot layers on one mixer, then runs look-at and hand IK. */
export class Animator {
  private mixer: THREE.AnimationMixer
  private acts = new Map<string, Layered>()
  private weightRec: Record<string, number> = {}
  private shots: Shot[] = []
  private warned = new Set<string>()
  /** Shared locomotion cycle phase (cycles). Public so the Lab can scrub it. */
  phase = 0
  private idleT = 0
  private holdT = 0
  private defT = 0
  private modeW: Record<LayerMode, number> = { armSwing: 1, dribbleR: 0, dribbleR_m: 0, hold: 0, defenseHands: 0 }
  private modeTarget: LayerMode = 'armSwing'
  private modeRate = 1 / 0.15
  private dphase = 0
  private lastDribble: { phase: number; hand: Hand; speed: number; move?: string } | null = null
  private release = new THREE.Vector3()
  private hasRelease = false
  /** Floor contact spot captured with the release: fixed in world space for the whole bounce. */
  private floorFix = new THREE.Vector3()
  private hasFloor = false
  private sockTmp = new THREE.Vector3()
  private vel = { fwd: 0, side: 0 }
  private period = 0.5
  private lastPhase = 0
  private dhand: Hand = 'R'
  private animated = POST_BONES.map(() => new THREE.Quaternion())
  private yaw = 0
  private pitch = 0

  constructor(private rig: Rig, lib: Map<string, LibraryEntry>) {
    this.mixer = new THREE.AnimationMixer(rig.root)
    const mk = (clip: THREE.AnimationClip) => {
      const a = this.mixer.clipAction(clip)
      a.timeScale = 0; a.play(); a.setEffectiveWeight(0)
      return a
    }
    for (const [name, entry] of lib) this.acts.set(name, { entry, lower: mk(entry.lower), upper: mk(entry.upper) })
  }

  /** Current nonzero layer weights, keyed `lower.<clip>` / `upper.<clip>`. */
  weights(): Record<string, number> { return { ...this.weightRec } }

  socket(hand: Hand, out = new THREE.Vector3()): THREE.Vector3 { return this.rig.sockets[hand].getWorldPosition(out) }

  /** Ball position for the current dribble (null when not dribbling). Call after update(). */
  dribbleBall(): THREE.Vector3 | null {
    const d = this.lastDribble
    return d ? dribbleBallPos(d.phase, d.hand, this.ctx(d.hand, d.speed, d.move)) : null
  }

  private ctx(hand: Hand, speed: number, move?: string): DribbleCtx {
    return { socket: this.socket(hand, this.sockTmp), release: this.release, floor: this.hasFloor ? this.floorFix : this.floorNow(hand, speed, move) }
  }

  /** Floor spot for the current root pose, led by the ground velocity over the .42-period down leg. */
  private floorNow(hand: Hand, speed: number, move?: string): THREE.Vector3 {
    const { root, bones } = this.rig
    const q = root.getWorldQuaternion(_q)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q), left = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const feet = bones.FootL.getWorldPosition(new THREE.Vector3()).add(bones.FootR.getWorldPosition(_w)).multiplyScalar(0.5)
    const rootPos = root.getWorldPosition(new THREE.Vector3()); rootPos.y = 0
    const f = floorSpot(rootPos, fwd, left.clone().negate(), hand, speed, move, feet)
    const lead = 0.42 * this.period
    return f.addScaledVector(fwd, this.vel.fwd * lead).addScaledVector(left, this.vel.side * lead)
  }

  /** Release capture: the ball's up-leg start (socket) and the floor spot it will hit, both frozen until the next cycle. */
  private captureRelease(hand: Hand, speed: number, move?: string): void {
    this.socket(hand, this.release); this.hasRelease = true
    this.floorFix.copy(this.floorNow(hand, speed, move)); this.hasFloor = true
  }

  update(input: AnimInput): void {
    const { dt } = input
    const { fwd, side } = input.velLocal
    this.vel = input.velLocal
    if (input.dribble?.period) this.period = input.dribble.period
    const s = Math.hypot(fwd, side)
    const want = new Map<THREE.AnimationAction, number>()
    const rec: Record<string, number> = {}
    const put = (layer: 'lower' | 'upper', name: string, w: number) => {
      if (w <= 1e-4) return
      const a = this.acts.get(name)![layer]
      want.set(a, (want.get(a) ?? 0) + w)
      rec[`${layer}.${name}`] = (rec[`${layer}.${name}`] ?? 0) + w
    }

    // --- one-shots ---
    this.updateShots(input)
    let sumAll = 0
    for (const sh of this.shots) sumAll += sh.w
    const norm = sumAll > 1 ? 1 / sumAll : 1
    let sumFull = 0
    for (const sh of this.shots) if (sh.full) sumFull += sh.w * norm
    const lowerBase = Math.max(0, 1 - sumFull), upperBase = Math.max(0, 1 - sumAll * norm)
    for (const sh of this.shots) {
      if (sh.full) put('lower', sh.name, sh.w * norm)
      put('upper', sh.name, sh.w * norm)
    }

    // --- locomotion blend ---
    const a = Math.atan2(side, fwd)
    let wf = Math.max(0, Math.cos(a)), wb = Math.max(0, -Math.cos(a)), wl = Math.max(0, Math.sin(a)), wr = Math.max(0, -Math.sin(a))
    const dsum = wf + wb + wl + wr || 1
    wf /= dsum; wb /= dsum; wl /= dsum; wr /= dsum
    const m = smooth(0.5, 4, s), k = smooth(10, 20, s)
    const loco: Record<string, number> = {
      idle: 1 - m, jog: m * wf * (1 - k), sprint: m * wf * k, backpedal: m * wb, slideL: m * wl, slideL_m: m * wr,
    }
    let strideSum = 0, wSum = 0
    for (const n of LOCO) {
      const stride = this.acts.get(n)?.entry.def.strideFt
      if (n !== 'idle' && stride) { strideSum += loco[n] * stride; wSum += loco[n] }
    }
    const stride = ((wSum > 1e-3 ? strideSum / wSum : 9) * this.rig.H) / 6.6
    this.phase = wrap(this.phase + (dt * s) / stride, 1)
    this.idleT += dt; this.holdT += dt; this.defT += dt

    // --- upper mode ramp ---
    const target: LayerMode =
      input.upper === 'dribble' ? (input.dribble?.hand === 'L' ? 'dribbleR_m' : 'dribbleR')
        : input.upper === 'hold' ? 'hold' : input.upper === 'defense' ? 'defenseHands' : 'armSwing'
    if (target !== this.modeTarget) { this.modeRate = 1 / upperFade(this.modeTarget, target); this.modeTarget = target }
    let msum = 0
    for (const md of MODES) {
      this.modeW[md] = clamp(this.modeW[md] + (md === target ? 1 : -1) * dt * this.modeRate, 0, 1)
      msum += this.modeW[md]
    }
    if (msum > 0) for (const md of MODES) this.modeW[md] /= msum
    if (input.dribble) this.dphase = input.dribble.phase

    for (const n of LOCO) {
      put('lower', n, lowerBase * loco[n])
      put('upper', n, upperBase * this.modeW.armSwing * loco[n])
    }
    for (const md of MODES) if (md !== 'armSwing') put('upper', md, upperBase * this.modeW[md])

    // --- clip times ---
    for (const n of LOCO) {
      const l = this.acts.get(n)
      if (!l) continue
      const d = l.entry.def.duration, t = n === 'idle' ? wrap(this.idleT, d) : this.phase * d
      l.lower.time = t; l.upper.time = t
    }
    const setT = (n: string, t: number) => { const l = this.acts.get(n)!; l.upper.time = wrap(t, l.entry.def.duration) }
    for (const n of ['dribbleR', 'dribbleR_m']) setT(n, this.dphase * this.acts.get(n)!.entry.def.duration)
    setT('hold', this.holdT); setT('defenseHands', this.defT)
    for (const sh of this.shots) { sh.layered.lower.time = sh.t; sh.layered.upper.time = sh.t }

    this.weightRec = rec
    for (const l of this.acts.values()) {
      l.lower.setEffectiveWeight(want.get(l.lower) ?? 0)
      l.upper.setEffectiveWeight(want.get(l.upper) ?? 0)
    }

    // --- apply + post-pass ---
    // The mixer skips writing a property whose animated value is unchanged, so undo last frame's post-pass edits ourselves.
    POST_BONES.forEach((b, i) => this.rig.bones[b].quaternion.copy(this.animated[i]))
    this.mixer.update(0)
    POST_BONES.forEach((b, i) => this.animated[i].copy(this.rig.bones[b].quaternion))
    this.rig.root.updateMatrixWorld(true)
    this.lookAt(input.lookAt, dt)

    // Dribble IK/ball follow the mode weights (not input.dribble) so they fade with the pose.
    const move = input.action.kind === 'dribbleMove' ? input.action.variant : undefined
    if (input.dribble) this.dhand = input.dribble.hand
    const dribbleW = this.modeW.dribbleR + this.modeW.dribbleR_m
    if (dribbleW > 0) {
      const p = this.dphase
      // One release per cycle: reset on wrap / contact approach; late-capture from the current socket if the window was skipped.
      if (p < this.lastPhase - 0.01 || p >= 0.88) this.hasRelease = this.hasFloor = false
      this.lastPhase = p
      if (!this.hasRelease && p > 0.08 && p < 0.88) { this.captureRelease(this.dhand, s, move) }
      for (const [h, w] of [['R', this.modeW.dribbleR], ['L', this.modeW.dribbleR_m]] as const) {
        if (w <= 0) continue
        this.holdBall(h, dribbleBallPos(p, h, this.ctx(h, s, move)), dribbleIk(p) * w * upperBase)
      }
    }
    if (input.ik) for (const h of ['L', 'R'] as const) { const p = input.ik[h]; if (p) this.holdBall(h, p, input.ik.weight) }

    this.rig.root.updateMatrixWorld(true)
    if (dribbleW > 0) {
      this.lastDribble = { phase: this.dphase, hand: this.dhand, speed: s, move }
      if (this.dphase <= 0.08) { this.captureRelease(this.dhand, s, move) }
    } else { this.lastDribble = null; this.hasFloor = false }
  }

  private updateShots(input: AnimInput): void {
    const { dt, now, action } = input
    const name = clipName(action)
    const layered = name ? this.acts.get(name) : undefined
    if (name && !layered && !this.warned.has(name)) { this.warned.add(name); console.warn(`animator: missing clip "${name}"`) }
    const key = layered ? `${action.kind}|${action.variant}|${action.start}` : null
    let cur = this.shots.find((s) => s.key === key)
    if (key && layered && !cur) {
      const fade = ENTER_FADE[action.kind] ?? 0.12
      for (const o of this.shots) { o.target = 0; o.fade = fade }
      cur = { key, name: name!, layered, full: !UPPER_ONLY.has(action.kind), t: 0, w: 0, target: 1, fade }
      this.shots.push(cur)
    }
    for (const sh of this.shots) {
      if (sh !== cur && sh.target === 1) { sh.target = 0; sh.fade = EXIT_FADE }
      sh.w = clamp(sh.w + (sh.target ? 1 : -1) * (sh.fade > 0 ? dt / sh.fade : 1), 0, 1)
      const dur = sh.layered.entry.def.duration
      let ts = 1
      if (sh === cur) {
        const mk = sh.layered.entry.def.markers ?? {}
        const next = Object.entries(action.keys)
          .filter(([kn, kt]) => kt !== undefined && mk[kn] !== undefined && mk[kn] > sh.t + 1e-6)
          .sort((p, q) => mk[p[0]] - mk[q[0]])[0]
        ts = next
          ? (mk[next[0]] - sh.t) / Math.max(0.03, (next[1] as number) - now)
          : (dur - sh.t) / Math.max(0.05, action.end - now)
        ts = clamp(ts, 0.5, 2)
      }
      sh.t = Math.min(dur - 1e-4, sh.t + dt * ts) // exactly dur would wrap to frame 0 (LoopRepeat)
    }
    this.shots = this.shots.filter((s) => s.w > 0 || s.target === 1)
  }

  private lookAt(p: THREE.Vector3 | undefined, dt: number): void {
    let yaw = 0, pitch = 0
    if (p) {
      const { bones, root } = this.rig
      _v.copy(p).sub(bones.Head.getWorldPosition(_w))
      _v.applyQuaternion(root.getWorldQuaternion(_q).invert())
      yaw = clamp(Math.atan2(_v.x, _v.z), -60 * D2R, 60 * D2R)
      pitch = clamp(Math.atan2(_v.y, Math.hypot(_v.x, _v.z)), -30 * D2R, 30 * D2R)
    }
    const f = 1 - Math.exp(-12 * dt)
    this.yaw += (yaw - this.yaw) * f; this.pitch += (pitch - this.pitch) * f
    if (Math.abs(this.yaw) < 1e-4 && Math.abs(this.pitch) < 1e-4) return
    for (const [b, share] of [['Neck', 0.4], ['Head', 0.6]] as const) {
      this.rig.bones[b].quaternion.multiply(_q.setFromEuler(_e.set(-this.pitch * share, this.yaw * share, 0))) // +X pitches down
    }
    this.rig.root.updateMatrixWorld(true)
  }

  /** Two-bone IK that puts the hand's ball socket at `ball`. */
  private holdBall(h: Hand, ball: THREE.Vector3, weight: number): void {
    if (weight <= 0) return
    const { bones, sockets, root, H } = this.rig
    const up = bones[`UpperArm${h}`], fore = bones[`ForeArm${h}`], hand = bones[`Hand${h}`]
    const off = sockets[h].getWorldPosition(new THREE.Vector3()).sub(hand.getWorldPosition(_w))
    const target = ball.clone().sub(off)
    // Elbow behind, out and down, in character space.
    const out = h === 'L' ? 1 : -1
    const pole = new THREE.Vector3(out * 0.5, -1, -0.5).multiplyScalar(H * 0.4).applyQuaternion(root.getWorldQuaternion(_q)).add(up.getWorldPosition(_w))
    solveTwoBone(up, fore, hand, target, pole, weight)
  }
}

/** Dribble IK weight: ramps in .80→.88, holds through the contact window, ramps out .08→.14. */
function dribbleIk(p: number): number {
  if (p >= 0.88 || p <= 0.08) return 1
  if (p >= 0.8) return (p - 0.8) / 0.08
  if (p < 0.14) return 1 - (p - 0.08) / 0.06
  return 0
}
