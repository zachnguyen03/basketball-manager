import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { createGame, foul, setTarget, step } from './game'
import { bodyRadius, movePlayer, resolveContacts, steerAround } from './movement'
import { DT } from './game'
import type { Game } from './types'

const mk = (seed = 1) => createGame({ seed, quarterMinutes: 3, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })
const live = (seed = 1) => { const g = mk(seed); for (let i = 0; i < 600 && g.phase !== 'live'; i++) step(g); return g }
const dist = (a: { pos: { x: number; y: number } }, b: { pos: { x: number; y: number } }) => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y)
/** Park everyone far away except the first two players in `ids`. */
function isolate(g: Game, ids: number[]) {
  g.players.forEach((p, i) => { p.pos = { x: -40 + (i % 5) * 4, y: i < 5 ? -20 : 20 }; p.vel = { x: 0, y: 0 }; p.target = { ...p.pos }; p.action = { ...p.action, kind: 'none', keys: {} } as any })
  return ids.map(i => g.players[i])
}

describe('contacts', () => {
  it('bodyRadius is clamped to [0.9, 1.15]', () => {
    for (const p of SAMPLE_TEAMS.flatMap(t => t.players)) expect(bodyRadius(p)).toBeGreaterThanOrEqual(0.9), expect(bodyRadius(p)).toBeLessThanOrEqual(1.15)
  })

  it('two players aiming at one spot end at least r1+r2-0.05 apart', () => {
    const g = live(); const [a, b] = isolate(g, [0, 5])
    a.pos = { x: 0, y: -4 }; b.pos = { x: 0, y: 4 }
    setTarget(a, { x: 0, y: 0 }, 1); setTarget(b, { x: 0, y: 0 }, 1)
    for (let i = 0; i < 60; i++) { g.phase = 'live'; step(g); setTarget(a, { x: 0, y: 0 }, 1); setTarget(b, { x: 0, y: 0 }, 1) }
    expect(dist(a, b)).toBeGreaterThanOrEqual(bodyRadius(a.info) + bodyRadius(b.info) - 0.05)
  })

  it('a set defender stops a driver', () => {
    const g = live(); const [drv, def] = isolate(g, [0, 5])
    drv.pos = { x: 0, y: 0 }; def.pos = { x: 10, y: 0 }
    const rr = bodyRadius(drv.info) + bodyRadius(def.info)
    for (let i = 0; i < 120; i++) {
      setTarget(drv, { x: 20, y: 0 }, 1); setTarget(def, { x: 10, y: 0 }, 1)
      step(g)
      expect(drv.pos.x < def.pos.x || Math.abs(drv.pos.y - def.pos.y) >= rr - 0.1).toBe(true)
      expect(dist(drv, def)).toBeGreaterThanOrEqual(rr - 0.1)
    }
    expect(dist(drv, def)).toBeLessThan(rr + 0.3) // the driver got there...
    expect(Math.hypot(drv.vel.x, drv.vel.y)).toBeLessThan(1) // ...and is stopped against him
    expect(def.pos.x).toBeGreaterThan(9.5) // the set defender was not shoved aside
  })

  it('a handler steers around a body in his path instead of stalling on it', () => {
    const g = live(); const [drv, def] = isolate(g, [0, 5])
    drv.pos = { x: 0, y: 0 }; def.pos = { x: 10, y: 0 }
    for (let i = 0; i < 180; i++) {
      setTarget(drv, steerAround(g, drv, { x: 20, y: 0 }), 1); setTarget(def, { x: 10, y: 0 }, 1)
      step(g)
    }
    expect(drv.pos.x).toBeGreaterThan(18)
  })

  it('free-throw line-up stays stable', () => {
    const g = live(3)
    foul(g, g.players[5], g.players[0], true)
    for (let i = 0; i < 1200 && g.phase !== 'freethrow'; i++) step(g)
    expect(g.phase).toBe('freethrow')
    const sh = g.ft!.shooter
    // start everyone just off their spot (walking in from midcourt takes longer than 2 s); lane spacing must not shove anyone out
    for (const p of g.players) if (p.id !== sh) { p.pos = { x: p.target.x + 0.3, y: p.target.y - 0.3 }; p.vel = { x: 0, y: 0 } }
    for (let i = 0; i < 120; i++) step(g)
    expect(g.phase).toBe('freethrow')
    for (const p of g.players) if (p.id !== sh) expect(dist(p, { pos: p.target })).toBeLessThan(0.6)
  })

  it('an ex-inbounder outside the line is pulled in at most ~0.15 ft per tick', () => {
    const g = live(); const [p] = isolate(g, [0])
    g.inbound = null
    p.pos = { x: 0, y: 26.5 }; p.target = { x: 0, y: 0 }; p.urgency = 0
    for (let i = 0; i < 10; i++) {
      const y0 = p.pos.y
      movePlayer(p, g, DT); resolveContacts(g, DT)
      expect(y0 - p.pos.y).toBeLessThanOrEqual(0.15)
      expect(y0 - p.pos.y).toBeGreaterThan(0)
    }
  })
})
