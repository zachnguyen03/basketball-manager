import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { SAMPLE_TEAMS } from '../../data/sampleTeams'
import { buildRig } from './rig'
import { buildHead, looksOf, type HairStyle } from './head'

const info = SAMPLE_TEAMS[0].players[4]
const colors = { primary: '#1d4ed8', secondary: '#f59e0b' }

describe('looksOf', () => {
  it('deterministic and varied', () => {
    const ps = SAMPLE_TEAMS.flatMap((t) => t.players)
    expect(ps.length).toBe(10)
    for (const p of ps) expect(looksOf(p.id)).toEqual(looksOf(p.id))
    expect(new Set(ps.map((p) => looksOf(p.id).hair)).size).toBeGreaterThanOrEqual(2)
  })
})

describe('head', () => {
  it('head scale: 0.13H-0.175H tall, top at H +-3%', () => {
    const rig = buildRig(info, colors)
    for (const hair of ['buzz', 'afro', 'bald'] as HairStyle[]) for (const beard of ['none', 'short'] as const) {
      const h = buildHead(rig.bones.Head, rig.H, '#8d5524', { hair, beard })
      rig.root.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(h.group)
      expect(box.max.y - box.min.y).toBeGreaterThanOrEqual(0.13 * rig.H)
      expect(box.max.y - box.min.y).toBeLessThanOrEqual(0.175 * rig.H)
      expect(Math.abs(box.max.y - rig.H)).toBeLessThanOrEqual(0.03 * rig.H)
      h.dispose()
    }
  })

  it('hand does not cover the ball socket', () => {
    const rig = buildRig(info, colors)
    rig.root.updateMatrixWorld(true)
    for (const s of ['L', 'R'] as const) {
      const hand = rig.root.getObjectByName(`Hand${s}Mesh`)!
      const box = new THREE.Box3().setFromObject(hand), sock = rig.sockets[s].getWorldPosition(new THREE.Vector3())
      expect(box.containsPoint(sock)).toBe(false)
      if (s === 'L') expect(sock.x).toBeLessThan(box.min.x); else expect(sock.x).toBeGreaterThan(box.max.x)
    }
  })
})
