import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { BALL_R } from '../../engine/court'
import { DRIBBLE, dribbleBallPos, floorSpot, type DribbleCtx } from './dribble'

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const ctx: DribbleCtx = { socket: v(1, 3, 2), release: v(1, 3, 2), floor: v(1.5, BALL_R, 3) }

describe('dribbleBallPos', () => {
  it('contact window returns the socket', () => {
    for (const p of [0, 0.05, 0.08, 0.88, 0.95]) expect(dribbleBallPos(p, 'R', ctx).distanceTo(ctx.socket)).toBe(0)
  })
  it('is on the floor at phase .5', () => {
    expect(dribbleBallPos(0.5, 'R', ctx).y).toBeCloseTo(BALL_R, 9)
  })
  it('is continuous at .08, .5 and .88', () => {
    for (const p of [0.08, 0.5, 0.88]) {
      const a = dribbleBallPos(p - 0.001, 'R', ctx), b = dribbleBallPos(p + 0.001, 'R', ctx)
      expect(a.distanceTo(b)).toBeLessThan(0.05)
    }
  })
  it('accelerates down and decelerates up', () => {
    const y = (p: number) => dribbleBallPos(p, 'R', ctx).y
    expect(y(0.2)).toBeGreaterThan(y(0.4))
    expect(y(0.6)).toBeLessThan(y(0.8))
  })
})

describe('floorSpot', () => {
  const root = v(0, 0, 0), fwd = v(0, 0, 1), right = v(-1, 0, 0)
  it('default spot is beside the dribbling hand and ahead', () => {
    const r = floorSpot(root, fwd, right, 'R', 5), l = floorSpot(root, fwd, right, 'L', 5)
    expect(r.x).toBeCloseTo(-0.9); expect(l.x).toBeCloseTo(0.9)
    expect(r.z).toBeCloseTo(0.8); expect(r.y).toBe(BALL_R)
  })
  it('moves override the spot', () => {
    expect(floorSpot(root, fwd, right, 'R', 0, 'crossover').z).toBeCloseTo(0.9)
    expect(floorSpot(root, fwd, right, 'R', 0, 'behindBack').z).toBeCloseTo(-0.6)
    expect(floorSpot(root, fwd, right, 'R', 0, 'betweenLegs', v(0.1, 0, 0.2)).z).toBeCloseTo(0.2)
  })
})

describe('DRIBBLE landmarks', () => {
  it('are the single source the ball path is built from', () => {
    expect(DRIBBLE.handHoldEnd).toBeLessThan(DRIBBLE.floor)
    expect(DRIBBLE.floor).toBeLessThan(DRIBBLE.handHoldStart)
    expect(dribbleBallPos(DRIBBLE.handHoldEnd, 'R', ctx).distanceTo(ctx.socket)).toBe(0)
    expect(dribbleBallPos(DRIBBLE.handHoldStart, 'R', ctx).distanceTo(ctx.socket)).toBe(0)
    expect(dribbleBallPos(DRIBBLE.floor, 'R', ctx).y).toBeCloseTo(BALL_R, 9)
  })
})
