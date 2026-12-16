import { TIMING } from '../../../engine/timing'
import type { ClipDef, Deg3, Pose } from '../clips'


/** Four-phase gait (L leg phase 0 = forward contact; R is half a cycle later). dir -1 = backpedal (stance foot slides forward). */
function gait(o: { dur: number; hip: number; kMin: number; kMax: number; arm: number; elbow: number; lean: number; hipsY: number; bob?: number; dir?: 1 | -1; armBase?: number; armZ?: number }): Pose[] {
  const s = o.dir ?? 1, bob = o.bob ?? 0.008, ab = o.armBase ?? -15
  const hip = [-s * o.hip, 0, s * o.hip, -s * 0.3 * o.hip]
  const knee = [o.kMin, o.kMin + 8, o.kMin + 20, o.kMax]
  const foot = hip.map((h, i) => (i === 3 ? 10 - (h + knee[i]) * 0.3 : -(h + knee[i]) * 0.8))
  const arm = [o.arm, 0, -o.arm, 0].map((a) => ab + a * s)
  const dy = [-bob, bob, -bob, bob]
  return [0, 1, 2, 3].map((k) => {
    const r = (k + 2) % 4 // right side runs half a cycle later
    return {
      hipsY: o.hipsY + dy[k],
      Spine: [o.lean, 0, 0], Chest: [o.lean * 0.3, 0, 0], Neck: [-o.lean * 0.7, 0, 0],
      UpLegL: [hip[k], 0, 3], LegL: [knee[k], 0, 0], FootL: [foot[k], 0, 0],
      UpLegR: [hip[r], 0, -3], LegR: [knee[r], 0, 0], FootR: [foot[r], 0, 0],
      UpperArmL: [arm[r], 0, o.armZ ?? 10], ForeArmL: [-o.elbow, 0, 0],
      UpperArmR: [arm[k], 0, -(o.armZ ?? 10)], ForeArmR: [-o.elbow, 0, 0],
    } satisfies Pose
  })
}
const cycle = (dur: number, poses: Pose[]): ClipDef['keys'] => poses.map((p, i) => [(i * dur) / poses.length, p])

const idlePose = (breath: number): Pose => ({
  hipsY: -0.06 - breath * 0.002,
  UpLegL: [-35, 0, 6], LegL: [55, 0, 0], FootL: [-20, 0, 0],
  UpLegR: [-35, 0, -6], LegR: [55, 0, 0], FootR: [-20, 0, 0],
  Spine: [12 + breath, 0, 0], Chest: [6 + breath, 0, 0], Neck: [-14, 0, 0],
  UpperArmL: [-20 - breath, 0, 12], ForeArmL: [-40, 0, 0],
  UpperArmR: [-20 - breath, 0, -12], ForeArmR: [-40, 0, 0],
})

const D = TIMING.closeout.dur
const crouch = (hipsY: number, x: number, k: number, z = 0): Pose => ({
  hipsY, UpLegL: [-x, 0, z], LegL: [k, 0, 0], FootL: [-(k - x), 0, 0 - z * 0.6],
  UpLegR: [-x, 0, 0 - z], LegR: [k, 0, 0], FootR: [-(k - x), 0, z * 0.6],
})
const chop = (lead: 'L' | 'R', hipsY: number, arms: Pose): Pose => {
  const f = lead, b = lead === 'L' ? 'R' : 'L'
  return { hipsY, [`UpLeg${f}`]: [-35, 0, 0], [`Leg${f}`]: [50, 0, 0], [`Foot${f}`]: [-15, 0, 0], [`UpLeg${b}`]: [10, 0, 0], [`Leg${b}`]: [40, 0, 0], [`Foot${b}`]: [-5, 0, 0], ...arms }
}
const handsUp = (x: number, z: number, e: number): Pose => ({
  Spine: [14, 0, 0], Chest: [6, 0, 0], Neck: [-16, 0, 0],
  UpperArmL: [x, 0, z], ForeArmL: [-e, 0, 0], UpperArmR: [x, 0, 0 - z], ForeArmR: [-e, 0, 0],
})

