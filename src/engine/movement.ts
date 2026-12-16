import type { Game, PlayerState } from './types'
import { add, angleDiff, angleOf, clamp, len, norm, scale, sub } from './vec'

const LATERAL_CAP = 13, LATERAL_ANGLE = Math.PI / 3, TURN_RATE = 8, SEPARATION = 1.7

/** Advance one player by dt: steering toward target, separation, facing, bounds, jump height. */
export function movePlayer(p: PlayerState, g: Game, dt: number): void {
  const r = p.info.r
  const to = sub(p.target, p.pos), d = len(to), dir = norm(to)
  let want = (17 + r.speed * 0.09) * p.urgency
  if (g.ball.mode !== 'flight' && g.ball.mode !== 'dead' && g.ball.holder === p.id) want *= 0.92
  if (p.beatenUntil > g.t) want *= 0.35
  want *= d < 0.1 ? 0 : Math.min(1, d / 3) // arrive: slow within 3 ft
  if (want > 0 && Math.abs(angleDiff(p.facing, angleOf(dir))) > LATERAL_ANGLE) want = Math.min(want, LATERAL_CAP)

  const desired = scale(dir, want)
  const accel = (18 + r.accel * 0.12) * (want < len(p.vel) ? 1.5 : 1)
  const dv = sub(desired, p.vel), lim = accel * dt, dl = len(dv)
  p.vel = dl <= lim ? desired : add(p.vel, scale(dv, lim / dl))
  p.pos = add(p.pos, scale(p.vel, dt))

  // separation: each pair is resolved once, by its lower-indexed member
  const i = g.players.indexOf(p)
  for (let j = i + 1; j < g.players.length; j++) {
    const o = g.players[j], sep = sub(o.pos, p.pos), sl = len(sep)
    if (sl >= SEPARATION) continue
    const push = scale(sl < 1e-6 ? { x: 1, y: 0 } : scale(sep, 1 / sl), (SEPARATION - sl) / 2)
    p.pos = sub(p.pos, push)
    o.pos = add(o.pos, push)
  }

  const speed = len(p.vel)
  const wantFace = p.faceTo ? angleOf(sub(p.faceTo, p.pos)) : speed > 2 ? angleOf(p.vel) : null
  if (wantFace !== null) p.facing += clamp(angleDiff(wantFace, p.facing), -TURN_RATE * dt, TURN_RATE * dt)

  if (g.inbound?.inbounder !== p.id) {
    p.pos.x = clamp(p.pos.x, -47.5, 47.5)
    p.pos.y = clamp(p.pos.y, -25.5, 25.5)
  }

  const a = p.action, jump = a.keys.jump, land = a.keys.land
  if (a.jumpHeight > 0 && jump !== undefined && land !== undefined && g.t >= jump && g.t <= land) {
    const s = (g.t - jump) / (land - jump)
    p.z = 4 * a.jumpHeight * s * (1 - s)
  } else p.z = 0
}
