import type { Vec3 } from './vec'
import type { Rng } from './rng'
import { BALL_R, BOARD_BOTTOM, BOARD_FROM_BASELINE, BOARD_H, BOARD_W, HALF_L, RIM_H, RIM_R, RIM_TUBE, hoop, isOut } from './court'
import type { Side } from './court'

export const G = 32.17, FLOOR_E = 0.78, RIM_E = 0.55, BOARD_E = 0.62, RIM_FRICTION = 0.15, SUB = 4
const BOARD_X = HALF_L - BOARD_FROM_BASELINE
const MAKE_R = 0.55
const SIDES: Side[] = [1, -1]

export interface FlightEvent { type: 'rim' | 'board' | 'floor' | 'make' | 'out'; side?: Side; at: Vec3 }
/** `out` is set once the first out-of-bounds floor contact has fired. */
export interface BallState { scored: boolean; out?: boolean }

/** Advance the ball by `dt` (split into SUB substeps). Mutates pos/vel/state. */
export function stepBall(pos: Vec3, vel: Vec3, dt: number, state: BallState): FlightEvent[] {
  const events: FlightEvent[] = []
  const h = dt / SUB
  for (let i = 0; i < SUB; i++) {
    const x0 = pos.x, y0 = pos.y, z0 = pos.z
    pos.x += vel.x * h
    pos.y += vel.y * h
    pos.z += vel.z * h - 0.5 * G * h * h // exact for constant gravity
    vel.z -= G * h

    for (const side of SIDES) {
      const c = hoop(side)
      // make: centre crosses rim plane downward inside the rim
      if (!state.scored && z0 >= RIM_H && pos.z < RIM_H) {
        const f = (z0 - RIM_H) / (z0 - pos.z)
        const cx = x0 + (pos.x - x0) * f, cy = y0 + (pos.y - y0) * f
        if (Math.hypot(cx - c.x, cy - c.y) < MAKE_R) {
          state.scored = true
          events.push({ type: 'make', side, at: { x: cx, y: cy, z: RIM_H } })
        }
      }
      // rim torus
      let hx = pos.x - c.x, hy = pos.y - c.y
      const hl = Math.hypot(hx, hy)
      if (hl < 1e-9) { hx = 1; hy = 0 } else { hx /= hl; hy /= hl }
      const qx = c.x + hx * RIM_R, qy = c.y + hy * RIM_R
      let nx = pos.x - qx, ny = pos.y - qy, nz = pos.z - RIM_H
      const nl = Math.hypot(nx, ny, nz), reach = BALL_R + RIM_TUBE
      if (nl < reach) {
        if (nl < 1e-9) { nx = 0; ny = 0; nz = 1 } else { nx /= nl; ny /= nl; nz /= nl }
        const vn = vel.x * nx + vel.y * ny + vel.z * nz
        if (vn < 0) {
          vel.x = (vel.x - vn * nx) * (1 - RIM_FRICTION) - vn * nx * RIM_E
          vel.y = (vel.y - vn * ny) * (1 - RIM_FRICTION) - vn * ny * RIM_E
          vel.z = (vel.z - vn * nz) * (1 - RIM_FRICTION) - vn * nz * RIM_E
          pos.x = qx + nx * reach; pos.y = qy + ny * reach; pos.z = RIM_H + nz * reach
          events.push({ type: 'rim', side, at: { x: qx, y: qy, z: RIM_H } })
        }
      }
      // backboard (front face toward the court)
      const d = side * (BOARD_X - pos.x)
      if (d >= 0 && d < BALL_R && side * vel.x > 0 && Math.abs(pos.y) <= BOARD_W / 2
        && pos.z >= BOARD_BOTTOM && pos.z <= BOARD_BOTTOM + BOARD_H) {
        vel.x = -vel.x * BOARD_E
        pos.x = side * (BOARD_X - side * BALL_R)
        events.push({ type: 'board', side, at: { x: side * BOARD_X, y: pos.y, z: pos.z } })
      }
    }

    // floor
    if (pos.z < BALL_R) {
      const impact = vel.z
      pos.z = BALL_R
      vel.z = -impact * FLOOR_E
      if (vel.z < 1) {
        // rolling: 0.98 per 1/60 s of simulated time
        vel.z = 0
        const k = Math.pow(0.98, h * 60)
        vel.x *= k; vel.y *= k
      } else { vel.x *= 0.92; vel.y *= 0.92 }
      const at = { x: pos.x, y: pos.y, z: BALL_R }
      if (impact < -1) events.push({ type: 'floor', at })
      if (!state.out && isOut(pos)) { state.out = true; events.push({ type: 'out', at }) }
    }
  }
  return events
}

export interface FlightResult { events: (FlightEvent & { t: number })[]; scored: boolean; firstFloor: Vec3 | null }

