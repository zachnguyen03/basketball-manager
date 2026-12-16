import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from './data/sampleTeams'
import { MatchRunner } from './loop'

const mk = () => new MatchRunner({ seed: 1, quarterMinutes: 12, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })

describe('MatchRunner', () => {
  it('advance steps ~15 ticks for 0.25 s at 1x with alpha in [0,1)', () => {
    const r = mk()
    const { alpha } = r.advance(0.25)
    expect(r.game.tick).toBeGreaterThanOrEqual(14)
    expect(r.game.tick).toBeLessThanOrEqual(15)
    expect(alpha).toBeGreaterThanOrEqual(0)
    expect(alpha).toBeLessThan(1)
  })
  it('prev is the state one tick before the current one, however many steps advance took', () => {
    const r = mk(), ref = mk()
    r.advance(0.25)
    ref.warp((r.game.tick - 1) / 60)
    expect(r.prev.pos).toEqual(ref.game.players.map((p) => p.pos))
  })
  it('paused does not step; stepOnce advances one tick', () => {
    const r = mk()
    r.paused = true
    r.advance(1)
    expect(r.game.tick).toBe(0)
    r.stepOnce()
    expect(r.game.tick).toBe(1)
  })
})
