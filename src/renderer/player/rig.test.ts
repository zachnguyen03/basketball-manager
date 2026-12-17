import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { BONES, LOWER, UPPER, buildRig } from './rig'

const info = SAMPLE_TEAMS[0].players[4]
const colors = { primary: '#1d4ed8', secondary: '#f59e0b' }

describe('buildRig', () => {
  const rig = buildRig(info, colors)
  rig.root.updateMatrixWorld(true)

  it('names every bone uniquely and splits lower/upper', () => {
    const names: string[] = []
    rig.root.traverse((o) => { if (o.name) names.push(o.name) })
    expect(new Set(names).size).toBe(names.length)
    for (const b of BONES) expect(rig.bones[b].name).toBe(b)
    expect(LOWER.length + UPPER.length).toBe(BONES.length)
  })

  it('stands on the floor with head at about its height', () => {
    const box = new THREE.Box3().setFromObject(rig.root)
    expect(box.min.y).toBeCloseTo(0, 2)
    expect(box.max.y).toBeGreaterThan(rig.H * 0.97)
    expect(box.max.y).toBeLessThan(rig.H * 1.03)
  })

  it('places sockets inside the palm side of each hand', () => {
    const l = rig.sockets.L.getWorldPosition(new THREE.Vector3()), r = rig.sockets.R.getWorldPosition(new THREE.Vector3())
    expect(l.x).toBeGreaterThan(0); expect(r.x).toBeLessThan(0)
    const hl = rig.bones.HandL.getWorldPosition(new THREE.Vector3())
    expect(l.x).toBeLessThan(hl.x) // offset toward the body
  })

  it('stays within the triangle budget', () => {
    let n = 0
    rig.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) n += (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3 })
    expect(n).toBeLessThanOrEqual(12000)
  })

  it('body, jersey and shorts share one skeleton and bind matrix', () => {
    const get = (n: string) => rig.root.getObjectByName(n) as THREE.SkinnedMesh
    const [b, j, s] = [get('Body'), get('Jersey'), get('Shorts')]
    expect(j.skeleton).toBe(b.skeleton); expect(s.skeleton).toBe(b.skeleton)
    expect(j.bindMatrix.equals(b.bindMatrix)).toBe(true); expect(s.bindMatrix.equals(b.bindMatrix)).toBe(true)
  })
})

describe('click proxy', () => {
  it('skinned meshes do not raycast; the torso proxy does', () => {
    const r = buildRig(info, colors); r.root.position.set(0, 0, 0); r.root.updateMatrixWorld(true)
    const rc = new THREE.Raycaster(new THREE.Vector3(0, r.H * 0.65, 5), new THREE.Vector3(0, 0, -1))
    const hits = rc.intersectObject(r.root, true)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((h) => h.object.name === 'ClickProxy')).toBe(true)
    r.dispose()
  })
})

describe('buildRig dispose', () => {
  it('dispose frees everything', () => {
    const r = buildRig(info, colors)
    const geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>()
    r.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { geos.add(m.geometry); [m.material].flat().forEach((x) => mats.add(x)) } })
    const gs = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose'), ms = vi.spyOn(THREE.Material.prototype, 'dispose'), ss = vi.spyOn(THREE.Skeleton.prototype, 'dispose')
    const skel = (r.root.getObjectByName('Body') as THREE.SkinnedMesh).skeleton
    r.dispose()
    const gd = new Set(gs.mock.contexts), md = new Set(ms.mock.contexts)
    const sd = new Set(ss.mock.contexts)
    gs.mockRestore(); ms.mockRestore(); ss.mockRestore()
    expect(sd.has(skel)).toBe(true)
    expect(geos.size).toBeGreaterThan(10)
    for (const g of geos) expect(gd.has(g)).toBe(true)
    for (const m of mats) expect(md.has(m)).toBe(true)
  })
})
