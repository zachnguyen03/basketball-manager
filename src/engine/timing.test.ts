import { describe, expect, it } from 'vitest'
import { TIMING } from './timing'

describe('TIMING', () => {
  it('shot timings are 0.9× the old values', () => {
    const exp = { dur: 0.9, gather: 0, jump: 0.27, release: 0.558, land: 0.855, jumpFrac: 0.45 }
    for (const k of Object.keys(exp) as (keyof typeof exp)[]) expect(TIMING.set[k]).toBeCloseTo(exp[k], 9)
    expect(TIMING.pullup.dur).toBeCloseTo(0.945, 9)
    expect(TIMING.ft.release).toBeCloseTo(1.035, 9)
    expect(TIMING.hook.land).toBeCloseTo(0.81, 9)
    expect(TIMING.fingerRoll.dur).toBe(1.0)
  })
})
