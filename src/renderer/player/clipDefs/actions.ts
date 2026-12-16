import { TIMING, type Timing } from '../../../engine/timing'
import type { ClipDef, Pose } from '../clips'

/** [raise (fwd/up), out (abduction, + = away from body), elbow flexion, hand flick] in degrees. */
type Arm = [number, number, number, number?]
/** [hip flexion, knee flexion, abduction, toe point] in degrees (hip flexion negative = leg back). */
type Leg = [number, number, number?, number?]

const R2D = Math.PI / 180
const cos = (d: number) => Math.cos(d * R2D)
/** hipsY (fraction of H) that keeps a foot flat on the ground for hip flexion f, knee k and abduction a. */
const drop = (f: number, k: number, a = 0) => (0.235 * cos(f) + 0.232 * cos(k - f)) * cos(a) - 0.467

const leg = (s: 'L' | 'R', [f, k, abd = 0, toe = 0]: Leg): Pose => {
  const sg = s === 'L' ? 1 : -1
  return { [`UpLeg${s}`]: [-f, 0, sg * abd], [`Leg${s}`]: [k, 0, 0], [`Foot${s}`]: [-(k - f) + toe, 0, -sg * abd * 0.6] }
}
/** Legs (right, left). Without `y` the hips sit so the shallower leg's foot stays on the floor (the deeper leg's foot floats rather than sinking). */
const legs = (r: Leg, l: Leg = r, y?: number): Pose => ({ ...leg('R', r), ...leg('L', l), hipsY: y ?? Math.max(drop(r[0], r[1], r[2]), drop(l[0], l[1], l[2])) })
const arm = (s: 'L' | 'R', [raise, out, elbow, hand = 0]: Arm): Pose => ({
  [`UpperArm${s}`]: [-raise, 0, (s === 'L' ? 1 : -1) * out], [`ForeArm${s}`]: [-elbow, 0, 0], [`Hand${s}`]: [-hand, 0, 0],
})
/** Arms (right, left). */
const arms = (r: Arm, l: Arm = r): Pose => ({ ...arm('R', r), ...arm('L', l) })
/** Torso lean (+ forward), twist (+ toward character's left), side bend (+ toward character's right); the neck keeps the head level. */
const torso = (lean: number, twist = 0, bend = 0): Pose => ({
  Spine: [lean * 0.6, twist * 0.5, bend * 0.5], Chest: [lean * 0.4, twist * 0.5, bend * 0.5], Neck: [-lean * 0.6, -twist * 0.4, -bend * 0.4],
})
const P = (...parts: Pose[]): Pose => Object.assign({}, ...parts)

const markers = (t: Timing): Record<string, number> => { const { dur, jumpFrac, ...m } = t; void dur; void jumpFrac; return m as Record<string, number> }
const clean = (p: Pose): Pose => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => x + 0) : v])) // -0 -> 0
const one = (name: string, t: Timing, keys: ClipDef['keys']): ClipDef => ({ name, duration: t.dur, loop: false, keys: keys.map(([k, p]) => [k, clean(p)]), markers: markers(t) })

// Phases shared by the jumpers. Air legs: the hips stay high (y) so tucked feet rise off the plane the engine owns.
const CROUCH = (f: number, k: number): Pose => legs([f, k, 8])
const EXT: Pose = legs([10, 18, 0, 25], [10, 18, 0, 25], -0.01)
const AIR: Pose = legs([8, 14, 0, 22], [8, 14, 0, 22], -0.01)
const TOUCH: Pose = legs([6, 14, 0, 15], [6, 14, 0, 15], -0.012)
const ABSORB = (f = 24, k = 42): Pose => legs([f, k, 4])
const SETTLE: Pose = legs([34, 58, 6])

const GATHER: Pose = arms([60, 10, 100], [55, 25, 95])
const SETPT: Pose = arms([95, 8, 85], [85, 35, 80])
const REL: Pose = arms([160, 4, 10, 40], [105, 55, 40])

