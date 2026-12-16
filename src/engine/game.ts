import type {
  Action, ActionKind, Game, GameConfig, GameEvent, Hand, KeyName, MoveVariant, PassVariant, Phase, PlayerState, TeamIdx,
} from './types'
import type { Vec2, Vec3 } from './vec'
import type { Side } from './court'
import type { BallState as FlightScratch } from './physics'
import { Rng } from './rng'
import { clamp, dist, fromAngle, lerp, norm } from './vec'
import { BALL_R, RIM_H, attackSide, inBounds, fromUV, hoop, isOut, isThree, spot, toUV } from './court'
import { TIMING, heightFt, maxJump, reachFt } from './timing'
import type { BodyHit } from './physics'
import { G, hitBody, simulateFlight, solveShot, stepBall } from './physics'
import { bodyRadius, movePlayer, resolveContacts } from './movement'
import * as odds from './odds'
import { defenseThink } from './ai/defense'
import { laneBlocked, offenseThink } from './ai/offense'

export const DT = 1 / 60
const TORSO = 0.6 // ball-contact torso = bodyRadius x this (bodyRadius is the contact-spacing radius, arms included)
const CATCH_R = 2.5 // inside this reach of the receiver the catch wins over a body hit
const LEGS = 1.1 // a bounce pass below this height goes between the legs
const OFFENSE_TICK = 0, DEFENSE_TICK = 3 // tick % 6

// ───────────────────────── scratch state (not part of the Game contract) ─────────────────────────

interface PassState { from: string; to: string; variant: PassVariant; alleyOop: boolean; launched: boolean; launchT: number; holdIfBlocked: boolean; bounced: boolean; rolled: Set<string>; inside: string | null }
interface Scratch {
  flight: FlightScratch      // {scored,out} for the ball currently in flight
  jumpWinner: TeamIdx
  clockInbound: boolean      // clock runs during this inbound (after a made basket)
  inboundShot: number        // shot clock the queued inbound starts with
  willScore: boolean         // the in-flight shot was solved as a make
  looseFromShot: boolean     // a grab of the current loose ball is a rebound
  shotLaunched: boolean
  ftOpen: boolean            // a free-throw attempt is in flight / unresolved
  foulShots: number          // FTs owed for a shooting foul on the shot in flight (0 = none)
  shotDesc: string           // PBP noun phrase for the current shot, e.g. "26-ft three-pointer"
  deadVel: Vec3 | null       // velocity of a dead ball falling to the floor
  pass: PassState | null
  lastToucher: string
  screened: Set<string>      // `${screenerId}:${actionStart}` already applied
  bodyHit: Map<string, number> // last ball-body hit time per player (0.25 s cooldown)
  moveRolled: WeakSet<Action> // dribble moves whose outcome was rolled
  burst: { id: string; until: number } | null // handler urgency 1.1 after a won move
  deflect: { id: string; t: number } | null // defender who last deflected a pass (steal credit if his team recovers within 1 s)
  held: { id: string; until: number } | null // pass held at release: no new dribble (double dribble) until he throws or shoots; no re-decide before `until`
}
const scratch = new WeakMap<Game, Scratch>()
const sx = (g: Game): Scratch => scratch.get(g)!

// ───────────────────────── helpers ─────────────────────────

const noAction = (hand: Hand): Action => ({ kind: 'none', variant: '', hand, start: 0, end: 0, keys: {}, jumpHeight: 0 })
const pl = (g: Game, id: string): PlayerState => g.players.find(p => p.id === id)!
const dist3 = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const flip = (h: Hand): Hand => (h === 'R' ? 'L' : 'R')

export function holder(g: Game): PlayerState | null {
  return g.ball.mode === 'held' || g.ball.mode === 'dribble' ? pl(g, g.ball.holder) : null
}
export const offense = (g: Game): TeamIdx => g.possession
export const teammates = (g: Game, p: PlayerState): PlayerState[] => g.players.filter(q => q.team === p.team && q !== p)
export const opponents = (g: Game, p: PlayerState): PlayerState[] => g.players.filter(q => q.team !== p.team)
export const attackHoop = (g: Game, team: TeamIdx): Vec3 => hoop(attackSide(team, g.quarter))

function emit(g: Game, type: GameEvent['type'], text: string, p?: PlayerState, side?: Side): void {
  g.events.push({ t: g.t, q: g.quarter, clock: g.clock, type, team: p?.team, player: p?.id, side, text })
}

/** Point just outside the nearest boundary line. */
function nearestEdge(p: Vec2): Vec2 {
  const cx = clamp(p.x, -47, 47), cy = clamp(p.y, -25, 25)
  return 47 - Math.abs(cx) < 25 - Math.abs(cy)
    ? { x: Math.sign(cx || 1) * 48.5, y: cy }
    : { x: cx, y: Math.sign(cy || 1) * 26.5 }
}

function setPossession(g: Game, team: TeamIdx): void {
  if (g.possession !== team) { g.possession = team; g.play = null }
}

function setHeld(g: Game, p: PlayerState): void {
  g.ball = { mode: 'held', holder: p.id, hand: p.action.hand, since: g.t }
  g.lastTouch = p.team
  sx(g).lastToucher = p.id
}

/** Ball is dead: it keeps `vel` (if it was flying) and drops to the floor. */
function killBall(g: Game, x: Scratch): void {
  x.deadVel = g.ball.mode === 'flight' ? { ...g.ball.vel } : { x: 0, y: 0, z: 0 }
  g.ball = { mode: 'dead' }
}

/** Queue an inbound for `team` at `at`; `secs` of dead time first (0 = start it now). */
function queueInbound(g: Game, x: Scratch, team: TeamIdx, at: Vec2, secs: number, clockRuns = false, shotClock = 24): void {
  g.inbound = { team, spot: at, inbounder: '', readyAt: 0 }
  x.clockInbound = clockRuns
  x.inboundShot = shotClock
  if (secs > 0) {
    // the inbounder walks to the spot during the dead time; beginInbound only snaps the remainder
    const p = nearestTo(g.players.filter(q => q.team === team), at)
    g.inbound.inbounder = p.id
    setTarget(p, at, 1, true)
    p.faceTo = null
    enterDead(g, secs, 'inbound')
  } else beginInbound(g)
}

const nearestTo = (ps: PlayerState[], at: Vec2): PlayerState => ps.reduce((a, b) => (dist(b.pos, at) < dist(a.pos, at) ? b : a))

/** Personal / shooting foul bookkeeping shared by foul() and shots fouled at release. */
function chargeFoul(g: Game, fouler: PlayerState, shooting: boolean): void {
  g.box[fouler.id].pf++
  g.teamFouls[fouler.team]++
  emit(g, 'foul', `${fouler.info.name} ${shooting ? 'shooting' : 'personal'} foul`, fouler)
}

