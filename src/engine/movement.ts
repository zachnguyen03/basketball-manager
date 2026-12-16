import type { Game, PlayerInfo, PlayerState } from './types'
import type { Vec2 } from './vec'
import { add, angleDiff, angleOf, clamp, len, norm, scale, sub } from './vec'

const LATERAL_CAP = 13, LATERAL_ANGLE = Math.PI / 3, TURN_RATE = 8
const CLAMP_X = 46.6, CLAMP_Y = 24.6, PULL_MIN = 8

/** Body radius (ft) from BMI: 0.95 * sqrt(BMI/25), clamped to [0.9, 1.15]. */
export const bodyRadius = (info: PlayerInfo): number => clamp(0.95 * Math.sqrt(((703 * info.weightLb) / (info.heightIn * info.heightIn)) / 25), 0.9, 1.15)

/** Keep a non-inbounder inside the court limit (hard for a player who started the tick in bounds); one already outside is pulled in at most max(speed, 8 ft/s)*dt per tick (no teleport). */
function clampCourt(p: PlayerState, g: Game, dt: number, hard = false): void {
  if (g.inbound?.inbounder === p.id) return
  if (hard) { p.pos.x = clamp(p.pos.x, -CLAMP_X, CLAMP_X); p.pos.y = clamp(p.pos.y, -CLAMP_Y, CLAMP_Y); return }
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

  const a = p.action, jump = a.keys.jump, land = a.keys.land
  if (a.jumpHeight > 0 && jump !== undefined && land !== undefined && g.t >= jump && g.t <= land) {
    const s = (g.t - jump) / (land - jump)
    p.z = 4 * a.jumpHeight * s * (1 - s)
  } else p.z = 0
}

const mass = (p: PlayerState, g: Game): number =>
  p.info.weightLb * (0.75 + p.info.r.strength / 200) * (len(p.vel) < 3 && p.beatenUntil <= g.t ? 2.5 : 1)

/** Waypoint for a mover heading to `goal`: if a body within 6 ft ahead blocks the straight line, aim r_i + r_j + 1 ft to the side with more space. */
export function steerAround(g: Game, p: PlayerState, goal: Vec2): Vec2 {
  const to = sub(goal, p.pos), L = len(to)
  if (L < 1e-6) return goal
  const dir = scale(to, 1 / L), side = { x: -dir.y, y: dir.x }
  let blk: PlayerState | null = null, bp = 0
  for (const o of g.players) {
    if (o === p || o.id === g.inbound?.inbounder) continue
    const w = sub(o.pos, p.pos), proj = w.x * dir.x + w.y * dir.y, lat = Math.abs(w.x * dir.y - w.y * dir.x), r = bodyRadius(p.info) + bodyRadius(o.info)
    if (proj <= 0 || proj > Math.min(L, 6) || lat >= r + 1 || len(sub(goal, o.pos)) < r + 1.5) continue
    if (!blk || proj < bp) { blk = o; bp = proj }
  }
  if (!blk) return goal
  const off = bodyRadius(p.info) + bodyRadius(blk.info) + 1
  const wp = (s: number): Vec2 => add(add(blk!.pos, scale(side, s * off)), scale(dir, 1))
  const score = (s: number): number => {
    const c = wp(s)
    if (Math.abs(c.x) > CLAMP_X || Math.abs(c.y) > CLAMP_Y) return -99
    const cross = (blk!.pos.x - p.pos.x) * dir.y - (blk!.pos.y - p.pos.y) * dir.x // > 0: blocker sits right of the line, so s=1 (left) passes on the open side
    return Math.min(...g.players.filter(o => o !== p && o !== blk).map(o => len(sub(o.pos, c)))) + (s * cross > 0 ? 0.5 : 0)
  }
  const prev = sides.get(p)
  let pick = score(1) >= score(-1) ? 1 : -1
  if (prev && prev.id === blk.id && prev.until > g.t && score(prev.s) > -99) pick = prev.s // keep the chosen side ~0.5 s
  else sides.set(p, { s: pick, id: blk.id, until: g.t + 0.5 })
  return wp(pick)
}
const sides = new WeakMap<PlayerState, { s: number; id: string; until: number }>()

/** Body contact: 3 passes over all pairs, push apart to r_i + r_j split inversely by mass, kill approach velocity. */
export function resolveContacts(g: Game, dt = 1 / 60, inBounds?: Set<string>): void {
  const P = g.players, ib = g.inbound?.inbounder, M = P.map(p => mass(p, g))
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j]
      if (a.id === ib || b.id === ib || Math.abs(a.z - b.z) > 2.5) continue
      const sep = sub(b.pos, a.pos), sl = len(sep), min = bodyRadius(a.info) + bodyRadius(b.info)
      if (sl >= min) continue
      const n = sl < 1e-6 ? { x: 1, y: 0 } : scale(sep, 1 / sl)
      const ma = M[i], mb = M[j], pen = min - sl
      a.pos = sub(a.pos, scale(n, (pen * mb) / (ma + mb)))
      b.pos = add(b.pos, scale(n, (pen * ma) / (ma + mb)))
      const va = a.vel.x * n.x + a.vel.y * n.y, vb = b.vel.x * n.x + b.vel.y * n.y
      if (va > 0) a.vel = sub(a.vel, scale(n, va))
      if (vb < 0) b.vel = sub(b.vel, scale(n, vb))
    }
  }
  for (const p of P) clampCourt(p, g, dt, inBounds?.has(p.id))
}
