import { describe, expect, it } from 'vitest'
import { attackSide, fromUV, hoop, inBounds, isThree, spot, SPOTS, toUV, zone, type Side, type SpotName } from './court'
import { Rng } from './rng'

const sides: Side[] = [1, -1]

describe('court', () => {
  it('isThree: corner uses |v|, arc uses rim distance', () => {
    for (const s of sides) {
      expect(isThree(fromUV(s, 3, 22.2), s)).toBe(true)
      expect(isThree(fromUV(s, 3, 21.5), s)).toBe(false)
      const rimU = 5.25
      expect(isThree(fromUV(s, rimU + 24, 0), s)).toBe(true)
      expect(isThree(fromUV(s, rimU + 23, 0), s)).toBe(false)
    }
  })

  it('zone of the rim spot is rim; hoop is at side*41.75', () => {
    for (const s of sides) {
      expect(zone(spot(s, 'rim'), s)).toBe('rim')
      expect(hoop(s)).toEqual({ x: s * 41.75, y: 0, z: 10 })
    }
  })

  it('fromUV/toUV round-trip', () => {
    for (const s of sides) {
      const p = fromUV(s, 12.5, -7.25)
      const { u, v } = toUV(s, p)
      expect(u).toBeCloseTo(12.5)
      expect(v).toBeCloseTo(-7.25)
    }
  })

  it('every SPOT is in bounds on both sides', () => {
    for (const s of sides) for (const n of Object.keys(SPOTS) as SpotName[]) expect(inBounds(spot(s, n))).toBe(true)
  })

  it('attackSide flips at Q3', () => {
    expect([1, 2, 3, 4, 5].map((q) => attackSide(0, q))).toEqual([1, 1, -1, -1, -1])
    expect([1, 2, 3, 4, 5].map((q) => attackSide(1, q))).toEqual([-1, -1, 1, 1, 1])
  })

  it('Rng is reproducible per seed', () => {
    const a = new Rng(42), b = new Rng(42), c = new Rng(43)
    const sa = Array.from({ length: 5 }, () => a.next())
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(sa)
    expect(sa).not.toEqual(Array.from({ length: 5 }, () => c.next()))
    expect(sa.every((x) => x >= 0 && x < 1)).toBe(true)
  })
})