const ORD = ['1st', '2nd', '3rd', '4th']

// ───────────────────────── creation ─────────────────────────

export function createGame(cfg: GameConfig): Game {
  const rng = new Rng(cfg.seed)
  const players: PlayerState[] = []
  const box: Game['box'] = {}
  cfg.teams.forEach((team, ti) => team.players.forEach((info, slot) => {
    const sgn = ti === 0 ? -1 : 1
    const pos = slot === 4 ? { x: sgn * 1.5, y: 0 } : { x: sgn * (8 + (slot % 2) * 3), y: -10.5 + 7 * slot }
    players.push({
      id: info.id, team: ti as TeamIdx, slot, info, pos, vel: { x: 0, y: 0 }, facing: ti === 0 ? 0 : Math.PI, z: 0,
      target: { ...pos }, urgency: 0, faceTo: null, action: noAction(rng.chance(0.2) ? 'L' : 'R'), guarding: null, role: '', beatenUntil: 0,
    })
    box[info.id] = { min: 0, pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0 }
  }))
  const g: Game = {
    cfg, rng, tick: 0, t: 0, quarter: 1, clock: cfg.quarterMinutes * 60, shotClock: 24,
    phase: 'jumpball', phaseUntil: 1.2, afterDead: null, possession: 0, score: [0, 0], teamFouls: [0, 0],
    players, ball: { mode: 'dead' }, ballPos: { x: 0, y: 0, z: 6 }, box, play: null, forcedPlay: null,
    lastPass: null, pendingShot: null, ft: null, inbound: null, reboundSpot: null, transitionUntil: 0, lastTouch: 0, events: [],
  }
  scratch.set(g, {
    flight: { scored: false }, jumpWinner: 0, clockInbound: false, inboundShot: 24, willScore: false, looseFromShot: false,
    shotLaunched: false, ftOpen: false, foulShots: 0, shotDesc: '', deadVel: null, pass: null, held: null, deflect: null, lastToucher: players[0].id,
    screened: new Set(), bodyHit: new Map(), moveRolled: new WeakSet(), burst: null,
  })
  return g
}

// ───────────────────────── step ─────────────────────────

export function step(g: Game): GameEvent[] {
  g.events = []
  if (g.phase === 'final') return g.events
  g.tick++
  g.t += DT
  const x = sx(g)

  const clockRan = runClocks(g, x)
  if ((g.phase as Phase) === 'final') return g.events
  runPhase(g, x)

  if (g.phase === 'live' || g.phase === 'inbound') {
    if (g.tick % 6 === OFFENSE_TICK) offenseThink(g)
    if (g.tick % 6 === DEFENSE_TICK) defenseThink(g)
    applyScreens(g, x)
    if (x.burst && g.t < x.burst.until) pl(g, x.burst.id).urgency = 1.1
  }
  const inSet = new Set(g.players.filter(p => inBounds(p.pos)).map(p => p.id))
  for (const p of g.players) movePlayer(p, g, DT)
  resolveContacts(g, DT, inSet)
  updateActions(g)
  updateBall(g, x)
  if (clockRan) for (const p of g.players) g.box[p.id].min += DT / 60
  return g.events
}

// ───────────────────────── clocks ─────────────────────────

/** Returns whether the game clock ran this tick. */
function runClocks(g: Game, x: Scratch): boolean {
  const running = g.phase === 'live' || ((g.phase === 'inbound' || (g.phase === 'dead' && g.afterDead === 'inbound')) && x.clockInbound) // after a make the clock keeps running while the ball is retrieved
  if (running) g.clock = Math.max(0, g.clock - DT)
  if (g.phase === 'live') {
    g.shotClock = Math.max(0, g.shotClock - DT)
    const h = holder(g)
    if (g.shotClock <= 0 && h && !g.pendingShot) turnover(g, h, 'shotclock')
  }
  // a shot in progress finishes before the quarter ends; so do free throws
  const b = g.ball
  const shotLive = b.mode === 'flight' && (b.kind === 'shot' || (b.kind === 'loose' && x.willScore && !x.flight.scored))
  if (g.clock <= 0 && !g.ft && !g.pendingShot && !shotLive && g.phase !== 'jumpball') endQuarter(g, x)
  return running
}

function endQuarter(g: Game, x: Scratch): void {
  emit(g, 'quarterEnd', `End of ${g.quarter <= 4 ? `${ORD[g.quarter - 1]} Quarter` : g.quarter === 5 ? 'overtime' : `overtime ${g.quarter - 4}`}`)
  if (g.quarter >= 4 && g.score[0] !== g.score[1]) {
    g.phase = 'final'
    g.ball = { mode: 'dead' }
    emit(g, 'final', `Final: ${g.score[0]}-${g.score[1]}`)
    return
  }
  g.quarter++
  g.clock = g.quarter > 4 ? 300 : g.cfg.quarterMinutes * 60
  g.teamFouls = [0, 0]
  g.shotClock = 24
  g.pendingShot = null
  x.pass = null
  // Q2/Q3: jump-ball loser, Q4 and OT: winner
  const team = (g.quarter === 2 || g.quarter === 3 ? 1 - x.jumpWinner : x.jumpWinner) as TeamIdx
  const own = -attackSide(team, g.quarter) as Side, theirs = -own as Side
  for (const p of g.players) {
    p.pos = p.team === team ? fromUV(own, 10 + 4 * p.slot, -8 + 4 * p.slot) : fromUV(theirs, 20 + 3 * p.slot, -8 + 4 * p.slot)
    p.vel = { x: 0, y: 0 }
    p.target = { ...p.pos }
  }
  queueInbound(g, x, team, fromUV(own, -1.5, 3), 0)
}

// ───────────────────────── phases ─────────────────────────

function enterDead(g: Game, secs: number, after: Game['afterDead']): void {
  g.phase = 'dead'
  g.phaseUntil = g.t + secs
  g.afterDead = after
}

function resetPlayers(g: Game): void {
  for (const p of g.players) { p.action = noAction(p.action.hand); p.faceTo = null; p.beatenUntil = 0 }
  g.pendingShot = null
  const x = sx(g)
  x.pass = null
  x.shotLaunched = false
  x.ftOpen = false
  x.willScore = false
}

function runPhase(g: Game, x: Scratch): void {
  switch (g.phase) {
    case 'jumpball':
      if (g.t >= g.phaseUntil) tipOff(g, x)
      break
    case 'dead':
      if (g.t < g.phaseUntil) break
      if (g.afterDead === 'freethrow' && g.ft) beginFreeThrow(g)
      else beginInbound(g)
      break
    case 'inbound': {
      const ib = g.inbound!, p = pl(g, ib.inbounder)
      if (g.t >= ib.readyAt + 0.25 && !x.pass && p.action.kind === 'none' && g.ball.mode === 'held') {
        const mates = teammates(g, p)
        startPass(g, p, mates.reduce((a, b) => (dist(b.pos, p.pos) < dist(a.pos, p.pos) ? b : a)), 'chest')
      }
      break
    }
    case 'freethrow':
      if (g.ft && !x.ftOpen && g.t >= g.phaseUntil) {
        const sh = pl(g, g.ft.shooter)
        setHeld(g, sh)
        startShot(g, sh, 'shoot', 'ft')
      }
      break
    default:
  }
}

