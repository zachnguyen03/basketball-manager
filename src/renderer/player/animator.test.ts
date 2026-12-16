import { describe, expect, it, vi } from 'vitest'
import type { Action } from '../../engine/types'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { Animator, type AnimInput } from './animator'
import { buildLibrary } from './clips'
import { buildRig } from './rig'

const NONE: Action = { kind: 'none', variant: '', hand: 'R', start: 0, end: 0, keys: {}, jumpHeight: 0 }
function setup() {
  const rig = buildRig(SAMPLE_TEAMS[0].players[0], { primary: '#00f', secondary: '#ff0' })
  return { rig, an: new Animator(rig, buildLibrary(rig.H)) }
}
const inp = (o: Partial<AnimInput> = {}): AnimInput => ({ dt: 1 / 60, now: 0, velLocal: { fwd: 0, side: 0 }, action: NONE, upper: 'armSwing', ...o })

describe('Animator', () => {
  it('blends locomotion by speed and direction, summing to 1 per layer', () => {
    const { an } = setup()
    an.update(inp({ velLocal: { fwd: 7, side: 0 } }))
    expect(an.weights()['lower.jog']).toBeCloseTo(1, 5)
    an.update(inp({ velLocal: { fwd: 15, side: 0 } }))
    const w = an.weights()
    expect(w['lower.jog'] + w['lower.sprint']).toBeCloseTo(1, 5)
    expect(w['lower.sprint']).toBeGreaterThan(0.3)
    an.update(inp({ velLocal: { fwd: 0, side: -5 } }))
    expect(an.weights()['lower.slideL_m']).toBeCloseTo(1, 5)
  })

  it('fades a one-shot in over its fade time and back out over .25 s; missing clips are skipped once', () => {
    const { an } = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const act: Action = { ...NONE, kind: 'closeout', variant: '', start: 0, end: 0.6 }
    an.update(inp({ action: act, dt: 0.06 }))
    expect(an.weights()['lower.closeout']).toBeCloseTo(0.5, 5) // .06 / .12
    an.update(inp({ action: act, dt: 0.06, now: 0.06 }))
    expect(an.weights()['lower.closeout']).toBeCloseTo(1, 5)
    an.update(inp({ dt: 0.125, now: 0.2 }))
    expect(an.weights()['lower.closeout']).toBeCloseTo(0.5, 5)
    const missing: Action = { ...NONE, kind: 'dunk', variant: 'windmill', start: 1, end: 2 }
    an.update(inp({ action: missing })); an.update(inp({ action: missing }))
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('puts the dribbling hand socket on the ball in the contact window and keeps the pose finite', () => {
    const { an } = setup()
    for (const phase of [0, 0.9, 0.5]) {
      an.update(inp({ dt: 1, upper: 'dribble', dribble: { phase, hand: 'R' } }))
      an.update(inp({ dt: 0, upper: 'dribble', dribble: { phase, hand: 'R' } }))
      const ball = an.dribbleBall()!
      expect(Number.isFinite(ball.x + ball.y + ball.z)).toBe(true)
      if (phase !== 0.5) expect(ball.distanceTo(an.socket('R'))).toBeLessThan(0.02)
      else expect(ball.y).toBeCloseTo(0.39, 5)
    }
  })

  it('holds the end pose of a one-shot held past its end (no wrap to frame 0)', () => {
    const { an, rig } = setup()
    const act: Action = { ...NONE, kind: 'closeout', variant: '', start: 0, end: 100 }
    let now = 0
    for (let i = 0; i < 20; i++) { an.update(inp({ action: act, dt: 0.1, now })); now += 0.1 }
    an.update(inp({ action: act, dt: 0, now }))
    // closeout ends in a 65 deg knee bend (x = sin 32.5 = .54); frame 0 is 50 deg (.42)
    expect(rig.bones.LegL.quaternion.x).toBeGreaterThan(0.52)
  })

  it('captures the dribble release from the socket when the first frame is past the contact window', () => {
    const { an } = setup()
    an.update(inp({ dt: 1, upper: 'dribble', dribble: { phase: 0.25, hand: 'R' } }))
    const ball = an.dribbleBall()!, sock = an.socket('R')
    expect(ball.length()).toBeGreaterThan(0.5) // not a path drawn from the origin
    expect(ball.y).toBeGreaterThan(0.39)
    expect(ball.y).toBeLessThan(sock.y)
  })

  it('keeps ball/IK alive while the dribble mode fades out', () => {
    const { an } = setup()
    an.update(inp({ dt: 1, upper: 'dribble', dribble: { phase: 0.95, hand: 'R' } }))
    an.update(inp({ dt: 0.05, upper: 'armSwing' }))
    expect(an.dribbleBall()).not.toBeNull()
  })
})
