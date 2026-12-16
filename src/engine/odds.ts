import type { Game, PlayerState } from './types'
import { attackSide, hoop, isThree, toUV, zone } from './court'
import { clamp, dist } from './vec'
import { reachFt } from './timing'

type ShotKind = 'shoot' | 'layup' | 'dunk'
const FLOW = 0.038
const atRim = (kind: ShotKind): boolean => kind !== 'shoot'

/** Make probability of a shot taken from the shooter's current position. `defender` is the closest opponent. */
export function shotMake(g: Game, p: PlayerState, kind: ShotKind, variant: string, contestDist: number, defender: PlayerState | null): number {
  const side = attackSide(p.team, g.quarter), r = p.info.r
  const d = dist(p.pos, hoop(side)), z = zone(p.pos, side), three = isThree(p.pos, side)
  const heave = toUV(side, p.pos).u > 40
  let base: number, rating: number
  if (kind === 'dunk') { base = 0.9; rating = r.dunk } else if (kind === 'layup') { base = 0.605; rating = r.finishing }
  else if (variant === 'floater') { base = 0.42; rating = r.close } else if (variant === 'hook') { base = 0.47; rating = r.close }
  else if (heave) { base = 0.03; rating = r.three } else if (z === 'corner3') { base = 0.37; rating = r.three }
  else if (z === 'arc3' || z === 'backcourt') { base = 0.335; rating = r.three } else if (z === 'mid') { base = 0.42; rating = r.mid }
  else { base = 0.415; rating = r.close }
  let pr = base + (rating - 70) * (atRim(kind) ? 0.005 : 0.004)
  if (kind === 'shoot' && !heave) {
    if (three) pr -= 0.012 * Math.max(0, d - 24)
    else if (z === 'mid') pr -= 0.004 * Math.max(0, d - 14)
  }
  const wing = defender ? defender.info.wingspanIn : p.info.heightIn
  const eff = contestDist - (wing - p.info.heightIn) / 24
  pr += eff < 2 ? (atRim(kind) ? -0.12 : -0.14) : eff < 4 ? -0.05 : eff < 6 ? -0.02 : eff <= 10 ? 0 : 0.04
  pr += ({ pullup: -0.025, stepback: -0.035, fadeaway: -0.04, set: 0.015, euro: -0.01, reverse: -0.02 } as Record<string, number>)[variant] ?? 0
  if (kind === 'layup' && variant === 'contact') pr -= 0.06
  if (!heave) pr += FLOW + (three && kind === 'shoot' ? 0.012 : 0) // calibration: shots now come later and tighter than with ghost bodies
  return clamp(pr, 0.02, 0.97)
}

export const ftMake = (ft: number): number => clamp(0.42 + 0.005 * ft, 0.42, 0.95)

/** `d` = 2D distance shooter→defender. */
export function blockChance(shooter: PlayerState, def: PlayerState, kind: ShotKind, variant: string, d: number): number {
  if (d > 4) return 0
  const base = atRim(kind) ? 0.145 : variant === 'floater' || variant === 'hook' ? 0.06 : 0.015
  const reach = 1 + (reachFt(def.info) - reachFt(shooter.info)) / 6
  return clamp(base * (def.info.r.block / 70) * Math.max(0, reach), 0, 0.25)
}

export function shootingFoulChance(kind: ShotKind, variant: string, d: number): number {
  if (kind === 'layup' && variant === 'contact') return 0.3
  if (atRim(kind)) return d < 3 ? 0.3 : 0.13
  return d < 3 ? 0.05 : 0.012
}

export function interceptChance(def: PlayerState, laneDist: number, passKind: string): number {
  const lane = reachFt(def.info) / 2 + 1
  if (laneDist > lane) return 0
  return 0.004 * (def.info.r.steal / 70) * (1 - laneDist / lane) * (passKind === 'lob' ? 0.6 : passKind === 'bounce' ? 0.8 : 1)
}

const MOVE_BONUS: Record<string, number> = { crossover: 0, betweenLegs: 0.02, behindBack: 0.03, hesitation: 0.05, stepback: 0.06 }

export function moveSuccess(h: PlayerState, d: PlayerState, variant: string): number {
  const bonus = variant === 'speedBurst' ? (h.info.r.speed - d.info.r.speed) * 0.006 : MOVE_BONUS[variant] ?? 0
  return clamp(0.38 + (h.info.r.handle - d.info.r.perimD) * 0.006 + bonus, 0.1, 0.8)
}

export const stripChance = (d: PlayerState, h: PlayerState): number => 0.009 * (d.info.r.steal / 70) * (80 / h.info.r.handle)

/** Per 10 Hz defense tick: on-ball hand-check / reach-in foul on a handler within 3 ft (more likely against a driver). */
export const handCheckFoul = (def: PlayerState, speed: number): number => 0.0016 * (1.5 - def.info.r.perimD / 100) * (speed > 8 ? 2.5 : 1)
