import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import type { PlayerInfo } from '../../engine/types'
import { BONES, buildRig } from './rig'
import { buildLibrary } from './clips'
import { buildBody, buildBodyGeometry, loftParts, shapeOf, SOCK_V } from './body'

const base = SAMPLE_TEAMS[0].players[4]
const colors = { primary: '#1d4ed8', secondary: '#f59e0b' }
const infos: [string, PlayerInfo][] = [
  ['sample', base],
  ['small', { ...base, heightIn: 72, weightLb: 160, wingspanIn: 76 }],
  ['big', { ...base, heightIn: 88, weightLb: 290, wingspanIn: 94 }],
]
const skin = new THREE.MeshStandardMaterial()

const rad = THREE.MathUtils.degToRad
type Apply = (rig: ReturnType<typeof buildRig>) => void
/** A clip sampled at one of its markers, driven through a real AnimationMixer. */
const clipAt = (name: string, marker: string): Apply => (rig) => {
  const e = buildLibrary(rig.H).get(name)!
  const mixer = new THREE.AnimationMixer(rig.root)
  mixer.clipAction(e.full).play()
  mixer.setTime(e.def.markers![marker])
}
const poses = (): [string, Apply][] => [
  ['knee 120 + elbow -140 + shoulder -170', (r) => { r.bones.LegL.rotation.x = rad(120); r.bones.ForeArmR.rotation.x = rad(-140); r.bones.UpperArmL.rotation.x = rad(-170) }],
  ['hip flexion -100', (r) => { r.bones.UpLegL.rotation.x = rad(-100) }],
  ['shoulder abduction 150', (r) => { r.bones.UpperArmL.rotation.z = rad(150) }],
  ['set @release', clipAt('set', 'release')],
  ['tomahawk @contact', clipAt('tomahawk', 'contact')],
  ['reboundJump @jump', clipAt('reboundJump', 'jump')],
]

function make(info: PlayerInfo) {
  const rig = buildRig(info, colors)
  rig.root.updateMatrixWorld(true)
  const mesh = buildBody(rig.bones, shapeOf(info), skin)
  return { rig, mesh, H: rig.H }
}

describe.each(infos)('body (%s)', (_name, info) => {
  const { mesh, H } = make(info)
  const POSES = poses()
  const geo = mesh.geometry
  const pos = geo.getAttribute('position')

  it('skins every vertex', () => {
    const w = geo.getAttribute('skinWeight'), idx = geo.getAttribute('skinIndex')
    for (let i = 0; i < pos.count; i++) {
      const s = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)
      expect(Math.abs(s - 1)).toBeLessThan(1e-4)
      for (const a of [pos.getX(i), pos.getY(i), pos.getZ(i), w.getX(i), idx.getX(i)]) expect(Number.isFinite(a)).toBe(true)
      for (const k of [idx.getX(i), idx.getY(i), idx.getZ(i), idx.getW(i)]) expect(k).toBeLessThan(mesh.skeleton.bones.length)
    }
  })

  it('binds all 21 bones', () => {
    const names = mesh.skeleton.bones.map((b) => b.name)
    for (const b of BONES) expect(names).toContain(b)
  })

  it('stands at height', () => {
    mesh.computeBoundingBox()
    const box = mesh.boundingBox!
    expect(box.max.y).toBeGreaterThan(0.8 * H); expect(box.max.y).toBeLessThan(0.92 * H)
    expect(box.min.y).toBeGreaterThanOrEqual(0.03 * H)
  })

  describe.each(POSES)('pose %s', (_p, apply) => {
    it('bends without tearing or collapsing', () => {
      const { rig, mesh } = make(info) // fresh rig per pose
      const g = mesh.geometry, p = g.getAttribute('position'), index = g.index!
      const rest = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i))
      const joints = (['ForeArmL', 'ForeArmR', 'LegL', 'LegR'] as const).map((n) => ({ n, rest: rig.bones[n].getWorldPosition(new THREE.Vector3()) }))
      apply(rig)
      rig.root.updateMatrixWorld(true)
      const posed = rest.map((_, i) => mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(p, i)))
      expect(posed.some((q, i) => q.distanceTo(rest[i]) > 0.1)).toBe(true) // the pose really moved the body
      let lo = Infinity, hi = 0
      for (let t = 0; t < index.count; t += 3) {
        for (let e = 0; e < 3; e++) {
          const a = index.getX(t + e), b = index.getX(t + ((e + 1) % 3))
          const r = rest[a].distanceTo(rest[b])
          if (r < 1e-6) continue
          const q = posed[a].distanceTo(posed[b]) / r
          lo = Math.min(lo, q); hi = Math.max(hi, q)
        }
      }
      expect(hi).toBeLessThan(2.0); expect(lo).toBeGreaterThan(0.2)
      // joint rings keep their girth: elbow and knee rings stay >= half their rest radius from the (posed) joint
      const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight')
      for (const j of joints) {
        const bi = BONES.indexOf(j.n), posedJoint = rig.bones[j.n].getWorldPosition(new THREE.Vector3())
        let rr = 0, pr = 0, n = 0
        for (let i = 0; i < p.count; i++) {
          if (Math.abs(rest[i].y - j.rest.y) > 0.012 * H) continue
          if (![0, 1, 2, 3].some((k) => si.getComponent(i, k) === bi && sw.getComponent(i, k) > 0)) continue
          rr = Math.max(rr, rest[i].distanceTo(j.rest)); pr = Math.max(pr, posed[i].distanceTo(posedJoint)); n++
        }
        expect(n).toBeGreaterThan(0)
        expect(pr).toBeGreaterThanOrEqual(0.5 * rr)
      }
    })
  })

  it('stays within the triangle budget', () => {
    expect(geo.index!.count / 3).toBeLessThanOrEqual(8000)
  })
})

describe('body determinism', () => {
  it('builds equal positions twice', () => {
    const a = buildBodyGeometry(make(base).rig.bones, shapeOf(base)), b = buildBodyGeometry(make(base).rig.bones, shapeOf(base))
    for (const k of ['position', 'skinIndex', 'skinWeight']) expect(Array.from(a.getAttribute(k).array)).toEqual(Array.from(b.getAttribute(k).array))
  })
})

describe('skin uv', () => {
  it('only leg vertices map into the sock band', () => {
    const { rig } = make(base)
    const shape = shapeOf(base)
    for (const [parts, legs] of [[['torso', 'neck', 'armL', 'armR'], false], [['legL', 'legR'], true]] as const) {
      const g = buildBodyGeometry(rig.bones, shape)
      const only = loftParts(rig.bones, shape, [...parts], () => 1)
      const n = only.getAttribute('position').count, uv = g.getAttribute('uv')
      // body vertices are emitted in BODY_PARTS order: torso, neck, armL, armR, legL, legR
      const [from, to] = legs ? [uv.count - n, uv.count] : [0, n]
      let inBand = 0
      for (let i = from; i < to; i++) if (uv.getY(i) >= SOCK_V) inBand++
      if (legs) expect(inBand).toBeGreaterThan(0); else expect(inBand).toBe(0)
    }
  })
})
