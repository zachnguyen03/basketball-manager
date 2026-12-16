import type { Game, MoveVariant, PassVariant, PlayerState, PlayType } from '../types'
import type { Side, SpotName } from '../court'
import type { Vec2 } from '../vec'
import { attackSide, isThree, spot, toUV, zone } from '../court'
import { add, dist, dot, norm, perpLeft, scale, sub } from '../vec'
import { attackHoop, bodyBox, holder, passPath, redecideWait, passRelease, looseSpot, onBall, opponents, setTarget, startDribbleMove, startPass, startScreen, startShot, teammates } from '../game'
import { bodyRadius, steerAround } from '../movement'
import { heightFt, maxJump, reachFt } from '../timing'
import { hitBody } from '../physics'
import { interceptChance, shotMake } from '../odds'

/** Per-play scratch state stored in `g.play.data`. */
interface PD {
  hid?: string; caughtAt?: number; nextDecide?: number; nextMove?: number; driving?: number; stepbackUntil?: number; arrived?: boolean
  screener?: string; stage?: number; stageAt?: number; drv?: number
  iso?: string
  poster?: string; blockSide?: number; entered?: boolean; postPlan?: 'drop' | 'hook' | 'fade'
  nextRev?: number; cut?: { id: string; until: number; dest: Vec2 } | null; cutCool?: number
  reloc?: Record<string, { pos: Vec2; until: number }>
}
/** Urgency clock: whichever runs out first, the shot clock or the quarter. */
const urgentClock = (g: Game): number => Math.min(g.shotClock, g.clock)
const pd = (g: Game): PD => g.play!.data as PD

interface Slot { pos: Vec2; urg: number; role: string; free: boolean; face: Vec2 | null }
type Plan = Map<PlayerState, Slot>
interface Shot { kind: 'shoot' | 'layup' | 'dunk'; variant: string; ep: number }
interface PassOpt { m: PlayerState; variant: PassVariant; alley: boolean; risk: number; v: number; blocked: boolean }

const ALL5: SpotName[] = ['top', 'wingL', 'wingR', 'cornerL', 'cornerR']
const SPACE_SPOTS: SpotName[] = [...ALL5, 'slotL', 'slotR']
const OPEN = 6 // closest defender farther than this = open (ft)

// ───────────────────────── small helpers ─────────────────────────

export function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a), l2 = dot(ab, ab)
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2))
  return dist(p, add(a, scale(ab, t)))
}
const closest = (g: Game, p: PlayerState) => {
  const def = opponents(g, p).reduce((a, b) => (dist(b.pos, p.pos) < dist(a.pos, p.pos) ? b : a))
  return { def, d: dist(def.pos, p.pos) }
}
const canDunk = (p: PlayerState): boolean => reachFt(p.info) + maxJump(p.info.r) >= 10.6 && p.info.r.dunk >= 40
const isBig = (p: PlayerState): boolean => p.info.pos === 'PF' || p.info.pos === 'C'
const roleOf = (s: SpotName): string => (s.startsWith('corner') ? 'corner' : 'wing')
const find = (g: Game, id: string | undefined): PlayerState | undefined => g.players.find(p => p.id === id)
const best = <T>(xs: T[], f: (x: T) => number): T | undefined => xs.reduce<T | undefined>((a, x) => (a === undefined || f(x) > f(a) ? x : a), undefined)