export const baseDefs: ClipDef[] = [
  {
    name: 'idle', duration: 1.6, loop: true,
    keys: [[0, idlePose(0)], [0.8, idlePose(1.5)]],
  },
  {
    name: 'jog', duration: 0.75, loop: true, strideFt: 9,
    keys: cycle(0.75, gait({ dur: 0.75, hip: 35, kMin: 10, kMax: 75, arm: 30, elbow: 80, lean: 8, hipsY: -0.005 })),
  },
  {
    name: 'sprint', duration: 0.55, loop: true, strideFt: 15.4,
    keys: cycle(0.55, gait({ dur: 0.55, hip: 55, kMin: 15, kMax: 100, arm: 50, elbow: 85, lean: 18, hipsY: -0.022, bob: 0.012, armBase: -20 })),
  },
  {
    name: 'backpedal', duration: 0.6, loop: true, strideFt: 3.8,
    keys: cycle(0.6, gait({ dur: 0.6, hip: 22, kMin: 40, kMax: 70, arm: 12, elbow: 60, lean: 8, hipsY: -0.05, bob: 0.005, dir: -1, armBase: -25, armZ: 30 })),
  },
  {
    // Lateral shuffle toward character-left (+X): L foot leads wide, R pushes and closes.
    name: 'slideL', duration: 0.5, loop: true, strideFt: 5,
    keys: [
      [0, { ...crouch(-0.088, 40, 65), UpLegL: [-40, 0, 30], UpLegR: [-40, 0, -14], FootL: [-25, 0, -20], FootR: [-25, 0, 8], ...handsUp(-25, 55, 50), Spine: [15, 0, 0] }],
      [0.25, { ...crouch(-0.088, 40, 65), UpLegL: [-40, 0, 16], UpLegR: [-40, 0, -28], FootL: [-25, 0, -8], FootR: [-25, 0, 18], ...handsUp(-25, 58, 50), Spine: [15, 0, 0] }],
    ],
  },
  {
    name: 'closeout', duration: D, loop: false,
    keys: [
      [0, { ...chop('L', 0.005, handsUp(-90, 25, 60)) }],
      [0.2 * D, { ...chop('R', -0.005, handsUp(-110, 25, 50)) }],
      [0.4 * D, { ...chop('L', -0.01, handsUp(-130, 22, 40)) }],
      [0.65 * D, { ...crouch(-0.07, 40, 65, 14), ...handsUp(-145, 20, 25) }],
      [D, { ...crouch(-0.092, 40, 65, 20), ...handsUp(-150, 22, 22) }],
    ],
  },
  {
    // Right-hand pump: hand high at 0, low at .25 (floor marker).
    name: 'dribbleR', duration: 0.5, loop: true, markers: { contact: 0, floor: 0.25 },
    keys: [
      [0, {
        ...crouch(-0.03, 25, 40), Spine: [10, 0, 0], Chest: [4, 0, 0], Neck: [-10, 0, 0],
        UpperArmR: [-30, 0, -14], ForeArmR: [-80, 0, 0], UpperArmL: [-30, 0, 20], ForeArmL: [-70, 0, 0],
      }],
      [0.25, {
        UpperArmR: [-18, 0, -14], ForeArmR: [-28, 0, 0], UpperArmL: [-30, 0, 20], ForeArmL: [-70, 0, 0],
      }],
    ],
  },
  {
    // Triple threat: ball held at the right hip with both hands.
    name: 'hold', duration: 1.6, loop: true,
    keys: [0, 0.8].map((t, i): [number, Pose] => [t, {
      ...idlePose(i), hipsY: -0.06,
      UpperArmR: [-22, 0, -8], ForeArmR: [-72, 0, 0],
      UpperArmL: [-30, 25, -18], ForeArmL: [-80, 0, 0],
    }]),
  },
  {
    name: 'defenseHands', duration: 1.0, loop: true,
    keys: [
      [0, { Spine: [12, 0, 0], Chest: [6, 0, 0], UpperArmL: [-70, 0, 70], ForeArmL: [-30, 0, 0], UpperArmR: [-35, 0, -60], ForeArmR: [-45, 0, 0] }],
      [0.25, { UpperArmL: [-50, 0, 62], ForeArmL: [-40, 0, 0], UpperArmR: [-45, 0, -66], ForeArmR: [-35, 0, 0] }],
      [0.5, { UpperArmL: [-35, 0, 60], ForeArmL: [-45, 0, 0], UpperArmR: [-70, 0, -70], ForeArmR: [-30, 0, 0] }],
      [0.75, { UpperArmL: [-45, 0, 66], ForeArmL: [-35, 0, 0], UpperArmR: [-50, 0, -62], ForeArmR: [-40, 0, 0] }],
    ],
  },
]
