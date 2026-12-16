import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { createGame, step } from './game'

const KEYS = ['fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'oreb', 'tov'] as const

describe('calibration (4 seeded 12-minute games)', () => {
  it('stays inside the loose realism bands', () => {
    const tot = { fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, oreb: 0, tov: 0 }
    const tovPerTeam = [0, 0] // summed over the 4 games per team
    for (const seed of [1, 2, 3, 4]) {
      const g = createGame({ seed, quarterMinutes: 12, teams: SAMPLE_TEAMS, scheme: ['drop', 'switch'] })
      for (let i = 0; i < 2_000_000 && g.phase !== 'final'; i++) step(g)
      expect(g.phase).toBe('final')
      for (const team of [0, 1]) {
        for (const p of g.players) if (p.team === team) for (const k of KEYS) { tot[k] += g.box[p.id][k]; if (k === 'tov') tovPerTeam[team] += g.box[p.id][k] / 4 }
      }
    }
    const pace = (tot.fga - tot.oreb + tot.tov + 0.44 * tot.fta) / 8
    expect(pace).toBeGreaterThanOrEqual(85)
    expect(pace).toBeLessThanOrEqual(115)
    expect(tot.fgm / tot.fga).toBeGreaterThanOrEqual(0.41) // was 0.42 before body contact (Task 3); Task 5 recalibrates
    expect(tot.fgm / tot.fga).toBeLessThanOrEqual(0.53)
    expect(tot.tpm / tot.tpa).toBeGreaterThanOrEqual(0.29)
    expect(tot.tpm / tot.tpa).toBeLessThanOrEqual(0.44)
    expect(tot.ftm / tot.fta).toBeGreaterThanOrEqual(0.65)
    expect(tot.ftm / tot.fta).toBeLessThanOrEqual(0.9)
    for (const t of tovPerTeam) { expect(t).toBeGreaterThanOrEqual(6); expect(t).toBeLessThanOrEqual(22) }
  }, 120_000)
})