/** No opponent (bar a beaten on-ball defender) within 3 ft of the segment p → rim. */
const laneOpen = (g: Game, p: PlayerState): boolean => {
  const rim = attackHoop(g, p.team)
  return opponents(g, p).every(o => (o.guarding === p.id && o.beatenUntil > g.t) || segDist(o.pos, p.pos, rim) > 3)
}
/** Combined intercept chance of every defender near the lane from → to. */
function passRisk(g: Game, from: PlayerState, to: Vec2, variant: PassVariant): number {
  let keep = 1
  for (const o of opponents(g, from)) keep *= 1 - interceptChance(o, segDist(o.pos, from.pos, to), variant)
  return 1 - keep
}
/** Whether a pass of `variant` released now meets a body (anyone but the receiver; margin covers drift): the same geometry the engine's deflections use. */
export function laneBlocked(g: Game, from: PlayerState, to: PlayerState, variant: PassVariant, windup = 0.35, extra = 0): boolean {
  const start = { x: from.pos.x, y: from.pos.y, z: passRelease(from.info, variant) }, path = passPath(start, to, variant), end = path[path.length - 1]
  return g.players.some(o => o.id !== from.id && o.id !== to.id && path.some(q => {
    if ((variant === 'bounce' && q.z < 1.1) || (q.t <= 0.03 && o.guarding === from.id) || Math.hypot(q.x - end.x, q.y - end.y, q.z - end.z) < 2.5) return false
    const t = Math.min(q.t + windup, 1) // bodies drift during the wind-up (none left at release) and the flight; the receiver's defender also closes out on the catch point at ~18 ft/s
    const hit = (pos: Vec2): boolean => hitBody({ x: q.x, y: q.y, z: q.z }, { x: 0, y: 0, z: 0 }, bodyBox({ ...o, pos }, o.guarding === from.id ? 0.3 + extra : variant === 'lob' || variant === 'overhead' ? 1.5 + extra : 0.9 + extra)) // the passer's own defender is adjacent: nearly his real torso, a small drift margin
    const gap = dist(o.pos, end), k = o.guarding !== to.id ? 0 : Math.min(1, 18 * t / Math.max(gap, 1e-6))
    return hit({ x: o.pos.x + o.vel.x * t, y: o.pos.y + o.vel.y * t }) || (k > 0 && hit({ x: o.pos.x + (end.x - o.pos.x) * k, y: o.pos.y + (end.y - o.pos.y) * k }))
  }))
}
/** Spot of the 5-out set the handler is at (within 8 ft), else the top. */
function handlerSpot(g: Game, side: Side, h: PlayerState): SpotName {
  const s = best(ALL5, n => -dist(h.pos, spot(side, n)))!
  return dist(h.pos, spot(side, s)) <= 8 ? s : 'top'
}

// ───────────────────────── plan (off-ball targets) ─────────────────────────

const put = (plan: Plan, p: PlayerState, pos: Vec2, urg: number, role: string, free = false, face: Vec2 | null = null): void => {
  plan.set(p, { pos, urg, role, free, face })
}

/** Greedy assignment of players to spots by distance. */
function fill(g: Game, side: Side, plan: Plan, players: PlayerState[], spots: SpotName[]): void {
  const rim = attackHoop(g, players[0]?.team ?? g.possession)
  const pairs = players.flatMap(p => spots.map(s => ({ p, s, d: dist(p.pos, spot(side, s)) }))).sort((a, b) => a.d - b.d)
  const done = new Set<PlayerState>(), used = new Set<SpotName>()
  for (const { p, s } of pairs) {
    if (done.has(p) || used.has(s)) continue
    done.add(p); used.add(s)
    put(plan, p, spot(side, s), 0.6, roleOf(s), true, { x: rim.x, y: rim.y })
  }
}

/** Spacing fix: of two off-ball teammates within 10 ft, the higher slot moves to the nearest unoccupied spot. */
function spacing(side: Side, plan: Plan): void {
  const es = [...plan.entries()].sort(([a], [b]) => a.slot - b.slot)
  for (let j = 1; j < es.length; j++) {
    const hi = es[j][1]
    if (!hi.free || !es.slice(0, j).some(([, lo]) => dist(lo.pos, hi.pos) < 10)) continue
    const cand = SPACE_SPOTS.map(n => spot(side, n)).filter(c => es.every(([, o]) => o === hi || dist(o.pos, c) >= 10))
    const nearest = best(cand, c => -dist(c, hi.pos))
    if (nearest) hi.pos = nearest
  }
}

const LANES: PassVariant[] = ['chest', 'bounce']
const openAt = (g: Game, h: PlayerState, m: PlayerState, pos: Vec2): boolean => LANES.some(v => !laneBlocked(g, h, { ...m, pos, vel: { x: 0, y: 0 } }, v))

/** Off-ball relocation: a spacer whose straight lane from the handler is body-blocked slides along the arc / steps out to the nearest spot with a clear lane (held ~1.5 s). */
function relocate(g: Game, h: PlayerState, side: Side, plan: Plan): void {
  const b = g.ball
  if ((b.mode !== 'held' && b.mode !== 'dribble') || b.holder !== h.id || g.phase !== 'live' || !g.play) return
  const D = pd(g), R = (D.reloc ??= {}), rim = attackHoop(g, h.team)
  for (const [m, s] of plan) {
    if (!s.free || m.action.kind !== 'none') continue
    const cur = R[m.id]
    if (cur && dist(cur.pos, s.pos) < 12 && (g.t < cur.until || (!openAt(g, h, m, s.pos) && openAt(g, h, m, cur.pos)))) { s.pos = cur.pos; continue } // keep the spot while its lane is clear; go home only when home's lane is clear too
    delete R[m.id]
    if (openAt(g, h, m, m.pos)) continue
    const home = s.pos, three = isThree(home, side), out = norm(sub(home, rim)), along = perpLeft(out)
    const cands: Vec2[] = []
    for (const k of [3, 6, 9]) for (const sg of [1, -1]) cands.push(add(home, scale(along, sg * k)))
    for (const k of [3, 6]) for (const sg of [1, -1]) cands.push(add(add(home, scale(out, 3)), scale(along, sg * k)))
    const ok = cands.filter(c => Math.abs(c.x) <= 46 && Math.abs(c.y) <= 24 && isThree(c, side) === three && dist(c, h.pos) > 8
      && [...plan].every(([o, t]) => o === m || dist(t.pos, c) > 7) && openAt(g, h, m, c))
    const pick = best(ok, c => -dist(c, m.pos))
    if (pick) { R[m.id] = { pos: pick, until: g.t + 1.5 }; s.pos = pick }
  }
}

