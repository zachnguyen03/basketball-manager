import type { Game } from '../types'
import type { SpotName } from '../court'
import { attackSide, spot } from '../court'
import { dist } from '../vec'
import { attackHoop, holder, setTarget, startPass, startShot, teammates } from '../game'

const HOMES: SpotName[] = ['top', 'wingL', 'wingR', 'cornerL', 'cornerR']

/** Minimal offense: handler to the top, others 5-out; pass up to 3 times after 2 s at the top, then pull up. */
export function offenseThink(g: Game): void {
  const team = g.possession, b = g.ball, side = attackSide(team, g.quarter)
  if (b.mode === 'dead' || (b.mode === 'flight' && b.kind !== 'pass')) return
  const h = holder(g)
  const inbound = g.phase === 'inbound'
  const handler = inbound ? null : h?.team === team ? h : b.mode === 'flight' ? g.players.find(p => p.id === b.to) ?? null : null
  const rim = attackHoop(g, team)

  for (const p of g.players) {
    if (p.team !== team || p.action.kind !== 'none') continue
    if (inbound && p.id === g.inbound?.inbounder) continue
    if (b.mode === 'flight' && b.to === p.id) continue // the receiver is already heading to the lead point
    const slot = !handler ? p.slot : p.slot === handler.slot ? 0 : p.slot === 0 ? handler.slot : p.slot
    setTarget(p, spot(side, HOMES[slot]), 0.6)
    p.faceTo = p === handler ? null : { x: rim.x, y: rim.y }
  }

  if (g.phase !== 'live' || !h || h !== handler || h.action.kind !== 'none') return
  g.play ??= { type: 'motion', startedAt: g.t, step: 0, data: {} }
  if (dist(h.pos, spot(side, 'top')) > 2.5) { g.play.data.atTop = null; return }
  const since = (g.play.data.atTop ??= g.t) as number
  if (g.t - since < 2) return
  g.play.data.atTop = null
  if (g.play.step < 3) {
    g.play.step++
    startPass(g, h, g.rng.pick(teammates(g, h)), 'chest')
  } else startShot(g, h, 'shoot', 'pullup')
}
