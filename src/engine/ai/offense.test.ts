import { beforeAll, describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { createGame, holder, opponents, startDribbleMove, startPass, startScreen, step, teammates } from '../game'
import { laneBlocked } from './offense'
import { bodyRadius } from '../movement'
import { attackSide, fromUV, zone } from '../court'
import type { Game, PlayerState, PlayType, Scheme } from '../types'

const mk = (seed: number, q = 3, scheme: [Scheme, Scheme] = ['drop', 'drop']) => createGame({ seed, quarterMinutes: q, teams: SAMPLE_TEAMS, scheme })

/** Run `secs` seconds; `f` sees the game after every step. */
function run(g: Game, secs: number, f: (g: Game) => void): void {
  for (let i = 0; i < secs * 60 && g.phase !== 'final'; i++) { step(g); f(g) }
}

describe('offense AI', () => {
  it('takes a last shot before the quarter ends even with a fresh shot clock', () => {
    let taken = 0
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const g = mk(seed)
      for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g)
      g.clock = 5; g.shotClock = 20
      let shot = false
      for (let i = 0; i < 600 && g.quarter === 1; i++) if (step(g).some(e => e.type === 'shot')) shot = true
      if (shot) taken++
    }
    expect(taken).toBeGreaterThanOrEqual(5)
  })

  it('forced pnr over 60 s produces a screen action', () => {
    let screens = 0
    for (const seed of [1, 2, 3]) {
      const g = mk(seed, 12)
      g.forcedPlay = 'pnr'
      run(g, 60, g => { if (g.players.some(p => p.action.kind === 'screen' && p.action.start === g.t)) screens++ })
    }
    expect(screens).toBeGreaterThan(0)
  })

  it('a real pnr screens a defender (drop: beatenUntil rises; switch: guarding swaps)', () => {
    const near = (g: Game, d: Game['players'][number]) => g.players.some(s => s.team !== d.team && s.action.kind === 'screen' && Math.hypot(s.pos.x - d.pos.x, s.pos.y - d.pos.y) <= bodyRadius(s.info) + bodyRadius(d.info) + 0.4)
    let beaten = 0, swaps = 0
    for (const seed of [1, 2, 3, 4]) {
      const g = mk(seed, 12, ['drop', 'switch'])
      g.forcedPlay = 'pnr'
      const prevB = g.players.map(p => p.beatenUntil), prevG = g.players.map(p => p.guarding)
      run(g, 90, g => {
        g.players.forEach((p, i) => {
          // scheme is per defending team: team 0 defends with drop, team 1 with switch
          const wasAfterDefenseTick = g.tick % 6 === 3
          if (p.team === 0 && p.beatenUntil > prevB[i] && near(g, p)) beaten++
          if (p.team === 1 && !wasAfterDefenseTick && p.guarding !== prevG[i] && near(g, p)) swaps++
          prevB[i] = p.beatenUntil; prevG[i] = p.guarding
        })
      })
    }
    expect(beaten).toBeGreaterThan(0)
    expect(swaps).toBeGreaterThan(0)
  })

  it('forced post produces a post entry pass to the poster', () => {
    let entries = 0
    for (const seed of [1, 2, 3]) {
      const g = mk(seed, 12)
      g.forcedPlay = 'post'
      let last = ''
      run(g, 90, g => {
        if (g.play?.type !== 'post' || !g.lastPass) return
        const key = `${g.lastPass.t}`
        if (key !== last && g.lastPass.to === g.play.data.poster) entries++
        last = key
      })
    }
    expect(entries).toBeGreaterThan(0)
  })

  describe('screen mechanic', () => {
    const setup = (scheme: Scheme) => {
      const g = mk(4, 12, [scheme, scheme])
      for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g)
      const h = g.players[g.possession * 5], s = g.players[g.possession * 5 + 4]
      const opp = g.players.filter(p => p.team !== h.team)
      const d = opp[0], sd = opp[4]
      d.guarding = h.id; sd.guarding = s.id
      d.pos = { x: 0, y: 0 }; s.pos = { x: 1, y: 1 }
      startScreen(g, s, 1.6)
      return { g, h, s, d, sd }
    }
    it('drop: the handler\'s defender is beaten for 0.5 s + strength gap', () => {
      const { g, s, d } = setup('drop')
      step(g)
      expect(d.beatenUntil).toBeCloseTo(g.t + 0.5 + (s.info.r.strength - d.info.r.strength) / 200, 6)
    })
    it('switch: the two defenders swap guarding', () => {
      const { g, h, s, d, sd } = setup('switch')
      step(g)
      expect(d.guarding).toBe(s.id)
      expect(sd.guarding).toBe(h.id)
    })
  })

  it('an alley-oop pass is dunked on the catch', () => {
    const g = mk(5, 12)
    for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g)
    const h = g.players[g.possession * 5], r = g.players[g.possession * 5 + 4], side = attackSide(h.team, g.quarter)
    h.pos = fromUV(side, 24, 0); r.pos = fromUV(side, 7, 0); r.vel = { x: 0, y: 0 }
    g.ball = { mode: 'held', holder: h.id, hand: 'R', since: g.t }
    startPass(g, h, r, 'lob', { alleyOop: true })
    let dunk = ''
    run(g, 3, () => { if (r.action.kind === 'dunk') dunk = r.action.variant })
    expect(dunk).toBe('alleyOop')
  })

  it('dribble moves resolve: a won move beats the defender, a lost one may be stripped', () => {
    let beaten = 0, lost = 0
    for (let seed = 1; seed <= 30; seed++) {
      const g = mk(seed, 12)
      for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g)
      const h = g.players[g.possession * 5], d = g.players[(1 - g.possession) * 5]
      d.guarding = h.id
      startDribbleMove(g, h, 'crossover')
      const before = d.beatenUntil
      run(g, 1, () => {})
      if (d.beatenUntil > before) beaten++
      else lost++
    }
    expect(beaten).toBeGreaterThan(0)
    expect(lost).toBeGreaterThan(0)
  })

  it('a spacer whose lane is body-blocked relocates to a clear lane within 1.5 s', () => {
    const g = mk(1, 12)
    g.forcedPlay = 'motion'
    const settled = (): PlayerState | undefined => { const h = holder(g); return h ? teammates(g, h).find(p => (p.role === 'wing' || p.role === 'corner') && Math.hypot(p.vel.x, p.vel.y) < 0.3) : undefined }
    for (let i = 0; i < 3000 && !(g.phase === 'live' && g.play?.type === 'motion' && g.play.data.arrived && holder(g)?.team === g.possession && settled()); i++) step(g)
    const D = g.play!.data, h = holder(g)!, m = settled()!
    D.nextDecide = D.nextRev = D.cutCool = 1e9 // the handler holds: no passes, reversals or cuts
    const wall = opponents(g, h).find(o => o.guarding !== h.id && o.guarding !== m.id)!
    const at = { x: (h.pos.x + m.pos.x) / 2, y: (h.pos.y + m.pos.y) / 2 }, at2 = { x: h.pos.x * 0.75 + m.pos.x * 0.25, y: h.pos.y * 0.75 + m.pos.y * 0.25 } // a second body early in the lane: the bounce is still above 1.1 ft there
    const wall2 = opponents(g, h).find(o => o !== wall && o.guarding !== h.id && o.guarding !== m.id)!
    const pin = (): void => { for (const [w, a] of [[wall, at], [wall2, at2]] as const) { w.pos = { ...a }; w.vel = { x: 0, y: 0 }; w.target = { ...a } } }
    const open = (): boolean => !laneBlocked(g, h, m, 'chest', 0) || !laneBlocked(g, h, m, 'bounce', 0)
    pin()
    expect(open()).toBe(false)
    let ticks = -1
    for (let i = 0; i < 90 && holder(g) === h; i++) { step(g); pin(); if (open()) { ticks = i; break } }
    expect(ticks).toBeGreaterThanOrEqual(0)
  })

  describe('full games', () => {
    const games: Game[] = [], zones = new Set<string>(), variants = new Set<string>(), plays = new Set<PlayType>()
    const violations: number[][] = []
    beforeAll(() => {
      for (const seed of [11, 12, 13]) {
        const g = mk(seed, 12)
        let last: unknown = null
        const v = [0, 0]
        violations.push(v)
        for (let i = 0; i < 400_000 && g.phase !== 'final'; i++) {
          for (const e of step(g)) if (e.type === 'violation') v[e.team!]++
          const ps = g.pendingShot
          if (ps && ps !== last && ps.variant !== 'ft') {
            const sh = g.players.find(p => p.id === ps.shooter)!
            zones.add(zone(sh.pos, attackSide(sh.team, g.quarter)))
            variants.add(ps.variant)
          }
          last = ps
          if (g.play) plays.add(g.play.type)
        }
        games.push(g)
      }
    }, 300_000)

    it('has shots from at least 4 zones and 5 distinct variants', () => {
      expect(zones.size).toBeGreaterThanOrEqual(4)
      expect(variants.size).toBeGreaterThanOrEqual(5)
    })
    it('runs several play types', () => { expect(plays.size).toBeGreaterThanOrEqual(3) })
    it('shot-clock violations are rare', () => {
      for (const v of violations) for (const n of v) expect(n).toBeLessThan(2)
    })
  })
})
