import type { Zone } from './court'

// Placeholders: Tasks 5-7 replace these with rating-driven odds.
const SHOT_MAKE: Record<Zone, number> = { rim: 0.60, paint: 0.42, mid: 0.41, corner3: 0.38, arc3: 0.355, backcourt: 0.03 }

export const shotMake = (z: Zone): number => SHOT_MAKE[z]
export const interceptChance = (): number => 0.04
export const ftMake = (ft: number): number => 0.40 + 0.0055 * ft
