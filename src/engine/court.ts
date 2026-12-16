import type { Vec2, Vec3 } from './vec'
import { dist } from './vec'

export const HALF_L = 47, HALF_W = 25, RIM_H = 10, RIM_R = 0.75, RIM_TUBE = 0.035, BALL_R = 0.39
export const RIM_FROM_BASELINE = 5.25, BOARD_FROM_BASELINE = 4, BOARD_W = 6, BOARD_H = 3.5, BOARD_BOTTOM = 9.5
export const THREE_R = 23.75, THREE_CORNER = 22, CORNER_LEN = 14, KEY_W = 16, FT_FROM_BASELINE = 19
export const RESTRICTED_R = 4, CENTER_R = 6

/** Which basket: +1 = the +x hoop, −1 = the −x hoop. */
export type Side = 1 | -1
export type Zone = 'backcourt' | 'rim' | 'paint' | 'corner3' | 'arc3' | 'mid'

export const hoop = (side: Side): Vec3 => ({ x: side * (HALF_L - RIM_FROM_BASELINE), y: 0, z: RIM_H })

export const attackSide = (team: 0 | 1, quarter: number): Side => {
  const s: Side = quarter <= 2 ? 1 : -1
  return team === 0 ? s : (-s as Side)
}

/** Hoop-relative: u = ft from that baseline toward midcourt, v = lateral (+ = offense's left). */
export const fromUV = (side: Side, u: number, v: number): Vec2 => ({ x: side * (HALF_L - u), y: side * v })
export const toUV = (side: Side, p: Vec2): { u: number; v: number } => ({ u: HALF_L - side * p.x, v: side * p.y })

export const isThree = (p: Vec2, side: Side): boolean => {
  const { u, v } = toUV(side, p)
  return u <= CORNER_LEN ? Math.abs(v) >= THREE_CORNER : dist(p, hoop(side)) >= THREE_R
}

export const zone = (p: Vec2, side: Side): Zone => {
  const { u, v } = toUV(side, p)
  if (u > HALF_L) return 'backcourt'
  if (dist(p, hoop(side)) < RESTRICTED_R) return 'rim'
  if (Math.abs(v) <= KEY_W / 2 && u <= FT_FROM_BASELINE) return 'paint'
  if (isThree(p, side)) return u <= CORNER_LEN ? 'corner3' : 'arc3'
  return 'mid'
}

/** On or past the lines, with `margin` ft of slack inside them (a foot on the line). */
export const isOut = (p: Vec2, margin = 0): boolean => Math.abs(p.x) > HALF_L - margin || Math.abs(p.y) > HALF_W - margin
export const inBounds = (p: Vec2): boolean => Math.abs(p.x) <= HALF_L && Math.abs(p.y) <= HALF_W

export const SPOTS = {
  top: [29, 0], wingL: [23, 18], wingR: [23, -18], cornerL: [3, 22.5], cornerR: [3, -22.5],
  slotL: [26.5, 9], slotR: [26.5, -9], elbowL: [19, 8], elbowR: [19, -8],
  blockL: [7, 7], blockR: [7, -7], dunkerL: [3, 10], dunkerR: [3, -10],
  highPost: [19, 0], rim: [5.5, 0], ftLine: [19, 0],
} as const satisfies Record<string, readonly [number, number]>
export type SpotName = keyof typeof SPOTS

export const spot = (side: Side, name: SpotName): Vec2 => fromUV(side, SPOTS[name][0], SPOTS[name][1])
