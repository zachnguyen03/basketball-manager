import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { Action } from '../../engine/types'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { Animator, type AnimInput } from './animator'
import { bake, buildLibrary, split, type ClipDef } from './clips'
import { buildRig, lowestSole } from './rig'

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
    const missing: Action = { ...NONE, kind: 'dunk', variant: 'nonexistent', start: 1, end: 2 }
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

  it('does not accumulate the look-at post-pass on bones the mixer stops writing', () => {
    const { an, rig } = setup()
    const act: Action = { ...NONE, kind: 'closeout', variant: '', start: 0, end: 100 }
    const lookAt = new THREE.Vector3(20, 6, 20)
    let now = 0
    const run = (n: number) => { for (let i = 0; i < n; i++, now += 1 / 60) an.update(inp({ action: act, lookAt, dt: 1 / 60, now })) }
    run(300)
    const settled = rig.bones.Head.quaternion.clone()
    run(300)
    // Without the pre-mixer restore, every frame would multiply another look-at rotation onto the held end pose.
    expect(rig.bones.Head.quaternion.angleTo(settled)).toBeLessThan(1e-3)
  })

  it('time-warps a one-shot so its release marker lands on the engine release tick (scale clamped to .5..2)', () => {
    // pullup markers (TIMING × .9): jump .288, release .576, land .882. Only `release` is scheduled, so it is the next marker from t = 0.
    const clipT = (release: number, until: number) => {
      const { an } = setup()
      const act: Action = { ...NONE, kind: 'shoot', variant: 'pullup', start: 0, end: 1.05, keys: { release }, jumpHeight: 1 }
      let now = 0
      for (let i = 0; i < Math.round(until * 60); i++, now += 1 / 60) an.update(inp({ action: act, now }))
      return (an as unknown as { shots: { t: number }[] }).shots[0].t
    }
    expect(clipT(0.576, 0.576)).toBeCloseTo(0.576, 1)
    expect(clipT(0.81, 0.81)).toBeCloseTo(0.576, 1) // late release: slowed to .71x
    expect(clipT(0.36, 0.36)).toBeCloseTo(0.576, 1) // early release: sped to 1.6x
    expect(clipT(0.2, 0.2)).toBeCloseTo(0.4, 1) // wanted 3.2x, clamped to 2x
    expect(clipT(1.4, 1.0)).toBeCloseTo(0.5, 1) // wanted .46x, clamped to .5x
  })

  it('plays a one-shot at natural speed once its action has ended, instead of racing the next marker', () => {
    const { an } = setup()
    // Release marker sits at .576 s but the action is already over at .3 s: the old code raced at the 2x clamp.
    const act: Action = { ...NONE, kind: 'shoot', variant: 'pullup', start: 0, end: 0.3, keys: { release: 0.5 }, jumpHeight: 1 }
    const shotT = () => (an as unknown as { shots: { t: number }[] }).shots[0].t
    an.update(inp({ action: act, now: 0.3, dt: 0 }))
    const t0 = shotT()
    an.update(inp({ action: act, now: 0.32, dt: 0.02 }))
    expect(shotT() - t0).toBeCloseTo(0.02, 5)
  })

  it('bends the knee instead of letting a foot sink through the floor', () => {
    const rig = buildRig(SAMPLE_TEAMS[0].players[0], { primary: '#00f', secondary: '#ff0' })
    const lib = new Map(buildLibrary(rig.H)) // copy: the cached library must not be mutated
    // Deliberately penetrating pose: hips 4% of H below what straight legs allow (~0.27 ft here).
    const def: ClipDef = { name: 'contest', duration: 1, loop: false, keys: [[0, { hipsY: -0.04 }], [1, { hipsY: -0.04 }]] }
    const full = bake(def, rig.H)
    lib.set('contest', { def, full, ...split(full) })
    const an = new Animator(rig, lib)
    const act: Action = { ...NONE, kind: 'contest', variant: '', start: 0, end: 5 }
    for (let i = 0; i < 20; i++) an.update(inp({ action: act, dt: 0.1, now: i * 0.1 }))
    expect(lowestSole(rig)).toBeGreaterThan(-0.05)
  })
})