/** Spot-up style jumper: dip, rise into the set point, release over the apex, absorb, hold the follow-through. */
function jumper(name: string, T: Timing, o: { dip: [number, number]; gather?: Pose; lean0: number; leanAir: number; air?: Pose; land?: Pose; leanLand?: number }): ClipDef {
  const { jump: j, release: r, land: l, dur } = T as Required<Timing>
  return one(name, T, [
    [0, P(CROUCH(...o.dip), o.gather ?? GATHER, torso(o.lean0))],
    [Math.min(j / 2, j - 1e-3), P(CROUCH(o.dip[0] + 5, o.dip[1] + 8), arms([80, 8, 92], [70, 30, 90]), torso(o.lean0))],    [j, P(EXT, SETPT, torso(o.lean0 / 3))],
    [r, P(o.air ?? AIR, REL, torso(o.leanAir))],
    [(r + l) / 2, P(o.air ?? AIR, arms([150, 4, 6, 60], [90, 45, 50]), torso(o.leanAir))],
    [l - 0.05, P(TOUCH, arms([148, 4, 6, 60], [80, 40, 60]), torso(o.leanAir / 2))],
    [l, P(o.land ?? ABSORB(), arms([145, 4, 6, 55], [60, 35, 70]), torso(o.leanLand ?? 6))],
    [dur, P(SETTLE, arms([135, 4, 10, 50], [45, 25, 80]), torso(8))],
  ])
}

/** Layup/dunk landing tail: touch, absorb, settle. */
const tail = (T: Timing, r: Arm, l: Arm, lean = 4): ClipDef['keys'] => [
  [T.land!, P(ABSORB(22, 40), arms(r, l), torso(lean))],
  [T.dur, P(SETTLE, arms([60, 12, 70], [45, 25, 80]), torso(8))],
]

const ft = TIMING.ft
const fa = TIMING.fadeaway
const fl = TIMING.floater
const hk = TIMING.hook
const fr = TIMING.fingerRoll, eu = TIMING.euro, rv = TIMING.reverse, ct = TIMING.contact
const tm = TIMING.tomahawk, th = TIMING.twoHand, wm = TIMING.windmill, ao = TIMING.alleyOop