function apply(g: Game, plan: Plan): void {
  const b = g.ball
  for (const [p, s] of plan) {
    p.role = s.role
    if (p.action.kind !== 'none' || (b.mode === 'flight' && b.to === p.id)) continue
    setTarget(p, s.role === 'cutter' || s.role === 'roller' || s.role === 'runner' ? steerAround(g, p, s.pos) : s.pos, s.urg)
    p.faceTo = s.face
  }
}

function buildPlan(g: Game, h: PlayerState, side: Side): Plan {
  const plan: Plan = new Map(), off = teammates(g, h), rim = attackHoop(g, h.team), faceRim = { x: rim.x, y: rim.y }
  const type = g.play?.type, D = g.play ? pd(g) : null
  const hs = handlerSpot(g, side, h), five = ALL5.filter(s => s !== hs)
  switch (type) {
    case 'fastbreak': {
      const big = best(off, p => p.info.heightIn)!
      const rest = off.filter(p => p !== big).sort((a, b) => b.info.r.speed - a.info.r.speed)
      const dunkSide: SpotName = toUV(side, h.pos).v > 0 ? 'dunkerR' : 'dunkerL'
      put(plan, big, spot(side, dunkSide), 1, 'runner', false, faceRim)
      fill(g, side, plan, rest.slice(0, 2), ['cornerL', 'cornerR'])
      for (const p of rest.slice(0, 2)) Object.assign(plan.get(p)!, { urg: 1, role: 'runner', free: false })
      if (rest[2]) put(plan, rest[2], spot(side, 'top'), 1, 'safety', false, faceRim)
      break
    }
    case 'iso': {
      const iso = find(g, D!.iso)
      if (!iso || iso === h) { fill(g, side, plan, off, five); break }
      const wing: SpotName = toUV(side, iso.pos).v > 0 ? 'wingL' : 'wingR'
      const w = wing === hs ? (wing === 'wingL' ? 'wingR' : 'wingL') : wing
      put(plan, iso, spot(side, w), 0.7, 'wing', false, faceRim)
      fill(g, side, plan, off.filter(p => p !== iso), five.filter(s => s !== w))
      break
    }
    case 'post': {
      const poster = find(g, D!.poster)
      D!.blockSide ??= toUV(side, h.pos).v >= 0 ? 1 : -1
      const weak: SpotName = D!.blockSide! > 0 ? 'cornerR' : 'cornerL'
      const spots = (['top', 'wingL', 'wingR', weak] as SpotName[]).filter(s => s !== hs || poster === h)
      if (!poster || poster === h) { fill(g, side, plan, off, spots); break }
      put(plan, poster, spot(side, D!.blockSide! > 0 ? 'blockL' : 'blockR'), 0.6, 'post', false, faceRim)
      fill(g, side, plan, off.filter(p => p !== poster), spots)
      break
    }
    case 'pnr': {
      const scr = find(g, D!.screener)
      if (!scr || scr === h || !D!.stage) { fill(g, side, plan, off, five); break }
      const others = off.filter(p => p !== scr)
      let taken = five
      if (D!.stage === 3) { // roll (low three) or pop to the nearest arc spot
        if (scr.info.r.three < 70) put(plan, scr, spot(side, 'rim'), 1, 'roller')
        else {
          const pop = best(five.filter(s => s === 'top' || s.startsWith('wing')), s => -dist(scr.pos, spot(side, s)))!
          put(plan, scr, spot(side, pop), 0.9, 'wing', true, faceRim)
          taken = five.filter(s => s !== pop)
        }
      } else if (D!.stage === 1) {
        put(plan, scr, screenSpot(g, h, scr, D!), 1, 'screener')
      }
      fill(g, side, plan, others, taken)
      break
    }
    case 'motion': {
      const cutter = D!.cut ? find(g, D!.cut.id) : undefined
      if (cutter && D!.cut) put(plan, cutter, D!.cut.dest, 1, 'cutter', false, faceRim)
      fill(g, side, plan, off.filter(p => p !== cutter), five)
      break
    }
    default: fill(g, side, plan, off, five)
  }
  spacing(side, plan)
  relocate(g, h, side, plan)
  return plan
}

