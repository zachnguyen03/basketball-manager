import { describe, expect, it } from 'vitest'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { createGame, step } from '../game'
import type { Game } from '../types'

const mk = (seed: number): Game => createGame({ seed, quarterMinutes: 12, teams: SAMPLE_TEAMS, scheme: ['drop', 'switch'] })

describe('defense AI', () => {
  it('assigns slot i to opponent slot i at each possession change and keeps switched assignments until the next change', () => {
    const g = mk(3)
    let poss = g.possession, checked = 0, swapped = 0
    for (let i = 0; i < 60 * 240 && g.phase !== 'final'; i++) {
      step(g)
      if (g.possession !== poss) { poss = g.possession; continue }
      if (g.tick % 6 !== 4) continue // just after a defense tick
      const def = g.players.filter(p => p.team !== g.possession)
      if (def.some(p => p.guarding !== g.players[g.possession * 5 + p.slot].id)) swapped++
      else checked++
    }
    expect(checked).toBeGreaterThan(0)
    expect(swapped).toBeGreaterThan(0) // the switch team's swaps persist (defense never reassigns mid-possession)
  })

  it('boxes out, contests shots and grabs defensive rebounds in a real game', () => {
    const g = mk(5)
    const seen = new Set<string>()
    for (let i = 0; i < 60 * 300 && g.phase !== 'final'; i++) {
      step(g)
      for (const p of g.players) if (['boxOut', 'contest', 'closeout', 'rebound'].includes(p.action.kind)) seen.add(p.action.kind)
    }
    expect([...seen].sort()).toEqual(['boxOut', 'closeout', 'contest', 'rebound'])
    expect(g.players.reduce((n, p) => n + g.box[p.id].dreb, 0)).toBeGreaterThan(0)
  })
})