function tipOff(g: Game, x: Scratch): void {
  const cs = [g.players[4], g.players[9]]
  const w = g.rng.weighted(cs.map(c => ({ w: c.info.r.vertical + c.info.heightIn }))) as TeamIdx
  x.jumpWinner = w
  g.possession = w
  setHeld(g, g.players[w * 5])
  g.phase = 'live'
  emit(g, 'jumpball', `${cs[w].info.name} wins the tip`, cs[w])
}

function beginInbound(g: Game): void {
  const ib = g.inbound!
  const p = ib.inbounder ? pl(g, ib.inbounder) : nearestTo(g.players.filter(q => q.team === ib.team), ib.spot)
  resetPlayers(g)
  g.play = null
  p.pos = { ...ib.spot }
  p.vel = { x: 0, y: 0 }
  p.target = { ...ib.spot }
  p.urgency = 0
  ib.inbounder = p.id
  ib.readyAt = g.t + 0.8
  g.phase = 'inbound'
  g.afterDead = null
  g.reboundSpot = null
  g.shotClock = sx(g).inboundShot
  setPossession(g, ib.team)
  setHeld(g, p)
}

function beginFreeThrow(g: Game): void {
  const ft = g.ft!, sh = pl(g, ft.shooter)
  resetPlayers(g)
  g.phase = 'freethrow'
  g.afterDead = null
  g.phaseUntil = g.t + 2.2
  g.shotClock = 24
  setPossession(g, sh.team)
  setHeld(g, sh)
  const lane: [number, number][] = [[7, 8.6], [7, -8.6], [10, 8.6], [10, -8.6], [13, 8.6], [13, -8.6]]
  const spots = [...lane, [30, 10], [30, -10], [34, 0]].map(([u, v]) => fromUV(ft.side, u, v))
  // defense takes the lane spots nearest the hoop first
  const rest = g.players.filter(p => p !== sh).sort((a, b) => Number(a.team === sh.team) - Number(b.team === sh.team))
  setTarget(sh, spot(ft.side, 'ftLine'), 1)
  rest.forEach((p, i) => setTarget(p, spots[i], 1))
  const rim = hoop(ft.side)
  for (const p of g.players) p.faceTo = { x: rim.x, y: rim.y }
}

function ftResolve(g: Game, x: Scratch, made: boolean): void {
  const ft = g.ft!, sh = pl(g, ft.shooter), b = g.box[sh.id]
  x.ftOpen = false
  g.pendingShot = null
  ft.done++
  b.fta++
  if (made) { b.ftm++; b.pts++; g.score[sh.team]++ }
  emit(g, 'ft', `${sh.info.name} ${made ? 'makes' : 'misses'} free throw ${ft.done} of ${ft.total}`, sh)
  if (ft.done < ft.total) { g.phaseUntil = g.t + 1.0; return }
  g.ft = null
  if (made) {
    queueInbound(g, x, (1 - sh.team) as TeamIdx, fromUV(ft.side, -1.5, 3), 1.0)
  } else {
    // last attempt missed: live rebound
    g.phase = 'live'
    for (const p of g.players) p.faceTo = null
    if (g.ball.mode === 'flight') g.ball.kind = 'loose'
    x.looseFromShot = true
  }
}

// ───────────────────────── actions API ─────────────────────────

/** Targets stay inside the lines unless `free` (the inbounder walks to the edge). */
export function setTarget(p: PlayerState, pos: Vec2, urgency: number, free = false): void {
  p.target = free ? { x: pos.x, y: pos.y } : { x: clamp(pos.x, -46, 46), y: clamp(pos.y, -24, 24) }
  p.urgency = urgency
}

const KEY_NAMES: KeyName[] = ['gather', 'jump', 'release', 'contact', 'land', 'handSwap', 'arrive']

/** Action from TIMING[key], with absolute key times. */
function begin(g: Game, p: PlayerState, kind: ActionKind, variant: string, key: string): Action {
  const tm = TIMING[key]
  const keys: Action['keys'] = {}
  for (const k of KEY_NAMES) if (tm[k] !== undefined) keys[k] = g.t + tm[k]!
  p.action = { kind, variant, hand: p.action.hand, start: g.t, end: g.t + tm.dur, keys, jumpHeight: (tm.jumpFrac ?? 0) * maxJump(p.info.r) }
  return p.action
}

/** A dribbling holder settles into a held ball when a shot or pass begins. */
function gatherBall(g: Game, p: PlayerState): void {
  if (g.ball.mode === 'dribble' && g.ball.holder === p.id) g.ball = { mode: 'held', holder: p.id, hand: g.ball.hand, since: g.t }
}

export function startDribbleMove(g: Game, p: PlayerState, variant: MoveVariant): void {
  const a = begin(g, p, 'dribbleMove', variant, variant === 'stepback' ? 'stepbackMove' : variant)
  if (a.keys.handSwap !== undefined && g.ball.mode !== 'flight' && g.ball.mode !== 'dead' && g.ball.holder === p.id) a.hand = flip(g.ball.hand)
}

export function startScreen(g: Game, p: PlayerState, holdS: number): void {
  p.action = { kind: 'screen', variant: '', hand: p.action.hand, start: g.t, end: g.t + holdS, keys: {}, jumpHeight: 0 }
  setTarget(p, p.pos, 0)
}
export function startBoxOut(g: Game, p: PlayerState, holdS: number): void {
  p.action = { kind: 'boxOut', variant: '', hand: p.action.hand, start: g.t, end: g.t + holdS, keys: {}, jumpHeight: 0 }
  setTarget(p, p.pos, 0)
}
export const startContest = (g: Game, p: PlayerState): void => void begin(g, p, 'contest', '', 'contest')
export const startCloseout = (g: Game, p: PlayerState): void => void begin(g, p, 'closeout', '', 'closeout')
export const startRebound = (g: Game, p: PlayerState): void => void begin(g, p, 'rebound', '', 'rebound')

const SHOT_ANGLE: Record<string, number> = { set: 50, pullup: 50, stepback: 50, fadeaway: 54, floater: 62, hook: 58, ft: 52 }
const SHOT_NAME: Record<string, string> = {
  set: 'jump shot', pullup: 'pullup jumper', stepback: 'stepback jumper', fadeaway: 'fadeaway jumper', floater: 'floater', hook: 'hook shot',
}