/** Where the pnr screener sets up: r_s + r_d + 0.1 from the handler's defender, on the drive side. */
function screenSpot(g: Game, h: PlayerState, s: PlayerState, D: PD): Vec2 {
  const def = onBall(g, h)
  return add(def.pos, scale(perpLeft(norm(sub(attackHoop(g, h.team), def.pos))), D.drv! * (bodyRadius(s.info) + bodyRadius(def.info) + 0.1)))
}

/** Play state transitions (pnr stages, motion cuts): the only place besides handler decisions that acts or rolls the RNG. */
function advancePlay(g: Game, h: PlayerState, side: Side): void {
  const D = pd(g), rim = attackHoop(g, h.team)
  if (g.play!.type === 'pnr') {
    const scr = find(g, D.screener)
    if (!scr || scr === h) return
    if (!D.stage && D.arrived) { // handler is at the top: start the screen
      const def = onBall(g, h)
      D.drv = dot(perpLeft(norm(sub(rim, def.pos))), sub(scr.pos, def.pos)) >= 0 ? 1 : -1
      D.stage = 1; D.stageAt = g.t
    }
    if (D.stage === 1 && scr.action.kind === 'none' && (dist(scr.pos, screenSpot(g, h, scr, D)) < 1.2 || g.t - D.stageAt! > 3)) {
      startScreen(g, scr, 1.6); D.stage = 2; D.stageAt = g.t
    }
    if (D.stage === 2 && scr.action.kind !== 'screen') D.stage = 3 // screen used
  } else if (g.play!.type === 'motion') {
    if (D.cut && g.t >= D.cut.until) { D.cut = null; D.cutCool = g.t + 3 }
    if (D.cut || g.t < (D.cutCool ?? 0)) return
    for (const p of teammates(g, h)) {
      const def = opponents(g, h).find(o => o.guarding === p.id)
      if (p.role === 'corner' || p.action.kind !== 'none' || !def) continue
      const watching = !!def.faceTo && dist(def.faceTo, g.ballPos) < 1.5
      if ((dist(def.pos, p.pos) > 4 || watching) && g.rng.chance(0.15)) {
        const n: SpotName = g.rng.chance(1 / 3) ? 'rim' : toUV(side, p.pos).v > 0 ? 'dunkerL' : 'dunkerR'
        D.cut = { id: p.id, until: g.t + 1.5, dest: spot(side, n) }
        break
      }
    }
  }
}

// ───────────────────────── shots, passes, moves ─────────────────────────

function chooseShot(g: Game, h: PlayerState, side: Side): Shot {
  const D = pd(g), rim = attackHoop(g, h.team), d = dist(h.pos, rim), { def, d: cd } = closest(g, h), r = h.info.r
  const open = cd > OPEN, uv = toUV(side, h.pos), speed = Math.hypot(h.vel.x, h.vel.y)
  const fast = g.play?.type === 'fastbreak'
  let kind: Shot['kind'] = 'shoot', variant: string
  if (d < 4) {
    if (canDunk(h) && (open || r.dunk >= 70)) {
      kind = 'dunk'
      variant = r.dunk >= 85 && open && fast && g.rng.chance(0.25) ? 'windmill' : g.rng.chance(0.35) ? 'tomahawk' : 'twoHand'
    } else {
      kind = 'layup'
      const to = norm(sub(rim, h.pos))
      const ahead = opponents(g, h).some(o => { const w = sub(o.pos, h.pos), pr = dot(w, to); return pr > 0 && pr < 6 && Math.abs(w.x * to.y - w.y * to.x) < 2.5 })
      const towardBaseline = -side * h.vel.x < -1
      variant = cd < 3 && g.rng.chance(0.6) ? 'contact' : ahead ? 'euro'
        : Math.abs(uv.v) > 2.5 && towardBaseline && g.rng.chance(0.25) ? 'reverse' : 'fingerRoll'
    }
  } else if (d <= 10) variant = isBig(h) ? 'hook' : 'floater'
  else if (g.t - (D.caughtAt ?? -9) < 1.2 && speed < 3) variant = 'set'
  else if ((D.stepbackUntil ?? 0) > g.t) variant = 'stepback'
  else if (['PF', 'C', 'SF'].includes(h.info.pos) && zone(h.pos, side) === 'mid' && cd < 3.5 && g.rng.chance(0.4)) variant = 'fadeaway'
  else variant = 'pullup'
  return { kind, variant, ep: shotMake(g, h, kind, variant, cd, def) * (isThree(h.pos, side) ? 3 : 2) }
}

