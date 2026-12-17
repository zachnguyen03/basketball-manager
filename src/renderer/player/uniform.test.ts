import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import type { PlayerInfo } from '../../engine/types'
import { buildRig, BONES, lowestSole } from './rig'
import { buildBody, loftParts, shapeOf } from './body'
import { buildUniform, skinTexture } from './uniform'

const base = SAMPLE_TEAMS[0].players[4]
const colors = { primary: '#1d4ed8', secondary: '#f59e0b' }
const infos: [string, PlayerInfo][] = [
  ['sample', base],
  ['small', { ...base, heightIn: 72, weightLb: 160, wingspanIn: 76 }],
  ['big', { ...base, heightIn: 88, weightLb: 290, wingspanIn: 94 }],
]

function make(info: PlayerInfo) {
  const rig = buildRig(info, colors)
  rig.root.updateMatrixWorld(true)
  const shape = shapeOf(info)
  const body = buildBody(rig.bones, shape, new THREE.MeshStandardMaterial())
  const uniform = buildUniform(rig.bones, body.skeleton, shape, info, colors)
  rig.root.updateMatrixWorld(true)
  return { rig, shape, body, uniform, H: rig.H }
}

const tris = (m: THREE.Mesh) => (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3
const boxMin = (ms: THREE.Mesh[]) => Math.min(...ms.map((m) => new THREE.Box3().setFromObject(m).min.y))
const boxMax = (ms: THREE.Mesh[]) => Math.max(...ms.map((m) => new THREE.Box3().setFromObject(m).max.y))

describe.each(infos)('uniform (%s)', (_n, info) => {
  const { rig, shape, uniform, H } = make(info)

  it('jersey keeps triangles over the shoulder straps (front and back, both sides)', () => {
    const uv = uniform.jersey.geometry.getAttribute('uv'), ix = uniform.jersey.geometry.index!
    for (const c of [0, 0.5]) for (const sgn of [1, -1]) {
      let n = 0
      for (let i = 0; i < ix.count; i += 3) {
        let u = 0, v = 0
        for (let k = 0; k < 3; k++) { u += uv.getX(ix.getX(i + k)) / 3; v += uv.getY(ix.getX(i + k)) / 3 }
        const d = sgn * (((u - c + 1.5) % 1) - 0.5)
        if (d > 0.07 && d < 0.115 && v > 0.95) n++
      }
      expect(n).toBeGreaterThan(0)
    }
  })

  it('jersey covers torso, not arms', () => {
    const g = uniform.jersey.geometry
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight')
    const used = new Set<string>()
    for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0) used.add(BONES[si.getComponent(i, k)])
    expect(used.has('Spine') && used.has('Chest')).toBe(true)
    for (const b of used) expect(b).not.toMatch(/ForeArm|Hand/)
  })

  it('shorts end above the knee joint', () => {
    const knee = rig.root.worldToLocal(rig.bones.LegL.getWorldPosition(new THREE.Vector3())).y
    const p = uniform.shorts.geometry.getAttribute('position')
    let low = Infinity
    for (let i = 0; i < p.count; i++) low = Math.min(low, p.getY(i))
    expect(low).toBeGreaterThan(knee - 0.02 * H)
    expect(low - knee).toBeLessThanOrEqual(0.08 * H)
  })

  it('shell outside body', () => {
    const body = loftParts(rig.bones, shape, ['torso'], () => 1).getAttribute('position')
    const byU = new Map<string, [number, number][]>()
    const bu = loftParts(rig.bones, shape, ['torso'], () => 1).getAttribute('uv')
    for (let i = 0; i < body.count; i++) {
      const k = bu.getX(i).toFixed(4)
      byU.set(k, [...(byU.get(k) ?? []), [body.getY(i), Math.hypot(body.getX(i), body.getZ(i))]])
    }
    const jp = uniform.jersey.geometry.getAttribute('position'), ju = uniform.jersey.geometry.getAttribute('uv')
    const step = Math.max(1, Math.floor(jp.count / 200))
    let n = 0
    for (let i = 0; i < jp.count; i += step, n++) {
      const r = Math.hypot(jp.getX(i), jp.getZ(i))
      if (r < 1e-4) continue // dome apex
      const [, rb] = byU.get(ju.getX(i).toFixed(4))!.reduce((a, b) => (Math.abs(b[0] - jp.getY(i)) < Math.abs(a[0] - jp.getY(i)) ? b : a))
      expect(r - rb).toBeGreaterThanOrEqual(0.008 * H)
    }
    expect(n).toBeGreaterThanOrEqual(150)
  })

  it('shoes reach the floor and the collar is high', () => {
    for (const s of ['L', 'R'] as const) {
      expect(boxMin(uniform.shoes[s])).toBeCloseTo(0, 2)
      expect(boxMax(uniform.shoes[s])).toBeGreaterThanOrEqual(0.07 * H - 1e-4)
    }
  })

  it('jersey + shorts + shoes stay within the triangle budget', () => {
    const n = tris(uniform.jersey) + tris(uniform.shorts) + [...uniform.shoes.L, ...uniform.shoes.R].reduce((a, m) => a + tris(m), 0)
    expect(n).toBeLessThanOrEqual(4000)
  })

  it('atlas v stays within [0, 1]', () => {
    for (const m of [uniform.jersey, uniform.shorts]) {
      const uv = m.geometry.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) { expect(uv.getY(i)).toBeGreaterThanOrEqual(0); expect(uv.getY(i)).toBeLessThanOrEqual(1) }
    }
  })

  it('jersey and shorts skin weights sum to 1', () => {
    for (const m of [uniform.jersey, uniform.shorts]) {
      const sw = m.geometry.getAttribute('skinWeight')
      for (let i = 0; i < sw.count; i++) expect(Math.abs(sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i) - 1)).toBeLessThan(1e-4)
    }
  })

  it('lowest sole touches the floor at rest', () => {
    const r = buildRig(info, colors)
    r.root.updateMatrixWorld(true)
    expect(Math.abs(lowestSole(r))).toBeLessThan(1e-3)
  })

  it('dispose is safe', () => { expect(() => uniform.dispose()).not.toThrow() })
})

describe('textures without DOM', () => {
  it('skinTexture is null', () => { expect(skinTexture('#d9a37e')).toBeNull() })
  it('shell materials carry the primary colour and no map', () => {
    const { uniform } = make(base)
    const m = uniform.jersey.material as THREE.MeshStandardMaterial
    expect(m.map).toBeNull()
    expect(m.color.getHexString()).toBe('1d4ed8')
  })
})