/**
 * Start a shot: action from TIMING, rolls (make / block / shooting foul) now, launch at keys.release (keys.contact for
 * dunks). Free throws store a pendingShot too (points = 2 is unused; their flight carries points = 1).
 */
export function startShot(g: Game, p: PlayerState, kind: 'shoot' | 'layup' | 'dunk', variant: string): void {
  const x = sx(g), side = attackSide(p.team, g.quarter), isFt = variant === 'ft', rim = hoop(side)
  begin(g, p, kind, variant, variant)
  gatherBall(g, p)
  const three = isThree(p.pos, side), shotDist = dist(p.pos, rim)
  const def = opponents(g, p).reduce((a, b) => (dist(b.pos, p.pos) < dist(a.pos, p.pos) ? b : a))
  const contestDist = isFt ? 99 : dist(def.pos, p.pos)
  // shooting hand: away from the closest defender, R by default
  const lr = (rim.x - p.pos.x) * (def.pos.y - p.pos.y) - (rim.y - p.pos.y) * (def.pos.x - p.pos.x)
  p.action.hand = !isFt && lr < 0 ? 'L' : 'R'
  if (g.ball.mode === 'held' && g.ball.holder === p.id) g.ball.hand = p.action.hand

  const make = g.rng.chance(isFt ? odds.ftMake(p.info.r.ft) : odds.shotMake(g, p, kind, variant, contestDist, def))
  const pBlock = isFt ? 0 : odds.blockChance(p, def, kind, variant, contestDist)
  const blocked = pBlock > 0 && g.rng.chance(pBlock)
  const fouled = !isFt && !blocked && g.rng.chance(odds.shootingFoulChance(kind, variant, contestDist))
  g.pendingShot = {
    shooter: p.id, kind, variant, make, points: isFt ? 2 : three ? 3 : 2,
    blockedBy: blocked ? def.id : null, fouledBy: fouled ? def.id : null, contestDist,
  }
  x.shotDesc = kind === 'dunk' ? 'dunk' : kind === 'layup' ? 'layup'
    : three ? `${Math.round(shotDist)}-ft three-pointer` : `${Math.round(shotDist)}-ft ${SHOT_NAME[variant] ?? 'jumper'}`
  x.shotLaunched = false
  x.foulShots = 0
  if (isFt) x.ftOpen = true
  if (kind === 'shoot') setTarget(p, p.pos, 0)
  p.faceTo = { x: rim.x, y: rim.y }
}

const PASS_SPEED: Record<PassVariant, number> = { chest: 38, overhead: 34, bounce: 30, lob: 24 }

export function startPass(g: Game, from: PlayerState, to: PlayerState, variant: PassVariant, opts?: { alleyOop?: boolean; holdIfBlocked?: boolean }): void {
  begin(g, from, 'pass', variant, variant)
  gatherBall(g, from)
  sx(g).pass = { from: from.id, to: to.id, variant, alleyOop: opts?.alleyOop ?? false, launched: false, launchT: 0, holdIfBlocked: opts?.holdIfBlocked ?? false, bounced: false, rolled: new Set(), inside: null }
  from.faceTo = { x: to.pos.x, y: to.pos.y }
}

/** Foul by `fouler` on `victim`. Non-shooting: bonus (5+ team fouls) = 2 FTs, else inbound; shooting: FTs = the shot's value. */
export function foul(g: Game, fouler: PlayerState, victim: PlayerState, shooting: boolean): void {
  const x = sx(g)
  chargeFoul(g, fouler, shooting)
  const shots = shooting ? (g.pendingShot?.points ?? 2) : g.teamFouls[fouler.team] >= 5 ? 2 : 0
  const keepsBall = victim.team === g.possession
  g.pendingShot = null
  x.pass = null
  killBall(g, x)
  setPossession(g, victim.team)
  if (shots > 0) {
    g.ft = { shooter: victim.id, total: shots, done: 0, side: attackSide(victim.team, g.quarter) }
    enterDead(g, 1.0, 'freethrow')
  } else queueInbound(g, x, victim.team, nearestEdge(victim.pos), 1.0, false, keepsBall ? Math.max(14, g.shotClock) : 24)
}

const TOV_TEXT: Record<string, string> = {
  badpass: 'bad pass turnover', oob: 'out of bounds turnover', travel: 'traveling turnover', offensive: 'offensive foul turnover',
}

/** Turnover by `p`; with a stealer the ball goes live to them, otherwise the other team inbounds. */
/** `credit` is who is charged the steal when it is not the player who ends up with the ball (a deflector's team recovers). */
export function turnover(g: Game, p: PlayerState, kind: string, stealer?: PlayerState, credit = stealer): void {
  const x = sx(g), other = (1 - p.team) as TeamIdx, viaPass = !!x.pass
  g.box[p.id].tov++
  g.pendingShot = null
  x.pass = null
  if (stealer) {
    g.box[credit!.id].stl++
    emit(g, 'steal', `${p.info.name} ${viaPass || kind === 'badpass' ? 'bad pass ' : ''}turnover (${credit!.info.name} steals)`, credit)
    setPossession(g, other)
    setHeld(g, stealer)
    g.shotClock = 24
    g.transitionUntil = g.t + 4
    g.reboundSpot = null
    if (g.phase === 'inbound') { g.phase = 'live'; g.inbound = null }
    return
  }
  if (kind === 'shotclock') emit(g, 'violation', `Shot clock violation on ${p.info.name}`, p)
  else emit(g, 'turnover', `${p.info.name} ${TOV_TEXT[kind] ?? 'turnover'}`, p)
  const at = nearestEdge(kind === 'oob' ? g.ballPos : p.pos)
  killBall(g, x)
  queueInbound(g, x, other, at, 1.0)
}

/** Where the ball in flight will next touch the floor (shots: the solved rebound spot); the ball itself when not in flight. */
export function looseSpot(g: Game): Vec2 {
  const b = g.ball, at = (v: Vec2): Vec2 => ({ x: v.x, y: v.y })
  if (b.mode !== 'flight') return at(g.ballPos)
  if (b.kind === 'shot' && g.reboundSpot) return at(g.reboundSpot)
  return at(simulateFlight(g.ballPos, b.vel, 1.5).firstFloor ?? g.ballPos)
}

/** The handler faked a pass (held at release) and may not decide again yet. */
export const redecideWait = (g: Game): boolean => g.t < (sx(g).held?.until ?? 0)

/** On-ball defender of `h`: the opponent guarding them, else the closest opponent. */
export function onBall(g: Game, h: PlayerState): PlayerState {
  const opp = opponents(g, h)
  return opp.find(o => o.guarding === h.id) ?? opp.reduce((a, b) => (dist(b.pos, h.pos) < dist(a.pos, h.pos) ? b : a))
}

