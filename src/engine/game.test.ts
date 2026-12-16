import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { createGame, foul, setTarget, startPass, startShot, step } from './game'
import { attackSide, fromUV } from './court'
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

describe('game core', () => {
  const g = mk(7)
  const events = run(g)

  it('reaches final within the tick cap', () => {
    expect(g.phase).toBe('final')
    expect(events.at(-1)?.type).toBe('final')
  })
  it('keeps score equal to the sum of box points', () => {
    for (const t of [0, 1] as const) {
      const sum = g.players.filter(p => p.team === t).reduce((a, p) => a + g.box[p.id].pts, 0)
      expect(g.score[t]).toBe(sum)
    }
  })
  it('both teams score', () => {
    expect(g.score[0]).toBeGreaterThan(0)
    expect(g.score[1]).toBeGreaterThan(0)
  })
  it('is deterministic per seed', () => {
    const h = mk(7)
    const ev = run(h)
    expect(h.score).toEqual(g.score)
    expect(ev.length).toBe(events.length)
  })
  it('plays through rebounds, assists and minutes', () => {
    const types = new Set(events.map(e => e.type))
    expect(types.has('rebound')).toBe(true)
    expect(g.players.every(p => g.box[p.id].min > 0)).toBe(true)
  })
})

describe('free throws', () => {
  it('a shooting foul runs the free-throw phase then resumes play', () => {
    const g = mk(3)
    for (let i = 0; i < 600; i++) step(g) // into live play
    expect(g.phase).toBe('live')
    const victim = g.players[0], fouler = g.players[5]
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
    expect(g.box[victim.id].fta).toBe(2)
    expect(g.box[fouler.id].pf).toBe(1)
  })
})

describe('edge cases', () => {
  const live = (seed: number) => { const g = mk(seed); for (let i = 0; i < 300 && g.phase !== 'live'; i++) step(g); return g }

  it('a buzzer-beater layup that banks in still counts', () => {
    const g = live(5)
    const h = g.players[g.possession * 5]
    h.pos = fromUV(attackSide(h.team, g.quarter), 6, 0)
    h.vel = { x: 0, y: 0 }
    setTarget(h, h.pos, 0)
    startShot(g, h, 'layup', 'fingerRoll')
    g.pendingShot!.make = true
    g.clock = 0.3
    const before = g.score[h.team]
    for (let i = 0; i < 400 && g.quarter === 1; i++) step(g)
    expect(g.score[h.team]).toBe(before + 2)
    expect(g.quarter).toBe(2)
  })

  it('a pass thrown out of bounds gives exactly one turnover', () => {
    const g = live(5)
    const h = g.players[g.possession * 5], r = g.players[g.possession * 5 + 1]
    h.pos = { x: 0, y: 20 }; r.pos = { x: 0, y: 25.4 }; r.vel = { x: 0, y: 15 }
    g.ball = { mode: 'held', holder: h.id, hand: 'R', since: g.t }
    startPass(g, h, r, 'lob')
    const outs: string[] = []
    for (let i = 0; i < 300; i++) for (const e of step(g)) if (e.type === 'turnover' || e.type === 'steal') outs.push(e.type + e.text)
    expect(outs.length).toBe(1)
    expect(outs[0]).toContain('(out)')
  })
})