const shots: ClipDef[] = [
  jumper('set', TIMING.set, { dip: [38, 66], lean0: 8, leanAir: 3 }),
  jumper('pullup', TIMING.pullup, {
    dip: [42, 72], lean0: 15, leanAir: 2, leanLand: 4,
    gather: arms([38, 12, 78], [28, 22, 70]), // ball comes up from the dribble at the hip
  }),
  // Fadeaway: backward lean 15-20 deg, legs kick (right forward, left back).
  jumper('fadeaway', fa, {
    dip: [38, 66], lean0: 6, leanAir: -18, leanLand: -8,
    air: legs([38, 22, 0, 10], [-18, 40, 0, 25], -0.015),
    land: legs([28, 46, 4], [10, 30, 4]),
  }),
  one('floater', fl, [
    [0, P(legs([32, 58, 6], [-8, 38, 0, 10]), arms([40, 14, 70], [28, 38, 60]), torso(14))],
    [0.11, P(legs([20, 50, 4], [40, 70, 4]), arms([70, 14, 80], [38, 40, 70]), torso(16))],
    [fl.jump!, P(legs([82, 98, 0], [6, 12, 0, 25], -0.01), arms([105, 10, 70], [75, 55, 50]), torso(6))],
    [fl.release!, P(legs([55, 80, 0], [6, 12, 0, 25], -0.012), arms([128, 6, 28, 45], [40, 60, 35]), torso(0))],
    [0.64, P(legs([40, 62, 0], [8, 16, 0, 20], -0.012), arms([120, 6, 30, 50], [35, 55, 40]), torso(2))],
    [fl.land!, P(ABSORB(28, 50), arms([100, 6, 35, 40], [35, 40, 50]), torso(8))],
    [fl.dur, P(SETTLE, arms([70, 8, 50], [30, 30, 60]), torso(10))],
  ]),
  // Hook: side-on, left shoulder to the rim; the shooting arm sweeps up through the lateral plane.
  one('hook', hk, [
    [0, P(legs([35, 58, 10]), arms([25, 35, 45], [50, 45, 70]), torso(6, 40))],
    [0.14, P(legs([42, 70, 10]), arms([10, 70, 25], [80, 50, 55]), torso(8, 42, -4))],
    [hk.jump!, P(legs([50, 68, 0], [8, 14, 0, 25], -0.01), arms([8, 100, 10], [75, 55, 50]), torso(4, 45, -10))],
    [hk.release!, P(legs([30, 45, 0], [6, 10, 0, 22], -0.012), arms([5, 165, 4, 40], [60, 60, 40]), torso(2, 40, -14))],
    [0.75, P(legs([20, 32, 0], [6, 12, 0, 18], -0.012), arms([5, 150, 6, 55], [50, 55, 45]), torso(2, 34, -12))],
    [hk.land!, P(ABSORB(22, 40), arms([10, 120, 8, 40], [40, 40, 50]), torso(6, 24, -6))],
    [hk.dur, P(SETTLE, arms([20, 70, 20], [35, 35, 50]), torso(8, 12))],
  ]),
  // Free throw: two dribble dips, set, release, small hop.
  one('freeThrow', ft, [
    [0, P(legs([30, 52, 6]), arms([40, 12, 80], [38, 22, 75]), torso(8))],
    [0.25, P(legs([38, 62, 6]), arms([30, 12, 75], [30, 22, 70]), torso(10))],
    [0.5, P(legs([28, 48, 6]), arms([48, 12, 85], [45, 22, 80]), torso(8))],
    [0.72, P(legs([40, 66, 6]), arms([32, 12, 75], [32, 22, 70]), torso(10))],
    [ft.jump!, P(legs([14, 24, 4, 12], [14, 24, 4, 12], -0.012), SETPT, torso(4))],
    [ft.release!, P(legs([8, 14, 0, 22], [8, 14, 0, 22], -0.01), REL, torso(2))],
    [1.3, P(TOUCH, arms([150, 4, 6, 60], [90, 45, 50]), torso(2))],
    [ft.land!, P(ABSORB(22, 40), arms([145, 4, 6, 55], [60, 35, 70]), torso(5))],
    [ft.dur, P(SETTLE, arms([135, 4, 10, 50], [45, 25, 80]), torso(8))],
  ]),
]

