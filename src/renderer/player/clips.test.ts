import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { TIMING } from '../../engine/timing'
import { actionDefs } from './clipDefs/actions'
import { baseDefs } from './clipDefs/base'
import { bake, buildLibrary, mirror, split, type ClipDef } from './clips'

const H = SAMPLE_TEAMS[0].players[4].heightIn / 12

describe('clips', () => {
  it('bakes a periodic two-key loop', () => {
    const def: ClipDef = { name: 't', duration: 1, loop: true, keys: [[0, { Spine: [0, 0, 0] }], [0.5, { Spine: [30, 10, 5] }]] }
    const tr = bake(def, H).tracks[0]
    const v = Array.from(tr.values), n = tr.times.length
    expect(tr.times[n - 1]).toBe(1)
    expect(v.slice(-4)).toEqual(v.slice(0, 4))
    expect(Math.abs(v[4 * 15])).toBeGreaterThan(0.1) // swings out mid-cycle
  })

  it('gives no track to absent bones and offsets hips from rest', () => {
    const clip = bake({ name: 't', duration: 1, loop: false, keys: [[0, { hipsY: -0.1 }], [1, { hipsY: -0.1, hipsZ: 0.02 }]] }, H)
    expect(clip.tracks.map((t) => t.name)).toEqual(['Hips.position'])
    expect(clip.tracks[0].values[1]).toBeCloseTo(0.43 * H)
    expect(clip.tracks[0].values[2 + 3 * 30]).toBeCloseTo(0.02 * H)
  })

  it('mirror is an involution and swaps sides', () => {
    for (const def of baseDefs) expect(mirror(mirror(def))).toEqual(def)
    const m = mirror({ name: 'x', duration: 1, loop: true, keys: [[0, { UpperArmL: [-20, 5, 12] }]] })
    expect(m.keys[0][1]).toEqual({ UpperArmR: [-20, -5, -12] })
  })

  it('split partitions the tracks', () => {
    for (const { full, lower, upper } of buildLibrary(H).values()) {
      const l = lower.tracks.map((t) => t.name), u = upper.tracks.map((t) => t.name)
      expect(l.filter((n) => u.includes(n))).toEqual([])
      expect([...l, ...u].sort()).toEqual(full.tracks.map((t) => t.name).sort())
    }
  })

  it('base defs: markers inside duration, mirrors present, closeout uses TIMING', () => {
    for (const d of baseDefs) for (const t of Object.values(d.markers ?? {})) expect(t).toBeGreaterThanOrEqual(0), expect(t).toBeLessThanOrEqual(d.duration)
    const lib = buildLibrary(H)
    for (const n of ['dribbleR_m', 'slideL_m', 'closeout_m']) expect(lib.has(n)).toBe(true)
    expect(lib.get('closeout')!.full.duration).toBe(TIMING.closeout.dur)
    expect(lib.get('slideL_m')!.full.tracks.find((t) => t.name === 'UpLegR.quaternion')).toBeDefined()
  })

  it('hips track is lower-only and unit quaternions', () => {
    const e = buildLibrary(H).get('jog')!
    expect(e.lower.tracks.some((t) => t.name === 'Hips.position')).toBe(true)
    expect(e.upper.tracks.some((t) => t.name === 'Hips.position')).toBe(false)
    const v = e.full.tracks.find((t) => t instanceof THREE.QuaternionKeyframeTrack)!.values
    expect(Math.hypot(v[0], v[1], v[2], v[3])).toBeCloseTo(1)
  })

  it('action clips: required names, TIMING durations/markers, handed mirrors', () => {
    const lib = buildLibrary(H)
    const want: Record<string, string> = {
      set: 'set', pullup: 'pullup', fadeaway: 'fadeaway', floater: 'floater', hook: 'hook', freeThrow: 'ft',
      fingerRoll: 'fingerRoll', euro: 'euro', reverse: 'reverse', contact: 'contact',
      tomahawk: 'tomahawk', twoHand: 'twoHand', windmill: 'windmill', alleyOop: 'alleyOop',
      chestPass: 'chest', bouncePass: 'bounce', lobPass: 'lob', overheadPass: 'overhead', catchBall: 'catch',
      crossover: 'crossover', betweenLegs: 'betweenLegs', behindBack: 'behindBack', hesitation: 'hesitation', stepbackMove: 'stepbackMove', speedBurst: 'speedBurst',
      contest: 'contest', reboundJump: 'rebound', stumble: 'stumble',
    }
    for (const [clip, key] of Object.entries(want)) {
      const { def } = lib.get(clip)!, { dur, jumpFrac, ...marks } = TIMING[key]
      void jumpFrac
      expect(def.duration).toBe(dur)
      expect(def.markers).toEqual(marks)
      expect(def.keys[0][0]).toBe(0)
      expect(def.keys.at(-1)![0]).toBe(dur)
    }
    for (const n of ['screenSet', 'boxOut']) expect(lib.get(n)!.def).toMatchObject({ duration: 0.8, loop: true })
    for (const n of ['hook', 'tomahawk', 'crossover', 'euro']) expect(lib.has(`${n}_m`)).toBe(true)
    for (const n of ['set', 'twoHand', 'chestPass']) expect(lib.has(`${n}_m`)).toBe(false)
    for (const d of actionDefs) expect(mirror(mirror(d))).toEqual(d)
  })

  it('passes and catch are upper-body only', () => {
    const lib = buildLibrary(H)
    for (const n of ['chestPass', 'bouncePass', 'lobPass', 'overheadPass', 'catchBall']) expect(lib.get(n)!.lower.tracks).toHaveLength(0)
  })

  it('shots crouch on gather and extend at the jump', () => {
    const hipsY = (n: string, t: number) => {
      const tr = buildLibrary(H).get(n)!.full.tracks.find((x) => x.name === 'Hips.position')!
      return tr.values[Math.round(t * 30) * 3 + 1] / H - 0.53
    }
    for (const n of ['set', 'pullup', 'fadeaway']) {
      expect(hipsY(n, 0)).toBeLessThan(-0.07)
      expect(hipsY(n, TIMING[n].jump!)).toBeGreaterThan(-0.03)
    }
  })
})