/** Screen mechanic: the handler's defender meeting a teammate's active screen is screened once per screen. */
function applyScreens(g: Game, x: Scratch): void {
  const h = holder(g)
  if (!h) return
  const def = onBall(g, h)
  for (const s of teammates(g, h)) {
    const key = `${s.id}:${s.action.start}`
    if (s.action.kind !== 'screen' || dist(s.pos, def.pos) > bodyRadius(s.info) + bodyRadius(def.info) + 0.4 || x.screened.has(key)) continue
    x.screened.add(key)
    if (g.cfg.scheme[def.team] === 'switch') {
      const sd = opponents(g, h).find(o => o.guarding === s.id)
      if (sd) { sd.guarding = h.id; def.guarding = s.id }
    } else def.beatenUntil = g.t + 0.5 + (s.info.r.strength - def.info.r.strength) / 200
  }
}

/** Roll a dribble move's outcome once (at handSwap, or at the end for no-swap moves). */
function resolveMove(g: Game, x: Scratch, h: PlayerState): void {
  const d = onBall(g, h)
  if (g.rng.chance(odds.moveSuccess(h, d, h.action.variant))) {
    d.beatenUntil = g.t + 0.6
    if (d.action.kind === 'none' || d.action.kind === 'closeout') begin(g, d, 'stumble', '', 'stumble')
    x.burst = { id: h.id, until: g.t + 0.6 }
  } else if (g.rng.chance(odds.stripChance(d, h))) turnover(g, h, 'steal', d)
}

function updateActions(g: Game): void {
  const x = sx(g)
  for (const p of g.players) {
    const a = p.action
    if (a.kind === 'none') continue
    if (a.kind === 'dribbleMove') {
      if (a.variant === 'stepback' && 6 * (g.t - a.start) <= 3) { // 6 ft/s away from the hoop, 3 ft in total
        const away = norm({ x: p.pos.x - attackHoop(g, p.team).x, y: p.pos.y - attackHoop(g, p.team).y })
        p.pos = { x: clamp(p.pos.x + away.x * 6 * DT, -46.6, 46.6), y: clamp(p.pos.y + away.y * 6 * DT, -24.6, 24.6) }
      }
      const holding = (g.ball.mode === 'held' || g.ball.mode === 'dribble') && g.ball.holder === p.id
      if (holding && !x.moveRolled.has(a) && g.t >= (a.keys.handSwap ?? a.end)) { x.moveRolled.add(a); resolveMove(g, x, p) }
    }
    if (a.kind === 'dribbleMove' && a.keys.handSwap !== undefined && g.t >= a.keys.handSwap
      && (g.ball.mode === 'held' || g.ball.mode === 'dribble') && g.ball.holder === p.id) g.ball.hand = a.hand
    if (g.t >= a.end) p.action = noAction(g.ball.mode === 'held' || g.ball.mode === 'dribble' ? (g.ball.holder === p.id ? g.ball.hand : a.hand) : a.hand)
  }
}

// ───────────────────────── ball ─────────────────────────

function updateBall(g: Game, x: Scratch): void {
  if (g.ball.mode === 'flight') x.held = null
  if (x.pass && !x.pass.launched) {
    const from = pl(g, x.pass.from)
    if (from.action.kind !== 'pass') x.pass = null
    else if (g.t >= (from.action.keys.release ?? g.t)) {
      if (x.pass.holdIfBlocked && g.phase === 'live' && !x.pass.alleyOop && laneBlocked(g, from, pl(g, x.pass.to), x.pass.variant, 0)) { from.action = noAction(from.action.hand); x.pass = null; x.held = { id: from.id, until: g.t + 0.4 } } // a body stepped into the lane during the wind-up: hold the ball
      else launchPass(g, x, from)
    }
  }
  if (g.pendingShot && !x.shotLaunched) {
    const sh = pl(g, g.pendingShot.shooter), key = g.pendingShot.kind === 'dunk' ? 'contact' : 'release'
    if (g.t >= (sh.action.keys[key] ?? g.t)) launchShot(g, x, sh)
  }
  const b = g.ball
  if (b.mode === 'held' || b.mode === 'dribble') updateHeld(g)
  else if (b.mode === 'flight') updateFlight(g, x)
  else if (g.phase === 'jumpball') { // tip-off toss: 6 ft up to 12 ft and back down to the jumpers' hands
    const s = clamp(g.t / g.phaseUntil, 0, 1)
    g.ballPos.z = 6 + 24 * s * (1 - s)
  } else if (x.deadVel) stepBall(g.ballPos, x.deadVel, DT, { scored: true, out: true }) // dead ball drops and settles
}

function updateHeld(g: Game): void {
  let b = g.ball
  if (b.mode !== 'held' && b.mode !== 'dribble') return
  const h = pl(g, b.holder), hh = heightFt(h.info), speed = Math.hypot(h.vel.x, h.vel.y)
  const fwd = fromAngle(h.facing), side = b.hand === 'R' ? 1 : -1
  g.ballPos.x = h.pos.x + fwd.y * side + fwd.x * 0.6
  g.ballPos.y = h.pos.y - fwd.x * side + fwd.y * 0.6
  if (b.mode === 'held' && speed > 1.5 && h.action.kind === 'none' && sx(g).held?.id !== h.id) {
    b = g.ball = { mode: 'dribble', holder: h.id, hand: b.hand, phase: 0, period: 0.56 }
  }
  if (b.mode === 'dribble') {
    b.period = 0.56 - 0.12 * Math.min(1, speed / 20)
    b.phase = (b.phase + DT / b.period) % 1
    const tri = b.phase < 0.5 ? b.phase * 2 : (1 - b.phase) * 2
    g.ballPos.z = lerp(hh * 0.42, BALL_R, tri)
    return
  }
  // held: rises toward the release point while a shot winds up
  const a = h.action, rel = a.keys.release ?? a.keys.contact
  if ((a.kind === 'shoot' || a.kind === 'layup' || a.kind === 'dunk') && rel !== undefined) {
    const s = clamp((g.t - a.start) / (rel - a.start), 0, 1)
    g.ballPos.z = lerp(hh * 0.55, reachFt(h.info) * 0.9, s) + h.z
  } else if (a.kind === 'pass' && rel !== undefined) g.ballPos.z = lerp(hh * 0.55, passRelease(h.info, a.variant as PassVariant), clamp((g.t - a.start) / (rel - a.start), 0, 1))
  else g.ballPos.z = hh * 0.55
}

/** Release height of a pass: overhead passes leave from above the head (over the bodies in the lane), the rest from the chest/waist. */
export const passRelease = (info: PlayerState['info'], variant: PassVariant): number => (variant === 'overhead' ? reachFt(info) * 0.9 : heightFt(info) * 0.55)

/** Velocity that reaches `to` after exactly T seconds under gravity. */
const timedVel = (from: Vec3, to: Vec3, T: number): Vec3 => ({
  x: (to.x - from.x) / T, y: (to.y - from.y) / T, z: (to.z - from.z) / T + 0.5 * G * T,
})

