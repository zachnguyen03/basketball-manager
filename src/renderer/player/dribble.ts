import * as THREE from 'three'
import { BALL_R } from '../../engine/court'
import type { Hand } from '../../engine/types'

/** Per-frame inputs to the dribble path (three world coords, ft). */
export interface DribbleCtx {
  /** Ball socket of the dribbling hand, read after animation + IK. */
  socket: THREE.Vector3
  /** Socket position recorded at phase .08 (the release). */
  release: THREE.Vector3
  /** Where the ball meets the floor (y = BALL_R). */
  floor: THREE.Vector3
}

/** Ball position for dribble phase 0..1 (0 = contact, .5 = floor). `hand` is part of the contract; the path itself is hand-agnostic. */
export function dribbleBallPos(phase: number, _hand: Hand, ctx: DribbleCtx, out = new THREE.Vector3()): THREE.Vector3 {
  if (phase >= 0.88 || phase <= 0.08) return out.copy(ctx.socket)
  if (phase < 0.5) {
    const s = (phase - 0.08) / 0.42
    return out.lerpVectors(ctx.release, ctx.floor, 0.35 * s * s + 0.65 * s)
  }
  const s = (phase - 0.5) / 0.38
  return out.lerpVectors(ctx.floor, ctx.socket, 1 - (1 - s) * (1 - s))
}

/** Floor contact spot. `right` is the character's right; `feetMid` is the midpoint of the foot bones (betweenLegs). */
export function floorSpot(
  rootPos: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3, hand: Hand, speed: number, move?: string, feetMid?: THREE.Vector3,
): THREE.Vector3 {
  const p = new THREE.Vector3()
  if (move === 'betweenLegs' && feetMid) p.copy(feetMid)
  else if (move === 'behindBack') p.copy(rootPos).addScaledVector(forward, -0.6)
  else if (move === 'crossover') p.copy(rootPos).addScaledVector(forward, 0.9)
  else p.copy(rootPos).addScaledVector(right, hand === 'R' ? 0.9 : -0.9).addScaledVector(forward, 0.6 + 0.04 * speed)
  p.y = BALL_R
  return p
}