const finishes: ClipDef[] = [
  // Finger roll: R-L step, left knee drives high, right arm long and extended.
  one('fingerRoll', fr, [
    [0, P(legs([30, 50, 4], [-8, 35, 0, 10]), arms([35, 15, 60], [30, 40, 50]), torso(12))],
    [0.21, P(legs([-5, 40, 0, 8], [40, 65, 4]), arms([55, 15, 70], [30, 40, 60]), torso(14))],
    [fr.jump!, P(legs([5, 12, 0, 25], [80, 100, 0], -0.01), arms([110, 10, 70], [90, 35, 60]), torso(6))],
    [fr.release!, P(legs([6, 12, 0, 25], [75, 95, 0], -0.01), arms([150, 5, 8], [80, 45, 60]), torso(2))],
    [0.85, P(legs([8, 14, 0, 20], [55, 70, 0], -0.01), arms([140, 6, 10], [60, 40, 60]), torso(4))],
    ...tail(fr, [120, 6, 15], [45, 30, 60]),
  ]),
  // Euro: wide step one way (right), a second wide step the other way (left), ball swung away from the defender.
  one('euro', eu, [
    [0, P(legs([30, 50, 6]), arms([40, 12, 75], [38, 25, 70]), torso(12))],
    [0.25, P(legs([35, 55, 26], [15, 30, 2]), arms([40, 40, 70], [38, -15, 70]), torso(12, 0, 10))],
    [0.5, P(legs([12, 25, 0, 8], [42, 68, 28]), arms([40, -20, 70], [38, 40, 70]), torso(16, 0, -12))],
    [eu.jump!, P(legs([6, 12, 0, 25], [8, 14, 0, 22], -0.01), arms([105, 10, 70], [100, 25, 60]), torso(8, 0, -6))],
    [eu.release!, P(legs([10, 20, 0, 22], [10, 20, 0, 22], -0.01), arms([158, 5, 8], [85, 45, 50]), torso(2, 0, -10))],
    [1.1, P(AIR, arms([148, 5, 10], [70, 40, 55]), torso(4, 0, -8))],
    ...tail(eu, [120, 6, 15], [45, 30, 60]),
  ]),
  // Reverse: pass under the rim, back to the rim, arm reaches back over the head.
  one('reverse', rv, [
    [0, P(legs([33, 55, 6]), arms([40, 15, 70], [35, 28, 65]), torso(12))],
    [0.22, P(legs([45, 78, 10]), arms([30, 20, 60], [30, 25, 60]), torso(18, 15))],
    [rv.jump!, P(EXT, arms([110, 10, 70], [95, 30, 55]), torso(-4, 25))],
    [rv.release!, P(AIR, arms([175, 2, 5, 35], [90, 60, 40]), torso(-16, 30, 4))],
    [0.95, P(AIR, arms([165, 3, 6, 40], [80, 55, 45]), torso(-12, 24, 3))],
    ...tail(rv, [150, 4, 10], [50, 40, 60], -6),
  ]),
  // Contact: two-hand gather, left shoulder braced into the defender, finish through it.
  one('contact', ct, [
    [0, P(legs([40, 70, 8]), arms([55, 12, 105], [55, 28, 100]), torso(12, -10))],
    [0.2, P(legs([47, 82, 8]), arms([50, 12, 100], [60, 40, 120]), torso(18, -25, 8))],
    [ct.jump!, P(legs([8, 16, 0, 25], [10, 20, 0, 22], -0.01), arms([95, 12, 80], [70, 50, 110]), torso(10, -20, 8))],
    [ct.release!, P(legs([8, 16, 0, 22], [10, 20, 0, 22], -0.01), arms([140, 6, 25, 35], [70, 55, 110]), torso(6, -25, 8))],
    [0.85, P(AIR, arms([130, 6, 30, 45], [60, 50, 110]), torso(6, -20, 6))],
    ...tail(ct, [110, 8, 40], [50, 40, 100], 8),
  ]),
]