/** Value cost of an arc pass: slower, and a lane that needs one is a contested one. */
const ARC_COST: Partial<Record<PassVariant, number>> = { overhead: 0.1, lob: 0.2 }

function passOptions(g: Game, h: PlayerState, side: Side): PassOpt[] {
  const rim = attackHoop(g, h.team)
  return teammates(g, h).filter(m => dist(m.pos, h.pos) <= 45).map(m => {
    const md = dist(m.pos, rim), mc = closest(g, m)
    const alley = md < 6 && canDunk(m) && laneOpen(g, m) && (m.role === 'roller' || m.role === 'cutter')
    let variant: PassVariant = 'lob', risk = alley ? passRisk(g, h, m.pos, 'lob') : 1, blocked = false
    if (!alley) {
      // straight lanes first (chest, or a bounce under the blocker), then arcs over him; none clear = blocked, not an option
      const groups: PassVariant[][] = dist(m.pos, h.pos) >= 5 ? [['chest', 'bounce'], ['overhead', 'lob']] : [['chest', 'bounce']]
      for (const group of groups) {
        const clear = group.filter(v => !laneBlocked(g, h, m, v)).map(v => ({ v, r: passRisk(g, h, m.pos, v) }))
        if (!clear.length) continue
        const pick = clear.reduce((x, y) => (y.r < x.r - 0.01 ? y : x))
        variant = pick.v; risk = pick.r
        break
      }
      if (risk === 1) { blocked = true; variant = 'chest'; risk = passRisk(g, h, m.pos, 'chest') }
    }
    const kind = alley ? 'dunk' : md <= 8 ? 'layup' : 'shoot'
    const ep = shotMake(g, m, kind, alley ? 'alleyOop' : kind === 'layup' ? 'fingerRoll' : 'set', mc.d + 3, mc.def) * (isThree(m.pos, side) ? 3 : 2)
    return { m, variant, alley, risk, v: ep * (1 - risk) - 0.12 - (alley ? 0 : ARC_COST[variant] ?? 0), blocked }
  })
}
const doPass = (g: Game, h: PlayerState, o: PassOpt): void => startPass(g, h, o.m, o.variant, { alleyOop: o.alley, holdIfBlocked: true })

const MOVES: [MoveVariant, number][] = [['crossover', 0.3], ['betweenLegs', 0.2], ['behindBack', 0.15], ['hesitation', 0.15], ['stepback', 0.1], ['speedBurst', 0.1]]

/** Probing or driving into a close on-ball defender who is between the handler and the rim: maybe a dribble move. */
function maybeMove(g: Game, h: PlayerState): boolean {
  const D = pd(g)
  if (g.t < (D.nextMove ?? 0)) return false
  const rim = attackHoop(g, h.team), def = onBall(g, h), to = sub(rim, h.pos), w = sub(def.pos, h.pos), l = Math.hypot(to.x, to.y)
  const proj = dot(w, to) / (l || 1), perp = Math.abs(w.x * to.y - w.y * to.x) / (l || 1)
  if (dist(def.pos, h.pos) > 4.5 || proj <= 0 || proj >= l || perp > 3) return false
  const opts = MOVES.filter(([v]) => v !== 'stepback' || h.info.r.three >= 65)
  const v = opts[g.rng.weighted(opts.map(([, w]) => ({ w })))][0]
  startDribbleMove(g, h, v)
  D.nextMove = g.t + g.rng.range(1.2, 2.6)
  if (v === 'stepback') D.stepbackUntil = g.t + 1.5
  return true
}

// ───────────────────────── handler decisions ─────────────────────────

