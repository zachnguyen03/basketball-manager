import { describe, expect, it } from 'vitest'
import { createGame } from '../engine/game'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { interp, snapshot } from '../loop'
import { fmtClock, fmtShot, quarterLabel } from './format'

describe('format', () => {
  it('clock', () => {
    expect(fmtClock(720)).toBe('12:00')
    expect(fmtClock(65.2)).toBe('1:06')
    expect(fmtClock(42.37)).toBe('42.3')
    expect(fmtClock(0)).toBe('0.0')
    expect(fmtShot(23.1)).toBe('24')
  })
  it('quarter label', () => {
    expect([1, 4, 5, 6, 7].map(quarterLabel)).toEqual(['1st', '4th', 'OT', '2OT', '3OT'])
  })
})

describe('interp', () => {
  it('lerps facing the short way across ±π and positions linearly', () => {
    const g = createGame({ seed: 1, quarterMinutes: 3, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })
    const prev = snapshot(g)
    prev.facing[0] = Math.PI - 0.1; g.players[0].facing = -Math.PI + 0.1
    prev.pos[0] = { x: 0, y: 0 }; g.players[0].pos = { x: 10, y: 4 }
    const s = interp(prev, g, 0.5)
    expect(Math.cos(s.facing[0])).toBeCloseTo(-1, 5)
    expect(s.pos[0]).toEqual({ x: 5, y: 2 })
  })
})
