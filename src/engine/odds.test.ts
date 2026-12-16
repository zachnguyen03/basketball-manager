import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { attackSide, fromUV } from './court'
import { createGame } from './game'
import { blockChance, ftMake, interceptChance, moveSuccess, shootingFoulChance, shotMake, stripChance } from './odds'

const g = createGame({ seed: 1, quarterMinutes: 3, teams: SAMPLE_TEAMS, scheme: ['drop', 'drop'] })
const [o, d] = [g.players[0], g.players[5]]

describe('odds', () => {
  it('shotMake is contest-sensitive, clamped and rim > three', () => {
    o.pos = fromUV(attackSide(o.team, g.quarter), 30, 0)
    expect(shotMake(g, o, 'shoot', 'set', 1, d)).toBeLessThan(shotMake(g, o, 'shoot', 'set', 12, d))
    o.pos = fromUV(attackSide(o.team, g.quarter), 44, 0)
    expect(shotMake(g, o, 'shoot', 'set', 1, d)).toBe(0.02)
    expect(shotMake(g, o, 'dunk', 'twoHand', 8, d)).toBeGreaterThan(0.8)
  })
  it('ft, block, foul, intercept, move and strip odds follow the spec', () => {
    expect(ftMake(0)).toBe(0.4)
    expect(ftMake(99)).toBeCloseTo(0.9445)
    expect(blockChance(o, d, 'layup', 'fingerRoll', 4.1)).toBe(0)
    expect(blockChance(o, d, 'layup', 'fingerRoll', 2)).toBeLessThanOrEqual(0.25)
    expect(shootingFoulChance('layup', 'contact', 10)).toBe(0.3)
    expect(shootingFoulChance('shoot', 'set', 2)).toBe(0.025)
    expect(interceptChance(d, 99, 'chest')).toBe(0)
    expect(interceptChance(d, 1, 'lob')).toBeCloseTo(interceptChance(d, 1, 'chest') * 0.6)
    expect(moveSuccess(o, d, 'crossover')).toBeGreaterThanOrEqual(0.1)
    expect(stripChance(d, o)).toBeGreaterThan(0)
  })
})
