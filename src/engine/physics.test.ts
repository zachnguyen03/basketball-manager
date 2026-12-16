import { describe, expect, it } from 'vitest'
import { BALL_R } from './court'
import { hitBody, launchVel, simulateFlight, solveShot, stepBall } from './physics'
import { Rng } from './rng'
import type { Vec3 } from './vec'

const run = (pos: Vec3, vel: Vec3, secs: number) => {
  const state = { scored: false }
  const types: string[] = []
  for (let i = 0; i < secs * 60; i++) for (const e of stepBall(pos, vel, 1 / 60, state)) types.push(e.type)
  return { types, state }
}

describe('stepBall', () => {
  it('drop through the rim centre makes', () => {
    expect(run({ x: 41.75, y: 0, z: 12 }, { x: 0, y: 0, z: 0 }, 2).types).toContain('make')
  })
  it('drop on the front rim hits iron, no make in 3s', () => {
    const { types } = run({ x: 40.8, y: 0, z: 12 }, { x: 0, y: 0, z: 0 }, 3)
    expect(types).toContain('rim')
    expect(types).not.toContain('make')
  })
  it('floor bounce apex ~ h * 0.78^2', () => {
    const p = { x: 0, y: 0, z: 10 + BALL_R }, v = { x: 0, y: 0, z: 0 }
    const s = { scored: false }
    let bounced = false, apex = 0
    for (let i = 0; i < 240 && !(bounced && v.z < 0); i++) {
      if (stepBall(p, v, 1 / 60, s).some(e => e.type === 'floor')) bounced = true
      if (bounced) apex = Math.max(apex, p.z - BALL_R)
    }
    expect(apex).toBeGreaterThan(10 * 0.78 ** 2 * 0.9)
    expect(apex).toBeLessThan(10 * 0.78 ** 2 * 1.1)
  })
  it('fires out on first out-of-bounds floor contact only', () => {
    const p = { x: 50, y: 0, z: 3 }, v = { x: 0, y: 0, z: 0 }
    expect(run(p, v, 3).types.filter(t => t === 'out')).toHaveLength(1)
  })
  it('a rolling ball crossing the sideline emits out', () => {
    const p = { x: 0, y: 24, z: BALL_R }, v = { x: 0, y: 6, z: 0 }
    expect(run(p, v, 1).types.filter(t => t === 'out')).toHaveLength(1)
  })
})

describe('launchVel', () => {
  it('hits an open-air target', () => {
    const from = { x: -15, y: -3, z: 6 }, target = { x: -3, y: 4, z: 10 }
    const p = { ...from }, v = launchVel(from, target, 55), s = { scored: false }
    let q = { ...p }
    for (let i = 0; i < 600; i++) {
      q = { ...p }
      stepBall(p, v, 1 / 240, s)
      if (q.z >= 10 && p.z < 10) break
    }
    const f = (q.z - 10) / (q.z - p.z) // interpolate to the z = 10 crossing
    expect(Math.hypot(q.x + (p.x - q.x) * f - target.x, q.y + (p.y - q.y) * f - target.y)).toBeLessThan(0.05)
  })
})

describe('solveShot', () => {
  for (let seed = 1; seed <= 20; seed++) {
    it(`seed ${seed}`, () => {
      const rng = new Rng(seed)
      expect(solveShot({ x: 20, y: 5, z: 9 }, 1, true, rng, { angleDeg: 52, glass: false }).sim.scored).toBe(true)
      expect(solveShot({ x: 20, y: 5, z: 9 }, 1, false, rng, { angleDeg: 52, glass: false }).sim.scored).toBe(false)
      const g = solveShot({ x: 39, y: 4, z: 10 }, 1, true, rng, { angleDeg: 60, glass: true })
      expect(g.sim.scored).toBe(true)
      expect(simulateFlight({ x: 39, y: 4, z: 10 }, g.vel).scored).toBe(true)
      // live replay at the engine tick must agree with the solver's verification
      const live = (from: Vec3, vel: Vec3) => run({ ...from }, { ...vel }, 4).state.scored
      const a = solveShot({ x: 20, y: 5, z: 9 }, 1, true, rng, { angleDeg: 52, glass: false })
      const b = solveShot({ x: 20, y: 5, z: 9 }, 1, false, rng, { angleDeg: 52, glass: false })
      expect(live({ x: 20, y: 5, z: 9 }, a.vel)).toBe(true)
      expect(live({ x: 20, y: 5, z: 9 }, b.vel)).toBe(false)
      expect(live({ x: 39, y: 4, z: 10 }, g.vel)).toBe(true)
    })
  }
})

describe('hitBody', () => {
  const body = { pos: { x: 0, y: 0 }, z: 0, heightFt: 6.5, r: 1, handR: 1, handTop: 8 }
  it('reflects horizontal velocity x0.45, halves vz, and pushes the ball out of the cylinder', () => {
    const ball = { x: 1, y: 0, z: 4 }, vel = { x: -10, y: 0, z: 4 }
    expect(hitBody(ball, vel, body)).toBe(true)
    expect(vel.x).toBeCloseTo(4.5); expect(vel.z).toBeCloseTo(2)
    expect(ball.x).toBeCloseTo(1 + BALL_R)
  })
  it('misses above the hands, beyond the radius, and widens only with raised hands', () => {
    expect(hitBody({ x: 0, y: 0, z: 9 }, { x: 1, y: 0, z: 0 }, body)).toBe(false)
    expect(hitBody({ x: 1.7, y: 0, z: 4 }, { x: -1, y: 0, z: 0 }, body)).toBe(false)
    expect(hitBody({ x: 1.7, y: 0, z: 4 }, { x: -1, y: 0, z: 0 }, { ...body, handR: 1.4 })).toBe(true)
  })
})