/** Where/when a pass of `variant` reaches a receiver moving at constant velocity. */
export function leadTarget(from: Vec3, to: PlayerState, variant: PassVariant): { target: Vec3; T: number } {
  const z = heightFt(to.info) * 0.7
  let T = 0.5, target: Vec3 = { x: to.pos.x, y: to.pos.y, z }
  for (let i = 0; i < 4; i++) {
    target = { x: clamp(to.pos.x + to.vel.x * T, -47, 47), y: clamp(to.pos.y + to.vel.y * T, -25, 25), z } // receivers stop at the lines
    const d = Math.hypot(target.x - from.x, target.y - from.y, target.z - from.z)
    T = Math.max(0.15, d / PASS_SPEED[variant])
    if (variant === 'lob') {
      const apex = Math.max(from.z, z) + 4.5
      T = Math.max(T, Math.sqrt(2 * G * (apex - from.z)) / G + Math.sqrt(2 * (apex - z) / G))
    }
  }
  return { target, T }
}

/** Sampled flight of a pass launched now (same maths as launchPass/rebounce), for lane checks. */
export function passPath(from: Vec3, to: PlayerState, variant: PassVariant): (Vec3 & { t: number })[] {
  const { target, T } = leadTarget(from, to, variant), pts: (Vec3 & { t: number })[] = []
  const leg = (a: Vec3, b: Vec3, t0: number, T1: number): void => {
    const v = timedVel(a, b, T1), n = Math.max(12, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5)) // <= 0.5 ft apart: a head between samples is not missed
    for (let i = 1; i <= n; i++) { const t = T1 * i / n; pts.push({ x: a.x + v.x * t, y: a.y + v.y * t, z: a.z + v.z * t - 0.5 * G * t * t, t: t0 + t }) }
  }
  if (variant === 'bounce') {
    const f = { x: lerp(from.x, target.x, 0.6), y: lerp(from.y, target.y, 0.6), z: BALL_R }
    leg(from, f, 0, 0.6 * T); leg(f, target, 0.6 * T, 0.4 * T)
  } else leg(from, target, 0, T)
  return pts
}

function launchPass(g: Game, x: Scratch, from: PlayerState): void {
  const ps = x.pass!, to = pl(g, ps.to), pos = { ...g.ballPos }
  const { target, T } = leadTarget(pos, to, ps.variant)
  const arriveAt = g.t + T
  let vel: Vec3
  if (ps.variant === 'bounce') {
    const f = { x: lerp(pos.x, target.x, 0.6), y: lerp(pos.y, target.y, 0.6), z: BALL_R }
    vel = timedVel(pos, f, 0.6 * T)
  } else vel = timedVel(pos, target, T)
  ps.launched = true
  ps.launchT = g.t
  ps.inside = opponents(g, from).find(o => o.guarding === from.id && Math.hypot(pos.x - o.pos.x, pos.y - o.pos.y) < bodyBox(o).r + BALL_R)?.id ?? null // released inside his torso: he cannot deflect it on the way out
  x.flight = { scored: false }
  x.willScore = false
  x.deflect = null
  g.ball = { mode: 'flight', kind: 'pass', vel, from: from.id, to: to.id, touchedRim: false, points: 0, arriveAt, side: attackSide(from.team, g.quarter) }
  g.lastPass = { from: from.id, to: to.id, t: g.t }
  g.lastTouch = from.team
  x.lastToucher = from.id
  emit(g, 'pass', `${from.info.name} passes to ${to.info.name}`, from)
  setTarget(to, target, 1)
  if (to.action.kind === 'none') {
    const tm = TIMING.catch, start = Math.max(g.t, arriveAt - tm.arrive!)
    to.action = { kind: 'catch', variant: '', hand: to.action.hand, start, end: start + tm.dur, keys: { arrive: arriveAt }, jumpHeight: 0 }
  }
}

function launchShot(g: Game, x: Scratch, sh: PlayerState): void {
  const ps = g.pendingShot!, isFt = ps.variant === 'ft', side = attackSide(sh.team, g.quarter), rim = hoop(side)
  const fwd = fromAngle(sh.facing), hFt = heightFt(sh.info)
  let from: Vec3 = { x: sh.pos.x + fwd.x * 0.8, y: sh.pos.y + fwd.y * 0.8, z: sh.z + (ps.kind === 'layup' ? hFt + 1.0 : hFt * 1.15) }
  const away = dist(from, rim)
  if (away < 1.5) { // under the rim: the solver needs some horizontal distance
    const dir = away < 1e-6 ? { x: -side, y: 0 } : norm({ x: from.x - rim.x, y: from.y - rim.y })
    from = { x: rim.x + dir.x * 1.5, y: rim.y + dir.y * 1.5, z: from.z }
  }
  let vel: Vec3, willScore: boolean, reboundSpot: Vec2 | null
  const fouled = !!ps.fouledBy && !ps.blockedBy

  if (ps.blockedBy) {
    const dir = norm({ x: rim.x - from.x, y: rim.y - from.y })
    vel = { x: -dir.x * 12 - dir.y * g.rng.range(-6, 6), y: -dir.y * 12 + dir.x * g.rng.range(-6, 6), z: 8 }
    willScore = false
  } else if (ps.kind === 'dunk') {
    // the ball is thrown down (make) or rattles off the front of the rim, at the contact key
    if (ps.make) { from = { x: rim.x, y: rim.y, z: RIM_H + 0.5 }; vel = { x: 0, y: 0, z: -12 } } else {
      from = { x: rim.x - side * 0.5, y: rim.y, z: RIM_H + 0.5 }
      vel = { x: -side * g.rng.range(3, 5), y: g.rng.range(-3, 3), z: g.rng.range(5, 8) }
    }
    willScore = ps.make
  } else {
    const { u, v } = toUV(side, from)
    const glass = ps.kind === 'layup' ? Math.abs(v) > 2 : u <= 16 && Math.abs(v) >= 4 && Math.abs(v) <= 14 && ps.variant !== 'ft' && g.rng.chance(0.35)
    const angleDeg = ps.kind === 'layup' ? 66 : SHOT_ANGLE[ps.variant] ?? 50
    const r = solveShot(from, side, ps.make, g.rng, { angleDeg, glass })
    vel = r.vel
    willScore = r.sim.scored
  }
  const sim = simulateFlight(from, vel)
  reboundSpot = sim.firstFloor ? { x: sim.firstFloor.x, y: sim.firstFloor.y } : null
  const points = isFt ? 1 : ps.points

  Object.assign(g.ballPos, from)
  x.shotLaunched = true
  x.flight = ps.blockedBy ? { scored: true } : { scored: false } // a blocked ball cannot score
  x.willScore = willScore
  x.looseFromShot = !!ps.blockedBy
  x.foulShots = fouled ? ps.points : 0
  g.ball = {
    mode: 'flight', kind: ps.blockedBy ? 'loose' : 'shot', vel, from: sh.id, to: null, touchedRim: false,
    points: ps.blockedBy ? 0 : points, arriveAt: g.t + (sim.events[0]?.t ?? 1), side,
  }
  g.reboundSpot = reboundSpot
  g.lastTouch = ps.blockedBy ? pl(g, ps.blockedBy).team : sh.team
  x.lastToucher = ps.blockedBy ?? sh.id
  if (!isFt) {
    // a shot fouled on a miss is not a field-goal attempt
    if (!(fouled && !willScore)) { g.box[sh.id].fga++; if (points === 3) g.box[sh.id].tpa++ }
    emit(g, 'shot', `${sh.info.name} shoots a ${x.shotDesc}`, sh, side)
  } else emit(g, 'shot', `${sh.info.name} shoots a free throw`, sh, side)

  if (ps.blockedBy) {
    const b = pl(g, ps.blockedBy)
    g.box[b.id].blk++
    g.pendingShot = null
    emit(g, 'block', `${b.info.name} blocks ${sh.info.name}'s ${x.shotDesc}`, b, side)
  } else if (fouled) chargeFoul(g, pl(g, ps.fouledBy!), true)

  if (ps.kind === 'dunk' && !ps.make && !ps.blockedBy) { // a missed dunk rattles the rim at once: rim event, shot-clock reset, live ball
    const b = g.ball
    if (b.mode === 'flight') {
      emit(g, 'rim', 'Off the rim', undefined, side)
      b.touchedRim = true
      g.shotClock = 24
      shotResolved(g, x, b)
    }
  }
}

