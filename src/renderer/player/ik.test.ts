import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { solveTwoBone } from './ik'

/** Arm hanging down from origin: upper (0,0,0) → mid (0,-1,0) → end (0,-2,0). */
function chain() {
  const upper = new THREE.Bone(), mid = new THREE.Bone(), end = new THREE.Bone()
  mid.position.set(0, -1, 0); end.position.set(0, -1, 0)
  upper.add(mid); mid.add(end)
  const root = new THREE.Group(); root.add(upper); root.updateMatrixWorld(true)
  return { root, upper, mid, end }
}
const wp = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3())
const POLE = new THREE.Vector3(0, -1, 3)

describe('solveTwoBone', () => {
  it('reaches a reachable target', () => {
    const { root, upper, mid, end } = chain()
    const t = new THREE.Vector3(0.8, -0.9, 0.7)
    solveTwoBone(upper, mid, end, t, POLE, 1)
    root.updateMatrixWorld(true)
    expect(wp(end).distanceTo(t)).toBeLessThan(0.01)
    expect(wp(mid).distanceTo(wp(upper))).toBeCloseTo(1, 5)
  })

  it('bends toward the pole', () => {
    const { root, upper, mid, end } = chain()
    solveTwoBone(upper, mid, end, new THREE.Vector3(0, -1.2, 0.5), POLE, 1)
    root.updateMatrixWorld(true)
    expect(wp(mid).z).toBeGreaterThan(0.3)
  })

  it('straightens toward an unreachable target', () => {
    const { root, upper, mid, end } = chain()
    const t = new THREE.Vector3(5, 3, 0)
    solveTwoBone(upper, mid, end, t, POLE, 1)
    root.updateMatrixWorld(true)
    const a = wp(upper).sub(wp(mid)).angleTo(wp(end).sub(wp(mid)))
    expect(THREE.MathUtils.radToDeg(a)).toBeGreaterThan(179)
    expect(wp(end).normalize().angleTo(t.clone().normalize())).toBeLessThan(0.01)
  })

  it('weight 0 changes nothing', () => {
    const { root, upper, mid, end } = chain()
    const q = [upper, mid, end].map((b) => b.quaternion.clone())
    solveTwoBone(upper, mid, end, new THREE.Vector3(0.8, -0.9, 0.7), POLE, 0)
    root.updateMatrixWorld(true)
    ;[upper, mid, end].forEach((b, i) => expect(b.quaternion.angleTo(q[i])).toBe(0))
  })

  it('blends the solved pose by weight instead of snapping to it', () => {
    const { root, upper, mid, end } = chain()
    const t = new THREE.Vector3(0.8, -0.9, 0.7)
    const u0 = upper.quaternion.clone(), m0 = mid.quaternion.clone()
    solveTwoBone(upper, mid, end, t, POLE, 1)
    const u1 = upper.quaternion.clone(), m1 = mid.quaternion.clone()
    upper.quaternion.copy(u0); mid.quaternion.copy(m0)
    root.updateMatrixWorld(true)
    solveTwoBone(upper, mid, end, t, POLE, 0.5)
    expect(upper.quaternion.angleTo(u0.clone().slerp(u1, 0.5))).toBeLessThan(1e-6)
    expect(mid.quaternion.angleTo(m0.clone().slerp(m1, 0.5))).toBeLessThan(1e-6)
  })
})
