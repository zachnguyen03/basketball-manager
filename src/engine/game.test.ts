import { beforeAll, describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { laneBlocked } from './ai/offense'
import { createGame, foul, setTarget, startPass, startShot, step, turnover } from './game'
import { attackSide, fromUV, hoop } from './court'
import type { Game, GameEvent } from './types'

const mk = (seed: number) => createGame({ seed, quarterMinutes: 3, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })

function run(g: Game, cap = 300_000): GameEvent[] {
  const all: GameEvent[] = []
  for (let i = 0; i < cap && g.phase !== 'final'; i++) {
    all.push(...step(g))
    for (const p of g.players) {
      if (![p.pos.x, p.pos.y, p.vel.x, p.vel.y, p.z, p.facing].every(Number.isFinite)) throw new Error(`NaN player ${p.id} tick ${g.tick}`)
    }
    if (![g.ballPos.x, g.ballPos.y, g.ballPos.z].every(Number.isFinite)) throw new Error(`NaN ball tick ${g.tick}`)
  }
  return all
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7]
const total = (g: Game, t: 0 | 1, k: keyof Game['box'][string]) => g.players.filter(p => p.team === t).reduce((a, p) => a + g.box[p.id][k], 0)

describe('game core', () => {
  let games: Game[], evs: GameEvent[][]
  beforeAll(() => {
    games = SEEDS.map(mk)
    evs = games.map(g => run(g))
  })

  it('reaches final within the tick cap', () => {
    games.forEach((g, i) => {
      expect(g.phase).toBe('final')
      expect(evs[i].at(-1)?.type).toBe('final')
    })
  })
  it('keeps score equal to the sum of box points', () => {
    for (const g of games) for (const t of [0, 1] as const) expect(g.score[t]).toBe(total(g, t, 'pts'))
  })
  it('both teams score across the seeds', () => {
    for (const t of [0, 1] as const) expect(games.reduce((a, g) => a + g.score[t], 0)).toBeGreaterThan(0)
  })
  it('is deterministic per seed', () => {
    const h = mk(SEEDS[0])
    const ev = run(h)
    expect(h.score).toEqual(games[0].score)
    expect(ev.length).toBe(evs[0].length)
  })
  it('plays through rebounds, minutes and play-by-play text', () => {
    expect(new Set(evs.flat().map(e => e.type)).has('rebound')).toBe(true)
    expect(games[0].players.every(p => games[0].box[p.id].min > 0)).toBe(true)
    expect(evs.flat().every(e => e.text.length > 0)).toBe(true)
  })
  it('keeps box lines consistent: fgm <= fga, tpm <= tpa, pts = 2*fgm + tpm + ftm', () => {
    for (const g of games) {
      for (const p of g.players) { const b = g.box[p.id]; expect(b.fgm).toBeLessThanOrEqual(b.fga); expect(b.tpm).toBeLessThanOrEqual(b.tpa); expect(b.ftm).toBeLessThanOrEqual(b.fta) }
      for (const t of [0, 1] as const) expect(g.score[t]).toBe(2 * total(g, t, 'fgm') + total(g, t, 'tpm') + total(g, t, 'ftm'))
    }
  })
  it('a 12-minute-quarter game has free throws, blocks and turnovers', () => {
    const g = createGame({ seed: 9, quarterMinutes: 12, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })
    const ev = run(g, 1_000_000)
    const sum = (k: keyof Game['box'][string]) => total(g, 0, k) + total(g, 1, k)
    expect(sum('fta')).toBeGreaterThan(0)
    expect(sum('blk') + sum('tov')).toBeGreaterThan(0)
    expect(ev.some(e => e.type === 'quarterEnd' && e.text === 'End of 1st Quarter')).toBe(true)
  }, 120_000)
})

describe('shots', () => {
  const live = (seed: number) => { const g = mk(seed); for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g); return g }
  const setup = (seed: number, u: number, v: number) => {
    const g = live(seed), h = g.players[g.possession * 5]
    h.pos = fromUV(attackSide(h.team, g.quarter), u, v); h.vel = { x: 0, y: 0 }; setTarget(h, h.pos, 0)
    return { g, h }
  }
  const play = (g: Game, n = 400) => { const out: GameEvent[] = []; for (let i = 0; i < n; i++) out.push(...step(g)); return out }

  it('a blocked layup emits a block, a blk and a loose ball, with no fga lost', () => {
    const { g, h } = setup(5, 6, 0)
    startShot(g, h, 'layup', 'fingerRoll')
    const d = g.players.find(p => p.id !== h.id && p.team !== h.team)!
    g.pendingShot!.blockedBy = d.id; g.pendingShot!.fouledBy = null
    const ev = play(g)
    expect(ev.find(e => e.type === 'block')?.text).toBe(`${d.info.name} blocks ${h.info.name}'s layup`)
    expect(g.box[d.id].blk).toBe(1)
    expect(g.box[h.id].fga).toBe(1)
    expect(g.box[h.id].fgm).toBe(0)
  })

  // launch the shot, then force the ball to land out of bounds without anyone touching it
  const launchThenOut = (g: Game, h: Game['players'][number], blockedBy: string | null) => {
    startShot(g, h, 'layup', 'fingerRoll')
    g.pendingShot!.make = false; g.pendingShot!.blockedBy = blockedBy; g.pendingShot!.fouledBy = null
    const ev: GameEvent[] = []
    for (let i = 0; i < 200 && g.ball.mode !== 'flight'; i++) ev.push(...step(g))
    expect(g.ball.mode).toBe('flight')
    Object.assign(g.ballPos, { x: 0, y: 30, z: 0.5 })
    ;(g.ball as unknown as { vel: object }).vel = { x: 0, y: 2, z: -10 }
    ev.push(...play(g, 5))
    return ev
  }

  it('an untouched missed shot out of bounds is no turnover: the defense gets the ball', () => {
    const { g, h } = setup(5, 6, 0)
    const ev = launchThenOut(g, h, null)
    expect(ev.some(e => e.type === 'turnover' || e.type === 'steal')).toBe(false)
    expect(g.box[h.id].tov).toBe(0)
    expect(g.inbound?.team).toBe(1 - h.team)
    play(g, 90)
    expect(g.possession).toBe(1 - h.team)
  })

  it('a blocked shot that goes out of bounds is no turnover: the shooting team keeps the ball and the shot clock', () => {
    const { g, h } = setup(5, 6, 0)
    g.shotClock = 9
    const d = g.players.find(p => p.team !== h.team)!
    const ev = launchThenOut(g, h, d.id)
    expect(ev.some(e => e.type === 'turnover')).toBe(false)
    expect(g.box[h.id].tov).toBe(0)
    expect(g.inbound?.team).toBe(h.team)
    expect(g.possession).toBe(h.team)
    expect(g.shotClock).toBeLessThan(9.2)
    expect(g.shotClock).toBeGreaterThan(8)
  })

  it('a missed dunk rattles the rim: rim event, shot clock reset, loose ball', () => {
    const { g, h } = setup(5, 3, 0)
    startShot(g, h, 'dunk', 'tomahawk')
    g.pendingShot!.make = false; g.pendingShot!.blockedBy = null; g.pendingShot!.fouledBy = null
    g.shotClock = 7
    const ev = play(g, 120)
    expect(ev.some(e => e.type === 'rim')).toBe(true)
    expect(ev.some(e => e.type === 'miss')).toBe(true)
    expect(g.shotClock).toBeGreaterThan(20)
  })

  it('a fouled make is and-1 (1 FT); a fouled miss is 2 FTs, 3 from deep; no fga on the fouled miss', () => {
    for (const [u, v, make, fts, fga] of [[6, 0, true, 1, 1], [6, 0, false, 2, 0], [32, 0, false, 3, 0]] as const) {
      const { g, h } = setup(5, u, v)
      startShot(g, h, u > 20 ? 'shoot' : 'layup', u > 20 ? 'set' : 'fingerRoll')
      g.pendingShot!.make = make; g.pendingShot!.blockedBy = null
      g.pendingShot!.fouledBy = g.players.find(p => p.team !== h.team)!.id
      const ev = play(g, 900)
      expect(ev.filter(e => e.type === 'foul').length).toBe(1)
      expect(ev.filter(e => e.type === 'ft').length).toBe(fts)
      expect(g.box[h.id].fga).toBe(fga)
      expect(g.box[h.id].fta).toBe(fts)
    }
  })

  it('a made three reports distance and swish/rim events fire', () => {
    const { g, h } = setup(5, 32, 0)
    startShot(g, h, 'shoot', 'set')
    g.pendingShot!.make = true; g.pendingShot!.blockedBy = null; g.pendingShot!.fouledBy = null
    const ev = play(g)
    expect(ev.find(e => e.type === 'make')?.text).toMatch(/^.+ makes \d+-ft three-pointer/)
    expect(ev.some(e => e.type === 'swish' || e.type === 'rim' || e.type === 'board')).toBe(true)
  })

  it('a dead ball drops to the floor instead of hanging', () => {
    const g = live(5)
    g.shotClock = 0.01
    let zMin = Infinity, dead = 0
    for (let i = 0; i < 200 && dead < 50; i++) {
      step(g)
      if (g.ball.mode === 'dead') { dead++; zMin = Math.min(zMin, g.ballPos.z) }
    }
    expect(dead).toBe(50)
    expect(zMin).toBeLessThan(0.5)
  })
})