/** The shooter was fouled and the shot missed: free throws after a short dead ball. */
function startShootingFts(g: Game, x: Scratch, shooter: PlayerState, total: number): void {
  g.ft = { shooter: shooter.id, total, done: 0, side: attackSide(shooter.team, g.quarter) }
  x.foulShots = 0
  enterDead(g, 1.2, 'freethrow')
}

/** A shot first touches rim/board/floor: it is now a loose ball (or, for free throws, resolved at the floor). */
function shotResolved(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): void {
  b.kind = 'loose'
  g.pendingShot = null
  x.looseFromShot = true
  if (x.willScore) return
  const sh = pl(g, b.from!)
  emit(g, 'miss', `${sh.info.name} misses ${x.shotDesc}`, sh, b.side)
  if (x.foulShots) startShootingFts(g, x, sh, x.foulShots)
}

function onMake(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>, side: Side): void {
  const sh = pl(g, b.from!)
  if (g.phase === 'freethrow') { if (x.ftOpen) ftResolve(g, x, true); return }
  const bx = g.box[sh.id], pts = b.points
  g.score[sh.team] += pts
  bx.pts += pts; bx.fgm++
  if (pts === 3) bx.tpm++
  g.pendingShot = null
  const lp = g.lastPass
  const ast = lp && lp.to === sh.id && g.t - lp.t < 4.3 ? pl(g, lp.from) : null
  if (ast) g.box[ast.id].ast++
  emit(g, 'make', `${sh.info.name} makes ${x.shotDesc}${ast ? ` (${ast.info.name} assists)` : ''}`, sh, side)
  if (x.foulShots) startShootingFts(g, x, sh, 1) // and-1
  else queueInbound(g, x, (1 - sh.team) as TeamIdx, fromUV(side, -1.5, 3), 1.0, !(g.quarter >= 4 && g.clock <= 120))
}

/** A deflected pass dropped through the net: no basket for anyone; the team that did not touch it last inbounds under it. */
function passDropped(g: Game, x: Scratch, side: Side): void {
  g.pendingShot = null
  killBall(g, x)
  queueInbound(g, x, (1 - g.lastTouch) as TeamIdx, fromUV(side, -1.5, 3), 1.0)
}

function updateFlight(g: Game, x: Scratch): void {
  const b0 = g.ball
  if (b0.mode !== 'flight') return
  const evs = stepBall(g.ballPos, b0.vel, DT, x.flight)
  if (g.phase !== 'live' && g.phase !== 'inbound' && g.phase !== 'freethrow') return // dead: physics only

  for (const ev of evs) {
    const b = g.ball
    if (b.mode !== 'flight' || (g.phase !== 'live' && g.phase !== 'inbound' && g.phase !== 'freethrow')) break
    const ft = g.phase === 'freethrow'
    if (ev.type === 'make') {
      if (b.kind === 'pass') continue
      if (b.kind === 'loose' && !x.willScore) { passDropped(g, x, ev.side!); continue }
      if (!b.touchedRim && g.pendingShot?.kind !== 'dunk') emit(g, 'swish', 'Swish', undefined, ev.side)
      onMake(g, x, b, ev.side!)
    } else if (ev.type === 'rim' || ev.type === 'board') {
      emit(g, ev.type, ev.type === 'rim' ? 'Off the rim' : 'Off the backboard', undefined, ev.side)
      b.touchedRim = true
      if (b.kind === 'shot' && !ft) { g.shotClock = 24; shotResolved(g, x, b) }
      else if (b.kind === 'shot' && ft && x.ftOpen && !x.willScore && g.ft && g.ft.done + 1 === g.ft.total) ftResolve(g, x, false) // last FT: live off the iron
    } else if (ev.type === 'floor') {
      if (b.kind === 'shot') { if (ft) { if (x.ftOpen && !x.flight.scored) ftResolve(g, x, false) } else shotResolved(g, x, b) }
      else if (b.kind === 'pass' && x.pass?.variant === 'bounce' && !x.pass.bounced) rebounce(g, x, b)
    } else if (ev.type === 'out' && !ft) ballOut(g, x, b)
  }

  const b = g.ball
  if (b.mode !== 'flight' || (g.phase !== 'live' && g.phase !== 'inbound')) return
  if (b.kind === 'pass') {
    const to = pl(g, b.to!)
    // inside the receiver's catch radius the catch wins over a body hit
    if (dist3(g.ballPos, { x: to.pos.x, y: to.pos.y, z: heightFt(to.info) * 0.7 }) > CATCH_R && bodyCollide(g, x, b)) return // loose for at least this tick
    passChecks(g, x, b)
  } else if (b.kind === 'loose') {
    tryGrab(g, x, b) // a reachable loose ball is grabbed, not tipped
    if (g.ball === b && b.kind === 'loose') bodyCollide(g, x, b)
  }
}

/** Ball-contact volume of a player: torso cylinder (TORSO x spacing radius), hands 1.4 ft up to reach height only while contesting. */
export function bodyBox(p: PlayerState, margin = 0): BodyHit {
  const t = bodyRadius(p.info) * TORSO + margin
  return { pos: p.pos, z: p.z, heightFt: heightFt(p.info), r: t, handR: p.action.kind === 'contest' ? 1.4 + margin : 0, handTop: reachFt(p.info) + (p.z > 0.05 ? p.z : 0) }
}

