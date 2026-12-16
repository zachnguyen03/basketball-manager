import type { PlayerInfo, Ratings } from './types'

export interface Timing { dur: number; gather?: number; jump?: number; release?: number; contact?: number; land?: number; handSwap?: number; arrive?: number; jumpFrac?: number }

/** Jump shots and free throws run 10% quicker; jumpFrac is a fraction, not a time. */
const scale09 = (t: Timing): Timing => {
  const o: Timing = { ...t }
  for (const k of ['dur', 'gather', 'jump', 'release', 'land'] as const) if (o[k] !== undefined) o[k] = o[k]! * 0.9
  return o
}

/** Offsets in seconds from action start. Shared by engine and renderer clip markers. */
export const TIMING: Record<string, Timing> = {
  // shots
  set: scale09({ dur: 1.0, gather: 0, jump: 0.3, release: 0.62, land: 0.95, jumpFrac: 0.45 }),
  pullup: scale09({ dur: 1.05, gather: 0, jump: 0.32, release: 0.64, land: 0.98, jumpFrac: 0.55 }),
  stepback: scale09({ dur: 1.05, gather: 0, jump: 0.32, release: 0.64, land: 0.98, jumpFrac: 0.55 }),
  fadeaway: scale09({ dur: 1.15, gather: 0, jump: 0.35, release: 0.72, land: 1.08, jumpFrac: 0.55 }),
  floater: scale09({ dur: 0.85, gather: 0, jump: 0.22, release: 0.48, land: 0.78, jumpFrac: 0.6 }),
  hook: scale09({ dur: 0.95, gather: 0, jump: 0.28, release: 0.58, land: 0.9, jumpFrac: 0.5 }),
  ft: scale09({ dur: 1.6, gather: 0, jump: 0.95, release: 1.15, land: 1.45, jumpFrac: 0.12 }),
  // layups
  fingerRoll: { dur: 1.0, gather: 0, jump: 0.42, release: 0.72, land: 0.98, jumpFrac: 0.8 },
  euro: { dur: 1.25, gather: 0, jump: 0.7, release: 0.98, land: 1.22, jumpFrac: 0.75 },
  reverse: { dur: 1.1, gather: 0, jump: 0.45, release: 0.82, land: 1.08, jumpFrac: 0.8 },
  contact: { dur: 1.0, gather: 0, jump: 0.4, release: 0.7, land: 0.98, jumpFrac: 0.7 },
  // dunks
  tomahawk: { dur: 1.1, gather: 0, jump: 0.42, contact: 0.8, land: 1.08, jumpFrac: 1 },
  twoHand: { dur: 1.0, gather: 0, jump: 0.4, contact: 0.72, land: 0.98, jumpFrac: 1 },
  windmill: { dur: 1.2, gather: 0, jump: 0.45, contact: 0.88, land: 1.18, jumpFrac: 1 },
  alleyOop: { dur: 0.8, gather: 0, jump: 0.1, contact: 0.45, land: 0.78, jumpFrac: 1 },
  // passes
  chest: { dur: 0.45, release: 0.2 },
  bounce: { dur: 0.5, release: 0.24 },
  lob: { dur: 0.6, release: 0.32 },
  overhead: { dur: 0.55, release: 0.3 },
  catch: { dur: 0.4, arrive: 0.2 },
  // dribble moves
  crossover: { dur: 0.45, handSwap: 0.22 },
  betweenLegs: { dur: 0.5, handSwap: 0.25 },
  behindBack: { dur: 0.55, handSwap: 0.28 },
  hesitation: { dur: 0.6 },
  stepbackMove: { dur: 0.5 },
  speedBurst: { dur: 0.4 },
  // other
  contest: { dur: 0.8, jump: 0.15, land: 0.7, jumpFrac: 0.6 },
  rebound: { dur: 0.9, jump: 0.2, land: 0.85, jumpFrac: 0.85 },
  stumble: { dur: 0.6 },
  closeout: { dur: 0.6 },
}

/** Max jump height (ft). */
export const maxJump = (r: Ratings): number => 1.4 + (r.vertical / 100) * 2.4
export const heightFt = (info: PlayerInfo): number => info.heightIn / 12
export const reachFt = (info: PlayerInfo): number => heightFt(info) * 1.33 + (info.wingspanIn - info.heightIn) / 24