const dunks: ClipDef[] = [
  // Tomahawk: ball cocked behind the head at the apex, then hammered down with the right arm.
  one('tomahawk', tm, [
    [0, P(legs([36, 58, 6]), arms([45, 12, 90], [45, 25, 85]), torso(12))],
    [0.26, P(CROUCH(48, 85), arms([60, 12, 70], [60, 28, 70]), torso(18))],
    [tm.jump!, P(EXT, arms([120, 15, 50], [115, 25, 45]), torso(6))],
    [0.62, P(legs([35, 65, 0], [30, 50, 0], -0.01), arms([170, 8, 70], [120, 60, 20]), torso(-6))],
    [tm.contact!, P(legs([20, 40, 0], [18, 36, 0], -0.01), arms([150, 4, 12, 30], [60, 75, 25]), torso(10))],
    [0.95, P(legs([10, 25, 0, 12], [10, 25, 0, 12], -0.01), arms([100, 4, 20], [50, 70, 30]), torso(4))],
    ...tail(tm, [60, 20, 50], [50, 60, 40]),
  ]),
  one('twoHand', th, [
    [0, P(legs([36, 60, 6]), arms([45, 12, 95], [45, 25, 90]), torso(10))],
    [0.22, P(CROUCH(47, 82), arms([55, 12, 85], [55, 22, 85]), torso(16))],
    [th.jump!, P(EXT, arms([115, 12, 40], [115, 22, 38]), torso(4))],
    [0.6, P(legs([22, 45, 0], [22, 45, 0], -0.01), arms([165, 10, 15], [165, 18, 15]), torso(0))],
    [th.contact!, P(legs([16, 32, 0, 12], [16, 32, 0, 12], -0.01), arms([170, 10, 8, 25], [170, 14, 8, 25]), torso(0))],
    [0.86, P(legs([8, 18, 0, 15], [8, 18, 0, 15], -0.01), arms([175, 10, 5], [175, 14, 5]), torso(0))],
    [th.land!, P(ABSORB(22, 40), arms([120, 14, 20], [120, 18, 20]), torso(4))],
    [th.dur, P(SETTLE, arms([90, 20, 40], [90, 24, 40]), torso(8))],
  ]),
  // Windmill: right arm swings back and over in one full circle (raise runs negative -> past overhead -> down the front).
  one('windmill', wm, [
    [0, P(legs([36, 60, 6]), arms([45, 15, 90], [45, 25, 85]), torso(12))],
    [0.28, P(CROUCH(48, 85), arms([30, 15, 40], [55, 28, 70]), torso(18))],
    [wm.jump!, P(EXT, arms([-45, 15, 15], [30, 60, 30]), torso(6))],
    [0.6, P(legs([30, 55, 0], [26, 48, 0], -0.01), arms([-140, 10, 15], [70, 75, 30]), torso(-4))],
    [0.75, P(legs([24, 45, 0], [22, 42, 0], -0.01), arms([-205, 8, 12], [100, 80, 20]), torso(0))],
    [wm.contact!, P(legs([18, 36, 0], [16, 32, 0], -0.01), arms([-215, 4, 10, 30], [110, 85, 20]), torso(6))],
    [0.98, P(legs([10, 22, 0, 12], [10, 22, 0, 12], -0.01), arms([-250, 4, 15], [80, 70, 30]), torso(2))],
    [wm.land!, P(ABSORB(24, 45), arms([-330, 12, 30], [40, 40, 40]), torso(6))],
    [wm.dur, P(SETTLE, arms([-340, 12, 40], [40, 30, 50]), torso(8))],
  ]),
  // Alley-oop: already crouched at the catch, hands high, ball cocked, thrown down.
  one('alleyOop', ao, [
    [0, P(legs([40, 70, 8]), arms([100, 12, 30], [100, 25, 30]), torso(8))],
    [ao.jump!, P(EXT, arms([150, 10, 15], [150, 15, 15]), torso(2))],
    [0.25, P(legs([20, 40, 0], [20, 40, 0], -0.01), arms([172, 8, 10], [172, 12, 10]), torso(-2))],
    [0.37, P(legs([25, 45, 0], [25, 45, 0], -0.01), arms([175, 8, 55], [172, 12, 20]), torso(-4))],
    [ao.contact!, P(legs([15, 30, 0], [15, 30, 0], -0.01), arms([140, 4, 8, 40], [90, 70, 25]), torso(8))],
    [0.6, P(legs([10, 22, 0, 12], [10, 22, 0, 12], -0.01), arms([110, 4, 20], [60, 60, 30]), torso(4))],
    ...tail(ao, [60, 12, 60], [40, 30, 50]),
  ]),
]