function driveStep(g: Game, h: PlayerState, side: Side): void {
  const D = pd(g), rim = attackHoop(g, h.team), d = dist(h.pos, rim), od = onBall(g, h)
  const to = norm(sub(rim, h.pos)) // blocked = a body ahead, within 3 ft, still in the lane (one that is merely beside the path can be driven around)
  const blocked = d <= 5.5 && opponents(g, h).some(o => {
    const w = sub(o.pos, h.pos)
    return !(o === od && o.beatenUntil > g.t) && dist(o.pos, h.pos) < bodyRadius(h.info) + bodyRadius(o.info) + 0.6 && dot(w, to) > 0 && Math.abs(w.x * to.y - w.y * to.x) < bodyRadius(h.info) + bodyRadius(o.info) + 0.5
  })
  if (d <= 3.5 || blocked || urgentClock(g) < 1.2) { // out of time on a stalled drive: shoot
    D.driving = 0
    const s = chooseShot(g, h, side)
    const kick = blocked && d > 3.5 && urgentClock(g) >= 1.2 ? best(passOptions(g, h, side).filter(o => o.risk < 0.25 && !o.alley && !o.blocked), o => o.v) : undefined // collapse: kick out
    if (kick && kick.v > s.ep) return doPass(g, h, kick)
    startShot(g, h, s.kind, s.variant)
  } else if (!maybeMove(g, h)) setTarget(h, steerAround(g, h, spot(side, 'rim')), 1)
}

function decide(g: Game, h: PlayerState, side: Side): void {
  const D = pd(g), type = g.play!.type, sc = urgentClock(g), rim = attackHoop(g, h.team), d = dist(h.pos, rim)
  const since = g.t - (D.caughtAt ?? g.t), cl = closest(g, h), r = h.info.r

  const shot = chooseShot(g, h, side)
  let shootV = d <= 27 || sc < 4 ? shot.ep : -Infinity
  if (since < 0.6 && sc >= 4 && !(cl.d > OPEN && r.three >= 60 && d > 10)) shootV = -Infinity
  const driveV = d > 6 && laneOpen(g, h) ? shotMake(g, h, 'layup', 'fingerRoll', 6, null) * 2 : -Infinity
  const passes = passOptions(g, h, side)

  if (sc < 4) { // best of shoot / drive
    if (sc < 1.2 || shootV >= driveV) startShot(g, h, shot.kind, shot.variant)
    else D.driving = g.t + 2.5
    return
  }
  if (type === 'motion' && g.t >= (D.nextRev ?? 0) && since >= 0.6) { // reversal pass to the other side
    const ok = passes.filter(o => o.risk < 0.25 && !o.alley && !o.blocked)
    const rev = best(ok, o => Math.abs(toUV(side, o.m.pos).v - toUV(side, h.pos).v))
    D.nextRev = g.t + g.rng.range(2, 3)
    if (rev) return doPass(g, h, rev)
  }
  let probe = 1.45 * sc / 24 // patience: holding for a better look early in the clock
  if (type === 'iso' && D.iso === h.id && g.t - (D.caughtAt ?? g.t) < 4) probe += 0.2
  if (type === 'pnr' && (D.stage ?? 0) < 3) probe += 0.3
  const vals = [probe, shootV, driveV, ...passes.map(o => {
    if (type === 'post' && o.m.id === D.poster && !D.entered) return o.risk < 0.15 && !o.blocked ? o.v + 0.3 : -Infinity
    if (o.blocked) return -Infinity // no clear lane: not an option
    return type === 'iso' && o.m.id === D.iso && D.iso !== h.id ? o.v + 0.4 : o.v
  })]
  const mx = Math.max(...vals), temp = 0.12 + (1 - r.offIQ / 100) * 0.15
  const i = g.rng.weighted(vals.map(v => ({ w: Math.exp((v - mx) / temp) })))
  if (i === 0) D.nextDecide = g.t + g.rng.range(0.4, 0.9)
  else if (i === 1) startShot(g, h, shot.kind, shot.variant)
  else if (i === 2) D.driving = g.t + 2.5
  else doPass(g, h, passes[i - 3])
}

function postThink(g: Game, h: PlayerState, side: Side): void {
  const D = pd(g), rim = attackHoop(g, h.team), d = dist(h.pos, rim), el = g.t - (D.caughtAt ?? g.t)
  D.entered = true
  if (urgentClock(g) < 4) return decide(g, h, side)
  if (opponents(g, h).filter(o => dist(o.pos, h.pos) < 6).length >= 2) { // kick-out
    const o = best(passOptions(g, h, side).filter(x => x.risk < 0.3 && !x.blocked), x => x.v)
    if (o) return doPass(g, h, o)
  }
  if (el < 2.5 && d > 3.5) { // back down
    setTarget(h, add(h.pos, scale(norm(sub(rim, h.pos)), 2)), 0.3)
    h.faceTo = add(h.pos, sub(h.pos, rim))
    return
  }
  if (!D.postPlan) { // equal-weight pick among the eligible finishes
    const opts: NonNullable<PD['postPlan']>[] = ['fade']
    if (h.info.r.close >= 60) opts.push('hook')
    if (h.info.r.strength - onBall(g, h).info.r.strength >= 10) opts.push('drop')
    D.postPlan = g.rng.pick(opts)
  }
  if (D.postPlan === 'drop' || d < 4) { D.driving ||= g.t + 2; driveStep(g, h, side) } else startShot(g, h, 'shoot', D.postPlan === 'hook' ? 'hook' : 'fadeaway')
}