/** Passes and loose balls bounce off players' bodies/hands; the receiver (always) and passer (first 0.15 s) are exempt; so is an on-ball defender whose cylinder the ball was released inside. A hit makes the ball loose; tryGrab/out rules decide the rest. */
function bodyCollide(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): boolean {
  const bp = g.ballPos
  if (x.willScore && !x.flight.scored) return false // about to score: nobody tips it away
  for (const p of g.players) {
    if (b.kind === 'pass' && (p.id === b.to || (g.t - (x.pass?.launchT ?? 0) < 0.15 && (p.id === b.from || p.id === x.pass?.inside)))) continue
    if (p.id === g.inbound?.inbounder || g.t - (x.bodyHit.get(p.id) ?? -1) < 0.25 || ['shoot', 'layup', 'dunk'].includes(p.action.kind)) continue // a shooter's own ball (rim bounce) never tips off him
    if (b.kind === 'pass' && x.pass?.variant === 'bounce' && bp.z < LEGS) continue
    const box = bodyBox(p)
    if (!hitBody(bp, b.vel, box)) continue
    x.bodyHit.set(p.id, g.t)
    g.lastTouch = p.team
    x.lastToucher = p.id
    emit(g, 'deflection', `${p.info.name} ${b.kind === 'pass' ? 'deflects the pass' : 'tips the loose ball'}`, p)
    if (b.kind === 'pass') { x.looseFromShot = false; x.deflect = { id: p.id, t: g.t } }
    b.kind = 'loose'
    x.pass = null
    return true
  }
  return false
}

/** The ball is out: an untouched shot goes to the other team; off the defense the offense keeps it; else a turnover on the last toucher. */
function ballOut(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): void {
  const fromShot = b.kind === 'shot' || (b.kind === 'loose' && x.looseFromShot)
  if (fromShot || g.lastTouch !== g.possession) { // off the defense: offense keeps it with the shot clock unchanged
    g.pendingShot = null
    const at = nearestEdge(g.ballPos), team = (1 - g.lastTouch) as TeamIdx
    killBall(g, x)
    queueInbound(g, x, team, at, 1.0, false, team === g.possession ? g.shotClock : 24)
  } else turnover(g, pl(g, x.lastToucher), 'oob')
}

/** A player on or over the line touched the ball: it is out, last touched by him. */
function touchOut(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>, p: PlayerState): void {
  g.lastTouch = p.team
  x.lastToucher = p.id
  x.looseFromShot = false
  b.kind = 'loose'
  ballOut(g, x, b)
}

/** Bounce pass: re-solve from the floor contact so it still arrives at `arriveAt`. */
function rebounce(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): void {
  x.pass!.bounced = true
  const to = pl(g, b.to!)
  b.arriveAt = Math.max(b.arriveAt, g.t + 0.12)
  const T = b.arriveAt - g.t
  const target = { x: clamp(to.pos.x + to.vel.x * T, -47, 47), y: clamp(to.pos.y + to.vel.y * T, -25, 25), z: heightFt(to.info) * 0.7 }
  b.vel = timedVel(g.ballPos, target, T)
  setTarget(to, target, 1)
}

function passChecks(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): void {
  const ps = x.pass
  if (!ps) return
  const passer = pl(g, b.from!), to = pl(g, b.to!), bp = g.ballPos
  for (const o of opponents(g, passer)) {
    if (ps.rolled.has(o.id) || Math.hypot(o.pos.x - bp.x, o.pos.y - bp.y) > o.info.wingspanIn / 24 * 0.9 + 0.5 || bp.z > reachFt(o.info)) continue
    ps.rolled.add(o.id)
    if (g.rng.chance(odds.interceptChance(o, Math.hypot(o.pos.x - bp.x, o.pos.y - bp.y), ps.variant))) { turnover(g, passer, 'steal', o); return }
  }
  if (dist3(bp, { x: to.pos.x, y: to.pos.y, z: heightFt(to.info) * 0.7 }) <= 2.5) {
    if (outOnTouch(g, to)) { touchOut(g, x, b, to); return }
    setHeld(g, to)
    x.pass = null
    emit(g, 'catch', `${to.info.name} catches the pass`, to)
    if (g.phase === 'inbound') { g.phase = 'live'; g.inbound = null }
    if (ps.alleyOop) startShot(g, to, 'dunk', 'alleyOop')
  } else if (g.t > b.arriveAt + 0.35) {
    b.kind = 'loose'
    x.pass = null
    x.looseFromShot = false
  }
}

const outOnTouch = (g: Game, p: PlayerState): boolean => isOut(p.pos, 0.3)

function tryGrab(g: Game, x: Scratch, b: Extract<Game['ball'], { mode: 'flight' }>): void {
  const bp = g.ballPos
  if (x.willScore && !x.flight.scored && bp.z > RIM_H - 1) return // about to drop through: no goaltending
  const cands = g.players.map(p => ({ p, d: Math.hypot(p.pos.x - bp.x, p.pos.y - bp.y) })).filter(({ p, d }) =>
    g.t - (x.bodyHit.get(p.id) ?? -1) >= 0.25 // a deflector can't re-grab at once
    && d <= p.info.wingspanIn / 24 * 0.9 + 0.5
    && bp.z <= reachFt(p.info) + (p.action.kind === 'rebound' ? p.action.jumpHeight : 0)
    && (b.vel.z < 0 || bp.z < 8))
  if (!cands.length) return
  const { p } = cands[g.rng.weighted(cands.map(c => ({ w: c.p.info.r.rebound ** 2 / (0.5 + c.d) * (c.p.action.kind === 'boxOut' ? 1.4 : 1) })))]
  if (outOnTouch(g, p)) { touchOut(g, x, b, p); return }
  const prevToucher = x.lastToucher
  setHeld(g, p)
  g.reboundSpot = null
  if (g.phase === 'inbound') { g.phase = 'live'; g.inbound = null }
  if (x.looseFromShot) {
    const oreb = p.team === g.possession
    g.box[p.id][oreb ? 'oreb' : 'dreb']++
    emit(g, 'rebound', `${p.info.name} ${oreb ? 'offensive' : 'defensive'} rebound`, p)
    if (!oreb) { setPossession(g, p.team); g.transitionUntil = g.t + 4 }
    if (!oreb) g.shotClock = 24
    else if (b.touchedRim) g.shotClock = 14
  } else if (p.team !== g.possession) turnover(g, pl(g, b.from ?? prevToucher), 'badpass', p, x.deflect && g.t - x.deflect.t < 1 && pl(g, x.deflect.id).team === p.team ? pl(g, x.deflect.id) : p) // loose-pass recovery by the defense
}