// Upper body only: no Hips/leg keys, so the lower half keeps the locomotion blend.
const CHEST: Pose = arms([50, 25, 100], [50, 25, 100])
const passes: ClipDef[] = [
  one('chestPass', TIMING.chest, [
    [0, P(CHEST, torso(4))],
    [TIMING.chest.release!, P(arms([85, 18, 15, -15]), torso(10))],
    [TIMING.chest.dur, P(arms([80, 15, 25]), torso(8))],
  ]),
  one('bouncePass', TIMING.bounce, [
    [0, P(CHEST, torso(8))],
    [TIMING.bounce.release!, P(arms([55, 20, 20, -10]), torso(20))],
    [TIMING.bounce.dur, P(arms([40, 20, 35]), torso(14))],
  ]),
  one('lobPass', TIMING.lob, [
    [0, P(CHEST, torso(4))],
    [0.16, P(arms([140, 15, 60]), torso(-6))],
    [TIMING.lob.release!, P(arms([160, 12, 10, 30]), torso(6))],
    [TIMING.lob.dur, P(arms([135, 15, 20, 20]), torso(4))],
  ]),
  one('overheadPass', TIMING.overhead, [
    [0, P(CHEST, torso(4))],
    [0.15, P(arms([165, 12, 60]), torso(-4))],
    [TIMING.overhead.release!, P(arms([120, 12, 10, 40]), torso(12))],
    [TIMING.overhead.dur, P(arms([90, 15, 20, 20]), torso(8))],
  ]),
  one('catchBall', TIMING.catch, [
    [0, P(arms([85, 20, 25]), torso(4))],
    [TIMING.catch.arrive!, P(arms([75, 20, 40]), torso(6))],
    [TIMING.catch.dur, P(CHEST, torso(8))],
  ]),
]

const moves: ClipDef[] = [
  // Crossover: low ball across the body, weight over the left foot, ends in the left hand.
  one('crossover', TIMING.crossover, [
    [0, P(legs([40, 62, 10]), arms([25, 15, 55], [35, 40, 50]), torso(14))],
    [TIMING.crossover.handSwap!, P(legs([38, 60, 10], [30, 55, 16]), arms([35, -15, 35], [35, 40, 50]), torso(16, -10))],
    [TIMING.crossover.dur, P(legs([30, 55, 14], [40, 62, 10]), arms([35, 40, 50], [25, 15, 55]), torso(14))],
  ]),
  // Between the legs: wide step with the left foot forward, ball passes low through the gap.
  one('betweenLegs', TIMING.betweenLegs, [
    [0, P(legs([35, 58, 8]), arms([25, 15, 55], [35, 40, 50]), torso(16))],
    [TIMING.betweenLegs.handSwap!, P(legs([-5, 45, 6, 8], [55, 75, 8]), arms([30, -8, 25], [28, -5, 20]), torso(28))],
    [TIMING.betweenLegs.dur, P(legs([30, 55, 8], [40, 65, 8]), arms([35, 40, 50], [25, 15, 55]), torso(18))],
  ]),
  // Behind the back: right arm swings behind the hips, left hand takes it at the far side.
  one('behindBack', TIMING.behindBack, [
    [0, P(legs([36, 58, 8]), arms([25, 15, 55], [35, 40, 50]), torso(14))],
    [0.14, P(legs([36, 58, 8]), arms([-30, 5, 35], [40, 50, 40]), torso(14, -15))],
    [TIMING.behindBack.handSwap!, P(legs([38, 60, 8]), arms([-50, -15, 40], [45, 55, 40]), torso(14, -20))],
    [0.4, P(legs([36, 58, 8]), arms([10, 30, 45], [25, 15, 55]), torso(14, -8))],
    [TIMING.behindBack.dur, P(legs([34, 56, 8]), arms([35, 40, 50], [25, 15, 55]), torso(14))],
  ]),
  // Hesitation: rise upright, hold, then burst forward.
  one('hesitation', TIMING.hesitation, [
    [0, P(legs([30, 50, 4], [-5, 35, 0, 8]), arms([25, 15, 55], [35, 40, 50]), torso(8))],
    [0.15, P(legs([12, 22, 4]), arms([30, 15, 60], [35, 40, 50]), torso(-2))],
    [0.32, P(legs([12, 22, 4]), arms([30, 15, 60], [35, 40, 50]), torso(-2, 8))],
    [TIMING.hesitation.dur, P(legs([50, 70, 0], [-20, 45, 0, 12]), arms([-10, 10, 80], [55, 15, 80]), torso(24))],
  ]),
  one('stepbackMove', TIMING.stepbackMove, [
    [0, P(legs([38, 60, 6]), arms([25, 15, 55], [35, 40, 50]), torso(12))],
    [0.12, P(legs([10, 20, 4]), arms([30, 20, 50], [40, 45, 45]), torso(-6))],
    [0.3, P(legs([12, 24, 6]), arms([30, 25, 50], [40, 50, 40]), torso(-6))],
    [0.36, P(legs([45, 75, 10]), arms([40, 25, 50], [50, 55, 40]), torso(-4))],
    [TIMING.stepbackMove.dur, P(SETTLE, arms([35, 15, 80], [30, 30, 70]), torso(8))],
  ]),
  one('speedBurst', TIMING.speedBurst, [
    [0, P(legs([35, 55, 6]), arms([25, 15, 55], [35, 40, 50]), torso(10))],
    [0.15, P(legs([65, 85, 0], [-30, 20, 0, 15]), arms([-15, 10, 75], [55, 20, 75]), torso(26))],
    [TIMING.speedBurst.dur, P(legs([-25, 20, 0, 15], [55, 75, 0]), arms([55, 20, 75], [-15, 10, 75]), torso(22))],
  ]),
]

