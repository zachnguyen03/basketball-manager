// Headless batch stats: npm run sim -- [games=10] [seed=1]
import { SAMPLE_TEAMS } from '../src/data/sampleTeams'
import { createGame, step } from '../src/engine/game'
import type { BoxLine, Game } from '../src/engine/types'

const games = Number(process.argv[2] ?? 10), seed0 = Number(process.argv[3] ?? 1)
const KEYS = ['fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'oreb', 'dreb', 'ast', 'tov', 'stl', 'blk', 'pf', 'pts'] as const

export function teamBox(g: Game, team: number): BoxLine {
  const sum = {} as Record<string, number>
  for (const p of g.players) if (p.team === team) for (const k of KEYS) sum[k] = (sum[k] ?? 0) + g.box[p.id][k]
  return sum as unknown as BoxLine
}

const tot: Record<string, number> = {}
let ms = 0
for (let i = 0; i < games; i++) {
  const t0 = Date.now()
  const g = createGame({ seed: seed0 + i, quarterMinutes: 12, teams: SAMPLE_TEAMS, scheme: ['drop', 'switch'] })
  for (let n = 0; n < 2_000_000 && g.phase !== 'final'; n++) step(g)
  const dt = Date.now() - t0
  ms += dt
  console.log(`game ${i + 1} (seed ${seed0 + i}): ${g.score[0]}-${g.score[1]}  Q${g.quarter}  ${dt} ms`)
  for (const t of [0, 1]) {
    const b = teamBox(g, t)
    const v: Record<string, number> = { ...b, poss: b.fga - b.oreb + b.tov + 0.44 * b.fta, fg: b.fga ? b.fgm / b.fga : 0, tp: b.tpa ? b.tpm / b.tpa : 0, ft: b.fta ? b.ftm / b.fta : 0 }
    for (const k in v) tot[k] = (tot[k] ?? 0) + v[k]
  }
}
const n = games * 2, a = (k: string): number => tot[k] / n
console.log(`\nper team-game averages over ${games} games:`)
const rows: [string, number][] = [['poss', a('poss')], ['PTS', a('pts')], ['FG%', a('fg') * 100], ['3PA', a('tpa')], ['3P%', a('tp') * 100], ['FTA', a('fta')],
  ['FT%', a('ft') * 100], ['OREB', a('oreb')], ['DREB', a('dreb')], ['AST', a('ast')], ['TOV', a('tov')], ['STL', a('stl')], ['BLK', a('blk')], ['PF', a('pf')]]
console.log(rows.map(([k, v]) => `${k} ${v.toFixed(1)}`).join('  '))
console.log(`runtime: ${(ms / games / 1000).toFixed(1)} s/game`)
