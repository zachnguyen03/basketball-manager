import { describe, expect, it } from 'vitest'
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
})