/** Predict a flight on copies of pos/vel; stops at the first floor contact. */
export function simulateFlight(pos: Vec3, vel: Vec3, maxT = 4, dt = 1 / 60): FlightResult {
  const p = { ...pos }, v = { ...vel }, state: BallState = { scored: false }
  const events: FlightResult['events'] = []
  let firstFloor: Vec3 | null = null
  for (let t = 0; t < maxT && !firstFloor; t += dt) {
    for (const e of stepBall(p, v, dt, state)) {
      events.push({ ...e, t: t + dt })
      if (e.type === 'floor' && !firstFloor) firstFloor = e.at
    }
  }
  return { events, scored: state.scored, firstFloor }
}

/** Launch velocity reaching `target` at launch angle `angleDeg` (raised in 5° steps until feasible, max 80°). */
export function launchVel(from: Vec3, target: Vec3, angleDeg: number): Vec3 {
  const dx = target.x - from.x, dy = target.y - from.y
  const D = Math.hypot(dx, dy), H = target.z - from.z
  let a = angleDeg
  const denom = (deg: number) => { const th = deg * Math.PI / 180; return 2 * Math.cos(th) ** 2 * (D * Math.tan(th) - H) }
  while (denom(a) <= 0 && a < 80) a = Math.min(80, a + 5)
  const th = a * Math.PI / 180
  const v = Math.sqrt(G * D * D / Math.max(denom(a), 1e-6))
  const ux = D < 1e-9 ? 1 : dx / D, uy = D < 1e-9 ? 0 : dy / D
  return { x: v * Math.cos(th) * ux, y: v * Math.cos(th) * uy, z: v * Math.sin(th) }
}

/** Choose a release velocity that makes (wantMake) or misses the shot, verified by simulation. */
export function solveShot(
  from: Vec3, side: Side, wantMake: boolean, rng: Rng, opts: { angleDeg: number; glass: boolean },
): { vel: Vec3; sim: FlightResult } {
  const rim = hoop(side)
  const attempt = (target: Vec3) => {
    const vel = launchVel(from, target, opts.angleDeg)
    return { vel, sim: simulateFlight(from, vel) }
  }
  const tries = 12

  if (wantMake) {
    if (opts.glass) {
      const ys = [0.4, 0.6, 0.85, 1.1], zs = [11.0, 11.3, 11.6, 11.9]
      const sgn = from.y < 0 ? -1 : 1, start = rng.int(0, 15)
      for (let k = 0; k < 16; k++) {
        const i = (start + k) % 16
        const r = attempt({ x: side * (BOARD_X - 0.45), y: rim.y + sgn * ys[i >> 2], z: zs[i & 3] })
        if (r.sim.scored) return r
      }
    }
    let r = attempt(rim)
    for (let i = 0; i < tries; i++) {
      const s = i === tries - 1 ? 0 : Math.pow(0.6, i)
      r = attempt({
        x: rim.x + side * (0.05 + 0.08 * rng.normal()) * s,
        y: rim.y + 0.12 * rng.normal() * s,
        z: RIM_H,
      })
      if (r.sim.scored) return r
    }
    return r
  }

  for (let i = 0; i < tries; i++) {
    const ang = rng.range(0, 2 * Math.PI), mag = rng.range(0.55, 1.1)
    const r = attempt({ x: rim.x + Math.cos(ang) * mag, y: rim.y + Math.sin(ang) * mag, z: RIM_H })
    if (!r.sim.scored) return r
  }
  return attempt({ x: rim.x + side * 1.25, y: rim.y, z: RIM_H })
}

export interface BodyHit { pos: { x: number; y: number }; z: number; heightFt: number; r: number; handR: number; handTop: number }
/** Ball vs a player: body cylinder (r) up to heightFt, hand cylinder (handR) up to handTop. On a hit, bounce the horizontal velocity off the contact normal (x0.45), halve vz, push the ball out. */
export function hitBody(ball: Vec3, vel: Vec3, p: BodyHit): boolean {
  const dx = ball.x - p.pos.x, dy = ball.y - p.pos.y, d = Math.hypot(dx, dy)
  const R = Math.max(ball.z >= p.z && ball.z <= p.z + p.heightFt ? p.r : 0, ball.z <= p.handTop ? p.handR : 0) + BALL_R
  if (ball.z < p.z || R <= BALL_R) return false
  if (d >= R) return false
  const nx = d < 1e-6 ? 1 : dx / d, ny = d < 1e-6 ? 0 : dy / d
  const vn = vel.x * nx + vel.y * ny
  // reflect: v - 2(v.n)n, x0.45 (only when moving into the body; otherwise it is already leaving)
  if (vn < 0) { vel.x = (vel.x - 2 * vn * nx) * 0.45; vel.y = (vel.y - 2 * vn * ny) * 0.45 } else { vel.x *= 0.45; vel.y *= 0.45 }
  vel.z *= 0.5
  ball.x = p.pos.x + nx * R
  ball.y = p.pos.y + ny * R
  return true
}
