import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import type { PlayerInfo } from '../../engine/types'
import { BONES, buildRig } from './rig'
import { buildBody, buildBodyGeometry, shapeOf } from './body'

const base = SAMPLE_TEAMS[0].players[4]
const colors = { primary: '#1d4ed8', secondary: '#f59e0b' }
const infos: [string, PlayerInfo][] = [
  ['sample', base],
  ['small', { ...base, heightIn: 72, weightLb: 160, wingspanIn: 76 }],
  ['big', { ...base, heightIn: 88, weightLb: 290, wingspanIn: 94 }],
]
const skin = new THREE.MeshStandardMaterial()

function make(info: PlayerInfo) {
  const rig = buildRig(info, colors)
  rig.root.updateMatrixWorld(true)
  const mesh = buildBody(rig.bones, shapeOf(info), skin)
  return { rig, mesh, H: rig.H }
}

describe.each(infos)('body (%s)', (_name, info) => {
  const { rig, mesh, H } = make(info)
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

  it('bends without tearing', () => {
    const rest = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i))
    const { LegL, ForeArmR, UpperArmL } = rig.bones
    LegL.rotation.x = THREE.MathUtils.degToRad(120)
    ForeArmR.rotation.x = THREE.MathUtils.degToRad(-140)
    UpperArmL.rotation.x = THREE.MathUtils.degToRad(-170)
    rig.root.updateMatrixWorld(true)
    const posed = rest.map((_, i) => mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i)))
    const index = geo.index!
    let worst = { lo: Infinity, hi: 0 }
    for (let t = 0; t < index.count; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = index.getX(t + e), b = index.getX(t + ((e + 1) % 3))
        const r = rest[a].distanceTo(rest[b])
        if (r < 1e-6) continue
        const q = posed[a].distanceTo(posed[b]) / r
        worst = { lo: Math.min(worst.lo, q), hi: Math.max(worst.hi, q) }
      }
    }
    expect(worst.hi).toBeLessThan(2.0); expect(worst.lo).toBeGreaterThan(0.35)
  })

  it('stays within the triangle budget', () => {
    expect(geo.index!.count / 3).toBeLessThanOrEqual(8000)
  })
})

describe('body determinism', () => {
  it('builds equal positions twice', () => {
    const a = buildBodyGeometry(make(base).rig.bones, shapeOf(base)).getAttribute('position').array
    const b = buildBodyGeometry(make(base).rig.bones, shapeOf(base)).getAttribute('position').array
    expect(Array.from(a)).toEqual(Array.from(b))
  })
})
