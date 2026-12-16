import type { Game, PlayerState } from '../types'
import type { Vec2 } from '../vec'
import { attackSide, fromUV, toUV } from '../court'
import type { Side } from '../court'
import { add, clamp, dist, dot, lerp, norm, scale, sub } from '../vec'
import { TIMING, reachFt } from '../timing'
import { handCheckFoul } from '../odds'
import { bodyRadius } from '../movement'
import { attackHoop, foul, holder, looseSpot, setTarget, startBoxOut, startCloseout, startContest, startRebound } from '../game'
import { segDist } from './offense'

/** Defense scratch (assignments live on `PlayerState.guarding`; this is only help / box-out / contest bookkeeping). */
interface DS {
  poss: number
  help: { hid: string; id: string; helperOf: string | null } | null
  closing: Set<string>
  contests: { id: string; shooter: string; at: number }[]
  lastShot: unknown
  shotBall: unknown
  box: Set<string>
}
const states = new WeakMap<Game, DS>()
const ds = (g: Game): DS => {
  let s = states.get(g)
  if (!s) states.set(g, s = { poss: -1, help: null, closing: new Set(), contests: [], lastShot: null, shotBall: null, box: new Set() })
  return s
}

const pl = (g: Game, id: string | null): PlayerState | undefined => g.players.find(p => p.id === id)
const toward = (from: Vec2, to: Vec2, k: number): Vec2 => scale(norm(sub(to, from)), k)
const xy = (v: Vec2): Vec2 => ({ x: v.x, y: v.y })
const free = (p: PlayerState): boolean => p.action.kind === 'none' || p.action.kind === 'closeout'

/** Off-ball position relative to the man M, ball B and rim R. */
function offBall(p: PlayerState, M: Vec2, B: Vec2, R: Vec2): Vec2 {
  if (dist(M, R) <= 10) return add(M, add(toward(M, B, 1.2), toward(M, R, 0.8))) // post
  if (dist(M, B) < 22) return add(M, add(toward(M, B, 2.5), toward(M, R, 1.5))) // one pass away: deny
  if (M.y * B.y < 0 && Math.abs(M.y - B.y) > 15) { // help side
    const k = 0.3 + p.info.r.helpIQ / 200
    let P = { x: lerp(M.x, R.x, k), y: lerp(M.y, R.y, k) + 0.25 * (B.y - M.y) }
    if (dist(P, M) < 3) P = add(M, dist(P, M) < 1e-6 ? toward(M, R, 3) : toward(M, P, 3))
    return P
  }
  return add(M, add(toward(M, R, 2), toward(M, B, 1))) // sag
}

function onBallSpot(man: PlayerState, R: Vec2, side: Side, guard: PlayerState): Vec2 {
  const hd = toward(man.pos, R, 1), floor = bodyRadius(guard.info) + bodyRadius(man.info) + 0.3
  if (dot(man.vel, hd) > 10) return add(add(man.pos, scale(man.vel, 0.25)), scale(hd, Math.max(2.2, floor))) // drive: cut him off
  const { u } = toUV(side, man.pos), three = man.info.r.three
  return add(man.pos, scale(hd, Math.max(floor, 3 + (three < 60 && u > 22 ? 2.5 : 0) + (u > 30 ? 3 : 0) - (three >= 80 ? 0.7 : 0))))
}

/** At a possession change defender slot i guards opponent slot i; nothing else reassigns (screens switch in game.ts). */
function assign(g: Game, st: DS, def: PlayerState[]): void {
  st.poss = g.possession
  st.help = null
  st.closing.clear()
  st.contests.length = 0
  st.box.clear()
  for (const p of def) p.guarding = g.players[g.possession * 5 + p.slot].id
}

/** New shot: queue contests (defenders within 6 ft, plus a rim protector on rim attempts) timed to the shooter's jump. */
function trackShot(g: Game, st: DS, rim: Vec2): void {
  const ps = g.pendingShot
  if (!ps || ps === st.lastShot || ps.variant === 'ft') return
  st.lastShot = ps
  const S = pl(g, ps.shooter)!, defs = g.players.filter(p => p.team !== S.team)
  const at = Math.max(g.t, (S.action.keys.jump ?? g.t) + 0.05 - TIMING.contest.jump!)
  const near = defs.filter(p => dist(p.pos, S.pos) <= 6)
  for (const p of near) st.contests.push({ id: p.id, shooter: S.id, at })
  if (dist(S.pos, rim) > 8) return
  const far = defs.filter(p => !near.includes(p) && (pl(g, p.guarding) ? dist(pl(g, p.guarding)!.pos, S.pos) >= 8 : true))
  const prot = far.reduce<PlayerState | undefined>((a, p) => (!a || dist(p.pos, rim) < dist(a.pos, rim) ? p : a), undefined)
  if (prot && (prot.info.r.block >= 60 || prot.info.r.interiorD >= 60)) st.contests.push({ id: prot.id, shooter: S.id, at })
}

function fireContests(g: Game, st: DS): void {
  st.contests = st.contests.filter(c => {
    if (g.t < c.at) return true
    const p = pl(g, c.id)!, S = pl(g, c.shooter)!
    if (g.t - c.at < 1 && free(p)) { startContest(g, p); setTarget(p, add(p.pos, toward(p.pos, S.pos, 2)), 1); p.faceTo = xy(S.pos) }
    return false
  })
}