describe('free throws', () => {
  it('a shooting foul runs the free-throw phase then resumes play', () => {
    const g = mk(3)
    for (let i = 0; i < 600; i++) step(g) // into live play
    expect(g.phase).toBe('live')
    const victim = g.players[0], fouler = g.players[5], pf0 = g.box[fouler.id].pf, fta0 = g.box[victim.id].fta // play before the foul may already have charged some
    foul(g, fouler, victim, true)
    const seen = new Set<string>()
    let fts = 0
    for (let i = 0; i < 1200; i++) {
      for (const e of step(g)) if (e.type === 'ft') fts++
      seen.add(g.phase)
      if (g.phase === 'live' || g.phase === 'inbound') if (fts === 2) break
    }
    expect(seen.has('freethrow')).toBe(true)
    expect(fts).toBe(2)
    expect(g.box[victim.id].fta - fta0).toBe(2)
    expect(g.box[fouler.id].pf - pf0).toBe(1)
  })
})

describe('edge cases', () => {
  const play = (g: Game, n: number) => { for (let i = 0; i < n; i++) step(g) }
  const live = (seed: number) => { const g = mk(seed); for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g); return g }

  it('a buzzer-beater layup that banks in still counts', () => {
    const g = live(5)
    const h = g.players[g.possession * 5]
    h.pos = fromUV(attackSide(h.team, g.quarter), 6, 0)
    h.vel = { x: 0, y: 0 }
    setTarget(h, h.pos, 0)
    startShot(g, h, 'layup', 'fingerRoll')
    g.pendingShot!.make = true; g.pendingShot!.blockedBy = null; g.pendingShot!.fouledBy = null
    g.clock = 0.3
    const before = g.score[h.team]
    for (let i = 0; i < 400 && g.quarter === 1; i++) step(g)
    expect(g.score[h.team]).toBe(before + 2)
    expect(g.quarter).toBe(2)
  })

  it('the inbounder walks to the spot instead of teleporting', () => {
    const g = live(5)
    const p = g.players[g.possession * 5]
    p.pos = { x: 0, y: 24 }
    const mates = g.players.filter(q => q.team !== p.team)
    mates.forEach((q, i) => { q.pos = { x: -30, y: -20 + 4 * i }; q.vel = { x: 0, y: 0 } })
    mates[0].pos = { x: 0, y: 16 }
    turnover(g, p, 'travel')
    expect(g.inbound!.inbounder).toBe(mates[0].id)
    const ib = mates[0]
    let last = { ...ib.pos }, maxJump = 0, ticks = 0
    while (g.phase !== 'inbound' && ticks++ < 200) {
      step(g)
      maxJump = Math.max(maxJump, Math.hypot(ib.pos.x - last.x, ib.pos.y - last.y)); last = { ...ib.pos }
    }
    step(g)
    maxJump = Math.max(maxJump, Math.hypot(ib.pos.x - last.x, ib.pos.y - last.y))
    expect(g.phase).toBe('inbound')
    expect(maxJump).toBeLessThan(2) // only the ~1.5 ft back-in-bounds remainder snaps
  })

  it('a same-team inbound after a non-bonus foul on the offense keeps at least 14 on the shot clock', () => {
    const g = live(5)
    g.shotClock = 9
    foul(g, g.players[5 - g.possession * 5], g.players[g.possession * 5], false)
    play(g, 90)
    expect(g.shotClock).toBeGreaterThanOrEqual(13.9)
    expect(g.shotClock).toBeLessThan(15)
  })

  it('a pass thrown out of bounds gives exactly one turnover', () => {
    const g = live(5)
    const h = g.players[g.possession * 5], r = g.players[g.possession * 5 + 1]
    h.pos = { x: 0, y: 20 }; r.pos = { x: 0, y: 24 }
    g.ball = { mode: 'held', holder: h.id, hand: 'R', since: g.t }
    startPass(g, h, r, 'lob')
    const outs: string[] = []
    for (let i = 0; i < 300; i++) {
      if (i === 25 && (g.ball.mode as string) === 'flight') (g.ball as unknown as { vel: { y: number } }).vel.y += 25 // a wild lob (lead targets are clamped in bounds, so force the overthrow)
      for (const e of step(g)) if (e.type === 'turnover' || e.type === 'steal') outs.push(e.type + e.text)
    }
    expect(outs.length).toBe(1)
    expect(outs[0]).toContain('out of bounds')
  })
})