const loop = (name: string, a: Pose, b: Pose): ClipDef => ({ name, duration: 0.8, loop: true, keys: [[0, clean(a)], [0.4, clean(b)]] })
const offBall: ClipDef[] = [
  loop('screenSet', P(legs([30, 45, 22]), arms([30, -30, 115]), torso(6)), P(legs([31, 46, 22]), arms([32, -30, 115]), torso(7))),
  loop('boxOut', P(legs([50, 90, 28]), arms([20, 75, 30]), torso(20), { hipsZ: -0.05 }), P(legs([52, 92, 28]), arms([24, 80, 32]), torso(22), { hipsZ: -0.055 })),
  one('contest', TIMING.contest, [
    [0, P(legs([40, 65, 8]), arms([80, 40, 40]), torso(10))],
    [TIMING.contest.jump!, P(EXT, arms([150, 15, 15]), torso(4))],
    [0.4, P(AIR, arms([178, 12, 5]), torso(0))],
    [TIMING.contest.land!, P(legs([8, 18, 0, 12], [8, 18, 0, 12], -0.01), arms([165, 12, 8]), torso(0))],
    [TIMING.contest.dur, P(legs([34, 58, 6]), arms([100, 40, 30]), torso(8))],
  ]),
  one('reboundJump', TIMING.rebound, [
    [0, P(CROUCH(45, 78), arms([90, 30, 40]), torso(14))],
    [TIMING.rebound.jump!, P(EXT, arms([150, 20, 20]), torso(2))],
    [0.45, P(legs([12, 22, 10, 15], [12, 22, 10, 15], -0.01), arms([165, 15, 10]), torso(0))],
    [0.6, P(legs([14, 28, 10, 12], [14, 28, 10, 12], -0.01), arms([70, 35, 120], [70, 35, 120]), torso(6))],
    [TIMING.rebound.land!, P(ABSORB(32, 56), arms([60, 40, 110]), torso(10))],
    [TIMING.rebound.dur, P(SETTLE, arms([55, 35, 105]), torso(10))],
  ]),
  one('stumble', TIMING.stumble, [
    [0, P(legs([30, 50, 4]), arms([20, 15, 60]), torso(10))],
    [0.15, P(legs([50, 70, 4], [-15, 35, 0, 10]), arms([70, 70, 20], [-30, 55, 20]), torso(22, 28))],
    [0.35, P(legs([35, 60, 8], [20, 55, 8]), arms([-20, 60, 30], [70, 60, 20]), torso(28, -20, 6))],
    [TIMING.stumble.dur, P(legs([30, 50, 6]), arms([25, 20, 50]), torso(12))],
  ]),
]

export const actionDefs: ClipDef[] = [...moves, ...shots, ...finishes, ...dunks, ...passes, ...offBall]
export const ACTION_HANDED = [
  'crossover', 'betweenLegs', 'behindBack', 'hesitation', 'stepbackMove', 'speedBurst',
  'hook', 'fingerRoll', 'euro', 'reverse', 'contact', 'tomahawk', 'windmill', 'alleyOop',
]