/** Help on drives: the best help-side defender plugs the path, the nearest teammate of the helper's man shades toward that man. */
function helpOnDrive(g: Game, st: DS, h: PlayerState | null, def: PlayerState[], rim: Vec2): void {
  if (st.help && st.help.hid !== h?.id) st.help = null // ball left the handler
  if (!h || st.help || dist(h.pos, rim) > 16) return
  const od = def.find(p => p.guarding === h.id)
  if (!od || !(od.beatenUntil > g.t || dist(od.pos, rim) > dist(h.pos, rim) + 1.5)) return
  const cands = def.filter(p => p !== od && free(p))
  const helper = cands.reduce<PlayerState | undefined>((a, p) => {
    const v = (q: PlayerState): number => q.info.r.helpIQ - 5 * segDist(q.pos, h.pos, rim)
    return !a || v(p) > v(a) ? p : a
  }, undefined)
  if (!helper) return
  const hm = pl(g, helper.guarding), others = cands.filter(p => p !== helper)
  const second = hm && others.length ? others.reduce((a, p) => (dist(p.pos, hm.pos) < dist(a.pos, hm.pos) ? p : a)) : null
  st.help = { hid: h.id, id: helper.id, helperOf: second?.id ?? null }
}

export function defenseThink(g: Game): void {
  const st = ds(g), off = g.possession, def = g.players.filter(p => p.team !== off)
  if (st.poss !== off || def.some(p => !p.guarding)) assign(g, st, def)
  const b = g.ball, H = holder(g), h = H && H.team === off ? H : null
  const R = xy(attackHoop(g, off)), side = attackSide(off, g.quarter), B = xy(g.ballPos)
  trackShot(g, st, R)
  fireContests(g, st)
  helpOnDrive(g, st, h, def, R)

  const shotFlight = b.mode === 'flight' && b.kind !== 'pass'
  if (b.mode === 'flight' && b.kind === 'shot' && b !== st.shotBall && g.phase === 'live') { // release: box out
    st.shotBall = b
    for (const p of def) {
      const m = pl(g, p.guarding)
      if (!m || !free(p) || dist(m.pos, R) > 10) continue
      startBoxOut(g, p, 2)
      st.box.add(p.id)
    }
  }
  if (!shotFlight) st.box.clear()
  if (b.mode !== 'flight' || b.kind !== 'pass') st.closing.clear()
  const nearest = def.reduce((a, p) => (dist(p.pos, looseSpot(g)) < dist(a.pos, looseSpot(g)) ? p : a))
  const transition = g.t < g.transitionUntil - 1

  for (const p of def) {
    if (!free(p) && !(p.action.kind === 'boxOut' && st.box.has(p.id))) continue
    const man = pl(g, p.guarding)!
    let pos: Vec2, urg = 1, face: Vec2 | null = B
    const manSpot = (): Vec2 => (man === h ? onBallSpot(man, R, side, p) : offBall(p, man.pos, B, R))

    if (shotFlight) {
      const loose = b.kind === 'loose' || b.touchedRim, at = looseSpot(g)
      if (st.box.has(p.id) && p.action.kind === 'boxOut' && !loose) { pos = add(man.pos, toward(man.pos, R, bodyRadius(p.info) + bodyRadius(man.info) + 0.1)); face = xy(man.pos) } // hold the box-out
      else if (loose && (st.box.has(p.id) || dist(p.pos, at) < 14 || p === nearest)) {
        pos = at; face = null
        if (dist(p.pos, g.ballPos) < 4 && g.ballPos.z < reachFt(p.info) + 2 && (b.vel.z < 0 || g.ballPos.z < 8)) startRebound(g, p)
      } else pos = manSpot()
    } else if (transition) {
      const mu = toUV(side, man.pos)
      pos = fromUV(side, clamp(mu.u - 8, 6, 20), clamp(mu.v * 0.5, -6, 6)); face = null
    } else if (b.mode === 'flight' && b.to && (st.closing.has(p.id) || (p.guarding === b.to && dist(p.pos, pl(g, b.to)!.pos) > 6))) {
      const r = pl(g, b.to)!, at = add(r.target, toward(r.target, R, 3)) // closeout
      if (!st.closing.has(p.id)) { st.closing.add(p.id); if (p.action.kind === 'none') startCloseout(g, p) }
      pos = at; urg = dist(p.pos, at) <= 6 ? 0.5 : 1; face = xy(r.pos)
    } else if (st.help?.id === p.id && h) {
      pos = add(h.pos, toward(h.pos, R, Math.min(6, dist(h.pos, R)))); face = xy(h.pos)
    } else if (st.help?.helperOf === p.id) {
      const hm = pl(g, pl(g, st.help.id)!.guarding)
      pos = hm ? lerp2(manSpot(), hm.pos, 0.5) : manSpot()
    } else {
      pos = manSpot()
      if (man === h) face = xy(man.pos)
      else urg = dist(p.pos, pos) > 6 ? 1 : 0.7
    }
    setTarget(p, pos, urg)
    p.faceTo = face
  }

  const od = h && g.phase === 'live' && (h.action.kind === 'none' || h.action.kind === 'dribbleMove') ? def.find(p => p.guarding === h.id) : undefined
  if (h && od && dist(od.pos, h.pos) < 3 && g.rng.chance(handCheckFoul(od, Math.hypot(h.vel.x, h.vel.y)))) foul(g, od, h, false)
}

const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) })