describe('out of bounds', () => {
  const live = (seed: number) => { const g = mk(seed); for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g); return g }
  const play = (g: Game, n: number) => { const out: GameEvent[] = []; for (let i = 0; i < n; i++) out.push(...step(g)); return out }
  // pin a player on the wrong side of the line; movement can't clamp him back
  const pinOut = (p: Game['players'][number], y: number) =>
    Object.defineProperty(p, 'pos', { get: () => ({ x: 0, y }), set: () => {}, configurable: true })

  it('players stay inside the lines', () => {
    const g = live(3), p = g.players.find(q => q.id !== g.inbound?.inbounder)!
    for (let i = 0; i < 180; i++) { setTarget(p, { x: 0, y: 40 }, 1); step(g); expect(Math.abs(p.pos.y)).toBeLessThanOrEqual(24.6) }
  })

  it('a player standing out cannot grab a loose ball: it goes out instead', () => {
    const g = live(3), p = g.players[0]
    g.players.forEach((q, i) => { if (q !== p) q.pos = { x: 20, y: -i } })
    pinOut(p, 25.3)
    g.ball = { mode: 'flight', kind: 'loose', vel: { x: 0, y: 0, z: -5 }, from: null, to: null, touchedRim: false, points: 0, arriveAt: 0, side: 1 } as Game['ball']
    Object.assign(g.ballPos, { x: 0, y: 26.5, z: 3 })
    const held: string[] = []
    for (let i = 0; i < 120; i++) { step(g); if (g.ball.mode === 'held' && g.ball.holder === p.id) held.push('x') }
    expect(held).toHaveLength(0)
    expect(g.inbound).not.toBeNull()
  })

  it('catching a pass while standing out is out of bounds, not a catch', () => {
    const g = live(3), from = g.players[g.possession * 5], to = g.players[g.possession * 5 + 1]
    g.players.forEach(q => { if (q !== from && q !== to) q.pos = { x: -30, y: 0 } })
    from.pos = { x: 0, y: 12 }
    from.vel = { x: 0, y: 0 }
    pinOut(to, 25.2)
    const ev: GameEvent[] = []
    startPass(g, from, to, 'chest')
    ev.push(...play(g, 120))
    expect(ev.some(e => e.type === 'catch')).toBe(false)
    expect(ev.some(e => e.type === 'turnover')).toBe(true)
  })
})