function fastThink(g: Game, h: PlayerState, side: Side): void {
  const rim = attackHoop(g, h.team), d = dist(h.pos, rim)
  if (d <= 12 && !laneOpen(g, h)) { // a defender between: pass to the open runner or pull up
    const o = best(passOptions(g, h, side).filter(x => x.risk < 0.2 && !x.blocked && x.m.role === 'runner' && closest(g, x.m).d > OPEN - 1), x => x.v)
    if (o) return doPass(g, h, o)
    const s = chooseShot(g, h, side)
    return startShot(g, h, s.kind, s.variant)
  }
  if (d <= 3.5) { const s = chooseShot(g, h, side); return startShot(g, h, s.kind, s.variant) }
  setTarget(h, steerAround(g, h, spot(side, 'rim')), 1)
}

function handlerThink(g: Game, h: PlayerState, side: Side): void {
  const D = pd(g), type = g.play!.type, sc = urgentClock(g), rim = attackHoop(g, h.team), d = dist(h.pos, rim), top = spot(side, 'top')
  if (D.hid !== h.id) { D.hid = h.id; D.caughtAt = g.t; D.nextDecide = g.t + (closest(g, h).d > OPEN ? 0 : 0.3); D.driving = 0 } // open at the catch: the shoot-or-not read is made on the catch, before the closeout lands
  if (type === 'fastbreak' && sc >= 4) return fastThink(g, h, side)
  if (!D.arrived && (dist(h.pos, top) < 3 || sc < 8)) D.arrived = true
  if (!D.arrived) return setTarget(h, top, 0.75)
  if (type === 'post' && h.id === D.poster) return postThink(g, h, side)

  const od = onBall(g, h), scr = find(g, D.screener)
  if (od.beatenUntil > g.t && d > 6) D.driving = Math.max(D.driving ?? 0, g.t + 2.5)
  if (type === 'pnr' && D.stage === 2 && scr && scr !== h) { // drive past the screen
    const away = norm(sub(scr.pos, onBall(g, h).pos)), toRim = norm(sub(rim, scr.pos))
    return setTarget(h, steerAround(g, h, add(add(scr.pos, scale(away, 4)), scale(toRim, 6))), 1)
  }
  if (g.t < (D.driving ?? 0)) return driveStep(g, h, side)
  setTarget(h, h.pos, 0)
  if (type === 'iso' && D.iso === h.id && g.t - (D.caughtAt ?? g.t) > 6) { D.driving = g.t + 3; return }
  if (sc < 4 || g.t >= (D.nextDecide ?? 0)) decide(g, h, side)
  else maybeMove(g, h)
}

// ───────────────────────── plays ─────────────────────────

function startPlay(g: Game, h: PlayerState, type: PlayType): void {
  const others = teammates(g, h), data: PD = {}
  if (type === 'pnr') data.screener = (best(others.filter(isBig), p => p.info.r.strength) ?? best(others, p => p.info.r.strength))!.id
  if (type === 'iso') data.iso = best([h, ...others], p => p.info.r.three + p.info.r.mid + p.info.r.finishing + p.info.r.handle)!.id
  if (type === 'post') data.poster = best(others.filter(isBig), p => p.info.r.close + p.info.r.strength)?.id ?? best(others, p => p.info.r.close + p.info.r.strength)!.id
  if (type === 'motion') data.nextRev = g.t + g.rng.range(2, 3)
  g.play = { type, startedAt: g.t, step: 0, data: data as Record<string, unknown> }
}

