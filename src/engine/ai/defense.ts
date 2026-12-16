import type { Game } from '../types'
import { add, dist, norm, scale, sub } from '../vec'
import { attackHoop, setTarget, startRebound } from '../game'

/** Minimal defense: man-to-man, 4 ft off the man toward the hoop; everyone crashes a shot or loose ball. */
export function defenseThink(g: Game): void {
  const b = g.ball
  if (b.mode === 'flight' && (b.kind === 'shot' || b.kind === 'loose')) {
    const at = b.kind === 'shot' ? g.reboundSpot ?? g.ballPos : g.ballPos
    for (const p of g.players) {
      if (p.action.kind !== 'none') continue
      setTarget(p, at, 1)
      p.faceTo = null
      if (dist(p.pos, g.ballPos) < 4 && g.ballPos.z > 5 && b.vel.z < 0) startRebound(g, p)
    }
    return
  }
  const rim = attackHoop(g, g.possession)
  for (const p of g.players) {
    if (p.team === g.possession || p.action.kind !== 'none') continue
    const man = g.players[g.possession * 5 + p.slot]
    const pt = add(man.pos, scale(norm(sub(rim, man.pos)), 4))
    setTarget(p, pt, dist(p.pos, pt) > 6 ? 1 : 0.7)
    p.faceTo = { x: g.ballPos.x, y: g.ballPos.y }
    p.guarding = man.id
  }
}
