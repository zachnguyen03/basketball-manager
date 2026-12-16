import type { Game, PlayerInfo, PlayerState } from './types'
import { add, angleDiff, angleOf, clamp, len, norm, scale, sub } from './vec'

const LATERAL_CAP = 13, LATERAL_ANGLE = Math.PI / 3, TURN_RATE = 8
const CLAMP_X = 46.6, CLAMP_Y = 24.6, PULL_MIN = 8

/** Body radius (ft) from BMI: 0.95 * sqrt(BMI/25), clamped to [0.9, 1.15]. */
export const bodyRadius = (info: PlayerInfo): number => clamp(0.95 * Math.sqrt(((703 * info.weightLb) / (info.heightIn * info.heightIn)) / 25), 0.9, 1.15)

/** Keep a non-inbounder inside the court limit; one already outside is pulled in at most max(speed, 8 ft/s)*dt per tick (no teleport). */
function clampCourt(p: PlayerState, g: Game, dt: number): void {
  if (g.inbound?.inbounder === p.id) return
  const step = Math.max(len(p.vel), PULL_MIN) * dt
  p.pos.x = Math.sign(p.pos.x) * Math.max(Math.min(Math.abs(p.pos.x), CLAMP_X), Math.abs(p.pos.x) - step)
  p.pos.y = Math.sign(p.pos.y) * Math.max(Math.min(Math.abs(p.pos.y), CLAMP_Y), Math.abs(p.pos.y) - step)
}

/** Advance one player by dt: steering toward target, facing, bounds, jump height. */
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

  const speed = len(p.vel)
  const wantFace = p.faceTo ? angleOf(sub(p.faceTo, p.pos)) : speed > 2 ? angleOf(p.vel) : null
  if (wantFace !== null) p.facing += clamp(angleDiff(wantFace, p.facing), -TURN_RATE * dt, TURN_RATE * dt)

  clampCourt(p, g, dt)

  const a = p.action, jump = a.keys.jump, land = a.keys.land
  if (a.jumpHeight > 0 && jump !== undefined && land !== undefined && g.t >= jump && g.t <= land) {
    const s = (g.t - jump) / (land - jump)
    p.z = 4 * a.jumpHeight * s * (1 - s)
  } else p.z = 0
}

const mass = (p: PlayerState, g: Game): number =>
  p.info.weightLb * (0.75 + p.info.r.strength / 200) * (len(p.vel) < 3 && p.beatenUntil <= g.t ? 2.5 : 1)

/** Body contact: 3 passes over all pairs, push apart to r_i + r_j split inversely by mass, kill approach velocity. */
export function resolveContacts(g: Game, dt = 1 / 60): void {
  const P = g.players, ib = g.inbound?.inbounder
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j]
      if (a.id === ib || b.id === ib || Math.abs(a.z - b.z) > 2.5) continue
      const sep = sub(b.pos, a.pos), sl = len(sep), min = bodyRadius(a.info) + bodyRadius(b.info)
      if (sl >= min) continue
      const n = sl < 1e-6 ? { x: 1, y: 0 } : scale(sep, 1 / sl)
      const ma = mass(a, g), mb = mass(b, g), pen = min - sl
      a.pos = sub(a.pos, scale(n, (pen * mb) / (ma + mb)))
      b.pos = add(b.pos, scale(n, (pen * ma) / (ma + mb)))
      const va = a.vel.x * n.x + a.vel.y * n.y, vb = b.vel.x * n.x + b.vel.y * n.y
      if (va > 0) a.vel = sub(a.vel, scale(n, va))
      if (vb < 0) b.vel = sub(b.vel, scale(n, vb))
    }
  }
  for (const p of P) clampCourt(p, g, dt)
}