/** End a finished fastbreak; pick a play when the ball is in the frontcourt (or the clock is short) or a break is on. */
function managePlay(g: Game, h: PlayerState, side: Side): void {
  const rim = attackHoop(g, h.team)
  if (g.play?.type === 'fastbreak') {
    const back = opponents(g, h).filter(o => dist(o.pos, rim) <= 20).length
    if (g.t - g.play.startedAt <= 6 && back < 4) return
    g.play = null
    g.transitionUntil = 0
  }
  if (g.play) return
  const frontcourt = toUV(side, h.pos).u < 47
  if (g.forcedPlay) return frontcourt ? startPlay(g, h, g.forcedPlay) : undefined
  if (g.t < g.transitionUntil && opponents(g, h).filter(o => dist(o.pos, rim) > dist(h.pos, rim)).length >= 2) return startPlay(g, h, 'fastbreak')
  if (!frontcourt && urgentClock(g) >= 6) return
  const hasPost = g.players.some(p => p.team === h.team && isBig(p) && (p.info.r.close + p.info.r.strength) / 2 >= 65)
  const opts: [PlayType, number][] = [['pnr', 0.4], ['iso', 0.15], ['post', hasPost ? 0.15 : 0], ['motion', 0.3]]
  startPlay(g, h, opts[g.rng.weighted(opts.map(([, w]) => ({ w })))][0])
}

// ───────────────────────── rebounding / inbound ─────────────────────────

/** Offensive rebounding: two best rebounders among SF/PF/C crash, one guard goes top as safety, the rest hold spots. */
function crash(g: Game, team: number, side: Side): void {
  const at = looseSpot(g), plan: Plan = new Map()
  const mates = g.players.filter(p => p.team === team && p.action.kind === 'none')
  const crashers = mates.filter(p => p.info.pos === 'SF' || isBig(p)).sort((a, b) => b.info.r.rebound - a.info.r.rebound).slice(0, 4)
  const rest = mates.filter(p => !crashers.includes(p)), safety = best(rest, p => p.info.r.handle)
  for (const p of crashers) put(plan, p, { x: at.x, y: at.y }, 1, 'rebounder')
  if (safety) put(plan, safety, spot(side, 'top'), 1, 'safety')
  fill(g, side, plan, rest.filter(p => p !== safety), ['wingL', 'wingR', 'cornerL', 'cornerR'])
  apply(g, plan)
}

const inCourt = (p: Vec2): Vec2 => ({ x: Math.max(-44, Math.min(44, p.x)), y: Math.max(-23, Math.min(23, p.y)) })

/** Receivers get open near the spot; the inbounder throws to the most open one. */
function inbound(g: Game, side: Side): void {
  const ib = g.inbound, p0 = find(g, ib?.inbounder)
  if (!ib || !p0) return
  const dir = norm(sub({ x: 0, y: 0 }, ib.spot)), perp = perpLeft(dir), plan: Plan = new Map()
  const outs = [add(add(ib.spot, scale(dir, 9)), scale(perp, 6)), add(add(ib.spot, scale(dir, 14)), scale(perp, -6))].map(inCourt)
  const mates = teammates(g, p0).sort((a, b) => dist(a.pos, ib.spot) - dist(b.pos, ib.spot))
  const rim = attackHoop(g, p0.team)
  mates.slice(0, 2).forEach((m, i) => put(plan, m, outs[i], 1, 'wing', false, { x: rim.x, y: rim.y }))
  fill(g, side, plan, mates.slice(2), ALL5)
  apply(g, plan)
  if (g.t < ib.readyAt || p0.action.kind !== 'none' || g.ball.mode !== 'held') return
  const o = best(passOptions(g, p0, side).filter(x => mates.slice(0, 2).includes(x.m)), x => closest(g, x.m).d - 20 * x.risk - (x.blocked ? 30 : 0))
  if (o) doPass(g, p0, o)
}

// ───────────────────────── entry point ─────────────────────────

export function offenseThink(g: Game): void {
  const team = g.possession, side = attackSide(team, g.quarter), b = g.ball
  if (b.mode === 'dead') return
  if (b.mode === 'flight' && b.kind !== 'pass') return crash(g, team, side)
  if (g.phase === 'inbound') return inbound(g, side)
  const h = holder(g)
  const handler = h?.team === team ? h : b.mode === 'flight' ? g.players.find(p => p.id === b.to) ?? null : null
  if (!handler) return
  const live = g.phase === 'live', holding = h === handler
  if (live && holding) managePlay(g, handler, side)
  if (live && holding && g.play) advancePlay(g, handler, side)
  apply(g, buildPlan(g, handler, side))
  handler.role = 'handler'
  if (!live || !holding || handler.action.kind !== 'none' || redecideWait(g)) return
  if (!g.play) { // backcourt: bring it up to the top
    setTarget(handler, spot(side, 'top'), urgentClock(g) >= 6 ? 0.75 : 1) // forcedPlay can leave no play in the backcourt
    return
  }
  handlerThink(g, handler, side)
}
