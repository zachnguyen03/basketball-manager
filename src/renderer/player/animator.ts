import * as THREE from 'three'
import type { Action, Hand } from '../../engine/types'
import { soleHeight, type BoneName, type Rig } from './rig'
import { HANDED, type LibraryEntry } from './clips'
import { DRIBBLE, dribbleBallPos, floorSpot, type DribbleCtx } from './dribble'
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
const _off = new THREE.Vector3(), _target = new THREE.Vector3(), _pole = new THREE.Vector3()
const _handPos = new THREE.Vector3(), _upPos = new THREE.Vector3(), _sock = new THREE.Vector3()
const _footTarget = new THREE.Vector3(), _kneePole = new THREE.Vector3(), _footPos = new THREE.Vector3(), _kneePos = new THREE.Vector3()
/** Bones any post-pass (look-at, ball IK, ground contact) may edit; restored before each mixer run. */
const POST_BONES: BoneName[] = ['Neck', 'Head', 'UpperArmL', 'ForeArmL', 'UpperArmR', 'ForeArmR', 'UpLegL', 'LegL', 'UpLegR', 'LegR']
/** Ignore shoe-floor overlap below this (ft): gait micro-penetration is not worth re-posing for. */
const GROUND_EPS = 0.03
/** Cap the per-foot lift (ft) so ground contact can never fight an authored pose. */
const GROUND_MAX = 0.35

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
  private releaseHand: Hand | null = null
  /** Floor contact spot captured with the release: fixed in world space for the whole bounce. */
  private floorFix = new THREE.Vector3()
  private hasFloor = false
  private sockTmp = new THREE.Vector3()
  private vel = { fwd: 0, side: 0 }
  private period = 0.5
  private lastPhase = 0
  private dhand: Hand = 'R'
  private postBase = POST_BONES.map(() => new THREE.Quaternion())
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

  /** Clip names an action asked for that the library does not have (surfaced in the debug panel). */
  missing(): ReadonlySet<string> { return this.warned }

  socket(hand: Hand, out = new THREE.Vector3()): THREE.Vector3 { return this.rig.sockets[hand].getWorldPosition(out) }

  /** Ball position for the current dribble (null when not dribbling). Call after update(). */
  dribbleBall(): THREE.Vector3 | null {
    const d = this.lastDribble
    return d ? dribbleBallPos(d.phase, d.hand, this.ctx(d.hand, d.speed, d.move)) : null
  }

  private ctx(hand: Hand, speed: number, move?: string): DribbleCtx {
    return { socket: this.socket(hand, this.sockTmp), release: this.release, floor: this.hasFloor ? this.floorFix : this.floorNow(hand, speed, move) }
  }

  /** Floor spot for the current root pose, led by the ground velocity over the down leg. */
  private floorNow(hand: Hand, speed: number, move?: string): THREE.Vector3 {
    const { root, bones } = this.rig
    const q = root.getWorldQuaternion(_q)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q), left = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const feet = bones.FootL.getWorldPosition(new THREE.Vector3()).add(bones.FootR.getWorldPosition(_w)).multiplyScalar(0.5)
    const rootPos = root.getWorldPosition(new THREE.Vector3()); rootPos.y = 0
    const f = floorSpot(rootPos, fwd, left.clone().negate(), hand, speed, move, feet)
    const lead = (DRIBBLE.floor - DRIBBLE.handHoldEnd) * this.period
    return f.addScaledVector(fwd, this.vel.fwd * lead).addScaledVector(left, this.vel.side * lead)
  }

  /** Release capture: the ball's up-leg start (socket) and the floor spot it will hit, both frozen until the next cycle. */
  private captureRelease(hand: Hand, speed: number, move?: string): void {
    this.socket(hand, this.release); this.hasRelease = true
    this.floorFix.copy(this.floorNow(hand, speed, move)); this.hasFloor = true
    this.releaseHand = hand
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
    for (const md of MODES) this.modeW[md] = clamp(this.modeW[md] + (md === target ? 1 : -1) * dt * this.modeRate, 0, 1)
    // Smoothstep the ramps when reading them so crossfades keep continuous velocity at both ends;
    // modeW itself stays raw ramp progress (normalised values must never be stored back into it).
    const ss = (x: number) => x * x * (3 - 2 * x)
    let msum = 0
    for (const md of MODES) msum += ss(this.modeW[md])
    const mw = (md: LayerMode) => (msum > 0 ? ss(this.modeW[md]) / msum : 0)
    if (input.dribble) {
      if (input.dribble.hand !== this.dhand) this.hasRelease = this.hasFloor = false
      this.dphase = input.dribble.phase
    }

    for (const n of LOCO) {
      put('lower', n, lowerBase * loco[n])
      put('upper', n, upperBase * mw('armSwing') * loco[n])
    }
    for (const md of MODES) if (md !== 'armSwing') put('upper', md, upperBase * mw(md))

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
    this.mix()
    this.rig.root.updateMatrixWorld(true)
    this.lookAt(input.lookAt, dt)
    this.groundContact()

    // Dribble IK/ball follow the mode weights (not input.dribble) so they fade with the pose.
    const move = input.action.kind === 'dribbleMove' ? input.action.variant : undefined
    if (input.dribble) this.dhand = input.dribble.hand
    const dribbleW = mw('dribbleR') + mw('dribbleR_m')
    if (dribbleW > 0) {
      const p = this.dphase
      // One release per cycle: reset on wrap / contact approach; late-capture from the current socket if the window was skipped.
      if (p < this.lastPhase - 0.01 || p >= DRIBBLE.handHoldStart) this.hasRelease = this.hasFloor = false
      this.lastPhase = p
      if (!this.hasRelease && p > DRIBBLE.handHoldEnd && p < DRIBBLE.handHoldStart) { this.captureRelease(this.dhand, s, move) }
      for (const [h, w] of [['R', mw('dribbleR')], ['L', mw('dribbleR_m')]] as const) {
        if (w <= 0) continue
        this.holdBall(h, dribbleBallPos(p, h, this.ctx(h, s, move)), dribbleIk(p) * w * upperBase)
      }
    }
    if (input.ik) for (const h of ['L', 'R'] as const) { const p = input.ik[h]; if (p) this.holdBall(h, p, input.ik.weight) }

    if (dribbleW > 0) {
      this.lastDribble = { phase: this.dphase, hand: this.dhand, speed: s, move }
      if (this.dphase <= DRIBBLE.handHoldEnd) { this.captureRelease(this.dhand, s, move) }
    } else { this.lastDribble = null; this.hasFloor = false }
  }

  /**
   * Run the mixer for the manually-driven clip times. The mixer skips writing a property whose
   * animated value is unchanged, so last frame's post-pass quaternions are restored first and
   * this frame's mixer output is snapshotted as the next restore base.
   */
  private mix(): void {
    POST_BONES.forEach((b, i) => this.rig.bones[b].quaternion.copy(this.postBase[i]))
    this.mixer.update(0)
    POST_BONES.forEach((b, i) => this.postBase[i].copy(this.rig.bones[b].quaternion))
  }

  /**
   * Ground contact: lift each foot that is through the floor with two-bone IK on that leg, so a
   * landing or heel strike bends the knee instead of sinking the shoe (and never bobs the whole body).
   */
  private groundContact(): void {
    for (const s of ['L', 'R'] as const) {
      const up = this.rig.bones[`UpLeg${s}`], mid = this.rig.bones[`Leg${s}`], end = this.rig.bones[`Foot${s}`]
      // The shoe AABB depends on the foot's orientation, which the solve changes - so re-measure and repeat.
      for (let pass = 0; pass < 3; pass++) {
        const pen = -soleHeight(this.rig, s)
        if (pen <= GROUND_EPS) break
        _footTarget.copy(end.getWorldPosition(_footPos)); _footTarget.y += Math.min(pen, GROUND_MAX)
        _kneePole.copy(mid.getWorldPosition(_kneePos))
        solveTwoBone(up, mid, end, _footTarget, _kneePole, 1)
      }
    }
  }

  private updateShots(input: AnimInput): void {    const { dt, now, action } = input
    const name = clipName(action)
    const layered = name ? this.acts.get(name) : undefined
    if (name && !layered && !this.warned.has(name)) { this.warned.add(name); console.warn(`animator: missing clip "${name}"`) }
    const key = layered ? `${action.kind}|${action.variant}|${action.start}` : null
    let cur = this.shots.find((s) => s.key === key)
    if (key && layered && !cur) {
      const fade = ENTER_FADE[action.kind] ?? 0.12
      // Interrupted one-shots fade out over their own exit time, not the incoming clip's enter time.
      for (const o of this.shots) { o.target = 0; o.fade = EXIT_FADE }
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
        const remaining = action.end - now
        // Once the action is over, play the rest at natural speed: racing the 2x clamp still misses the
        // marker and only cuts the pose faster while the exit fade runs.
        if (remaining > 0) {
          ts = next
            ? (mk[next[0]] - sh.t) / Math.max(0.03, (next[1] as number) - now)
            : (dur - sh.t) / Math.max(0.05, remaining)
          ts = clamp(ts, 0.5, 2)
        }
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
  }

  /** Two-bone IK that puts the hand's ball socket at `ball`. */
  private holdBall(h: Hand, ball: THREE.Vector3, weight: number): void {
    if (weight <= 0) return
    const { bones, sockets, root, H } = this.rig
    const up = bones[`UpperArm${h}`], fore = bones[`ForeArm${h}`], hand = bones[`Hand${h}`]
    const off = _off.copy(sockets[h].getWorldPosition(_sock)).sub(hand.getWorldPosition(_handPos))
    const target = _target.copy(ball).sub(off)
    // Elbow behind, out and down, in character space.
    const out = h === 'L' ? 1 : -1
    const pole = _pole.set(out * 0.5, -1, -0.5).multiplyScalar(H * 0.4).applyQuaternion(root.getWorldQuaternion(_q)).add(up.getWorldPosition(_upPos))
    solveTwoBone(up, fore, hand, target, pole, weight)
  }
}

/** Dribble IK weight: ramps in before the hand hold, holds through the contact window, ramps out after the release. */
function dribbleIk(p: number): number {
  const { handHoldStart: start, handHoldEnd: end, ikIn, ikOut } = DRIBBLE
  if (p >= start || p <= end) return 1
  if (p >= start - ikIn) return (p - (start - ikIn)) / ikIn
  if (p < end + ikOut) return 1 - (p - end) / ikOut
  return 0
}