describe('ball-to-body collision', () => {
  const live = (seed: number) => { const g = mk(seed); for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g); return g }
  // passer (0,0) -> receiver (20,0); defender at `dx` (or nobody near the path when null); everyone pinned
  const lane = (variant: 'chest' | 'lob', dx: number | null) => {
    const g = live(3), t = g.possession
    g.rng.chance = () => false // no steal roll fires: only the torso can touch the ball
    const from = g.players[t * 5], to = g.players[t * 5 + 1], d = g.players[(1 - t) * 5]
    const pin = (p: Game['players'][number], x: number, y: number) => { p.pos = { x, y }; p.vel = { x: 0, y: 0 }; p.guarding = null }
    const place = () => {
      g.players.forEach((q, i) => pin(q, -40, -20 + i * 2))
      pin(from, 0, 0); pin(to, 20, 0); pin(d, dx ?? -40, dx === null ? -20 : 0)
    }
    place()
    g.ball = { mode: 'held', holder: from.id, hand: 'R', since: g.t }
    startPass(g, from, to, variant)
    const ev: GameEvent[] = []
    for (let i = 0; i < 150; i++) { place(); ev.push(...step(g)); if (ev.some(e => e.type === 'deflection')) break }
    return { g, ev, to, d }
  }

  it("pass through a stationary defender's body deflects", () => {
    const { g, ev, d } = lane('chest', 10)
    expect(ev.filter(e => e.type === 'deflection')).toHaveLength(1)
    expect(ev.some(e => e.type === 'catch')).toBe(false)
    expect(g.lastTouch).toBe(d.team)
    expect(g.ball.mode === 'flight' && g.ball.kind).toBe('loose')
  })

  it('pass over a defender\'s head (lob) is not deflected', () => {
    const { g, ev, to } = lane('lob', 10)
    expect(ev.some(e => e.type === 'deflection')).toBe(false)
    expect(ev.some(e => e.type === 'catch')).toBe(true)
    expect(g.ball.mode === 'held' && g.ball.holder).toBe(to.id)
  })

  it('open-lane pass is caught', () => {
    const { ev } = lane('chest', null)
    expect(ev.some(e => e.type === 'deflection')).toBe(false)
    expect(ev.some(e => e.type === 'catch')).toBe(true)
  })

  it('the receiver is never a deflector: a defender receiver-side catch beats a body hit', () => {
    const { ev } = lane('chest', 20) // defender on top of the receiver
    expect(ev.some(e => e.type === 'catch')).toBe(true)
    expect(ev.some(e => e.type === 'deflection')).toBe(false)
  })

  // passer (0,0) -> receiver (20,0), a defender pinned at (10, dy), everyone else parked
  const staged = (dy: number, opts?: { holdIfBlocked: boolean }) => {
    const g = live(3), t = g.possession
    g.rng.chance = () => false
    const from = g.players[t * 5], to = g.players[t * 5 + 1], d = g.players[(1 - t) * 5]
    const pin = (p: Game['players'][number], x: number, y: number) => { p.pos = { x, y }; p.vel = { x: 0, y: 0 }; p.guarding = null }
    const place = () => { g.players.forEach((q, i) => pin(q, -40, -20 + i * 2)); pin(from, 0, 0); pin(to, 20, 0); pin(d, 10, dy) }
    place()
    g.ball = { mode: 'held', holder: from.id, hand: 'R', since: g.t }
    const blocked = laneBlocked(g, from, to, 'chest')
    startPass(g, from, to, 'chest', opts)
    const ev: GameEvent[] = []
    for (let i = 0; i < 150; i++) { place(); ev.push(...step(g)) }
    return { g, ev, from, to, blocked }
  }

  it('a pass held at release keeps the ball with the passer: action ends, no throw, no deflection', () => {
    const { g, ev, from, blocked } = staged(0, { holdIfBlocked: true })
    expect(blocked).toBe(true)
    expect(ev.some(e => e.type === 'pass' || e.type === 'deflection' || e.type === 'catch')).toBe(false)
    expect(g.ball.mode === 'held' || g.ball.mode === 'dribble').toBe(true)
    expect(g.ball.mode !== 'flight' && g.ball.mode !== 'dead' && g.ball.holder).toBe(from.id)
    expect(from.action.kind).toBe('none')
  })

  it('a lane laneBlocked() calls clear is not deflected', () => {
    const { ev, blocked } = staged(4)
    expect(blocked).toBe(false)
    expect(ev.some(e => e.type === 'deflection')).toBe(false)
    expect(ev.some(e => e.type === 'catch')).toBe(true)
  })

  it('the AI throws around bodies: pass volume holds and few passes meet a torso', () => {
    let passes = 0, defl = 0
    for (const s of SEEDS.slice(0, 4)) for (const e of run(mk(s))) { if (e.type === 'pass') passes++; if (e.type === 'deflection' && e.text.endsWith('deflects the pass')) defl++ }
    expect(passes).toBeGreaterThan(400)
    expect(defl / passes).toBeLessThan(0.15)
  })

  it('PBP text is exactly "<Name> deflects the pass" / "<Name> tips the loose ball"', () => {
    const { ev, d } = lane('chest', 10)
    expect(ev.find(e => e.type === 'deflection')!.text).toBe(`${d.info.name} deflects the pass`)
    const texts = SEEDS.flatMap(s => run(mk(s)).filter(e => e.type === 'deflection').map(e => e.text))
    expect(texts.some(t => t.endsWith(' tips the loose ball'))).toBe(true)
    for (const t of texts) expect(t).toMatch(/^[^ ].* (deflects the pass|tips the loose ball)$/)
  })

  it('a tipped rim bounce stays a rebound: defense recovery is no bad-pass turnover or steal', () => {
    let tips = 0
    for (const s of SEEDS) {
      let last = ''
      let tipAfterShot = false
      for (const e of run(mk(s))) {
        if (e.type === 'deflection' && e.text.endsWith('tips the loose ball') && ['rim', 'board', 'miss', 'block'].includes(last)) { tipAfterShot = true; tips++ }
        if (e.type === 'steal' && tipAfterShot) expect(e.text).not.toContain('bad pass')
        if (['rebound', 'make', 'shot', 'turnover', 'steal', 'foul'].includes(e.type)) tipAfterShot = false
        if (!['pass', 'catch', 'move', 'swish', 'deflection'].includes(e.type)) last = e.type
      }
    }
    expect(tips).toBeGreaterThan(0)
  })
  // after a defender deflects a chest pass: everyone else parked far away, ball loose near the origin
  const deflected = () => {
    const r = lane('chest', 10), g = r.g, t = g.possession
    g.players.forEach((q, i) => { q.pos = { x: -40, y: -20 + i * 2 }; q.vel = { x: 0, y: 0 }; q.guarding = null })
    return { ...r, g, t, d2: g.players[(1 - t) * 5 + 1] }
  }

  it('the passer\'s own on-ball defender is not a ghost: a chest pass through his torso is blocked for the AI and deflects', () => {
    const g = live(3), t = g.possession
    g.rng.chance = () => false
    const from = g.players[t * 5], to = g.players[t * 5 + 1], d = g.players[(1 - t) * 5]
    const place = () => { g.players.forEach((q, i) => { q.pos = { x: -40, y: -20 + i * 2 }; q.vel = { x: 0, y: 0 }; q.guarding = null }); from.pos = { x: 0, y: 0 }; to.pos = { x: 20, y: 0 }; d.pos = { x: 2.2, y: 0 }; d.guarding = from.id }
    place()
    g.ball = { mode: 'held', holder: from.id, hand: 'R', since: g.t }
    expect(laneBlocked(g, from, to, 'chest')).toBe(true)
    startPass(g, from, to, 'chest')
    const ev: GameEvent[] = []
    for (let i = 0; i < 90; i++) { place(); ev.push(...step(g)) }
    expect(ev.some(e => e.type === 'deflection')).toBe(true)
  })

  it('a loose ball off the defense that goes out: the offense keeps it, no turnover', () => {
    const { g, ev, t } = deflected()
    Object.assign(g.ballPos, { x: 0, y: 30, z: 0.5 })
    ;(g.ball as unknown as { vel: object }).vel = { x: 0, y: 2, z: -10 }
    const out: GameEvent[] = [...ev]
    for (let i = 0; i < 60; i++) out.push(...step(g))
    expect(out.some(e => e.type === 'turnover' || e.type === 'steal')).toBe(false)
    expect(g.inbound?.team ?? g.possession).toBe(t)
  })

  it('the inbounder standing out cannot grab a loose ball: it is out on his touch', () => {
    const { g, t } = deflected()
    const p = g.players[t * 5 + 2]
    p.pos = { x: 0, y: 25.5 }
    g.inbound = { team: p.team, spot: p.pos, inbounder: p.id, readyAt: 0 }
    Object.assign(g.ballPos, { x: 0, y: 25.5, z: 3 })
    ;(g.ball as unknown as { vel: object }).vel = { x: 0, y: 0, z: -1 }
    step(g)
    expect(g.ball.mode === 'held' && g.ball.holder).not.toBe(p.id)
  })

  it('the deflector gets the steal when his team recovers the pass', () => {
    const { g, d, d2, t } = deflected()
    d2.pos = { x: g.ballPos.x, y: g.ballPos.y }
    Object.assign(g.ballPos, { z: 3 })
    ;(g.ball as unknown as { vel: object }).vel = { x: 0, y: 0, z: -1 }
    const before = g.box[d.id].stl
    const ev: GameEvent[] = []
    for (let i = 0; i < 5; i++) ev.push(...step(g))
    expect(g.possession).toBe(1 - t)
    expect(g.box[d.id].stl).toBe(before + 1)
    expect(g.box[d2.id].stl).toBe(0)
    expect(ev.find(e => e.type === 'steal')?.text).toContain(`(${d.info.name} steals)`)
  })

  it('a deflected pass that drops through the net is no basket and no FGM for the passer', () => {
    const { g, t } = deflected()
    const side = attackSide(t, g.quarter), h = hoop(side), score = [...g.score], from = g.players[t * 5]
    Object.assign(g.ballPos, { x: h.x, y: h.y, z: h.z + 0.3 })
    ;(g.ball as unknown as { vel: object }).vel = { x: 0, y: 0, z: -8 }
    for (let i = 0; i < 20; i++) step(g)
    expect(g.score).toEqual(score)
    expect(g.box[from.id].fgm).toBe(0)
    expect(g.phase === 'inbound' || g.phase === 'dead').toBe(true)
  })

  it('a held pass keeps the ball held (no new dribble) when the passer moves, and he cannot re-decide for 0.4 s', () => {
    const { g, from } = staged(0, { holdIfBlocked: true })
    setTarget(from, { x: 0, y: 12 }, 1)
    for (let i = 0; i < 30; i++) step(g)
    expect(g.ball.mode).toBe('held')
  })
})
