import * as THREE from 'three'

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3()
const _u = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion()

/** Rotate `bone` (world space) so its direction to `child` points along `dir`, then write the local quaternion. */
function aim(bone: THREE.Bone, child: THREE.Object3D, dir: THREE.Vector3) {
  bone.updateWorldMatrix(true, true)
  bone.getWorldPosition(_a); child.getWorldPosition(_b)
  _b.sub(_a)
  if (_b.lengthSq() < 1e-12 || dir.lengthSq() < 1e-12) return
  bone.getWorldQuaternion(_q)
  _q.premultiply(new THREE.Quaternion().setFromUnitVectors(_b.normalize(), _p.copy(dir).normalize()))
  if (bone.parent) bone.parent.getWorldQuaternion(_pq); else _pq.identity()
  bone.quaternion.copy(_pq.invert().multiply(_q))
}

/**
 * Analytic two-bone IK in world space (law of cosines). `end` is the effector (child of `mid`, child of `upper`).
 * `pole` is a world-space point the middle joint bends toward. Out-of-reach targets straighten the limb at the target.
 * The solved local rotations are slerped from the current (animated) pose by `weight`.
 */
export function solveTwoBone(upper: THREE.Bone, mid: THREE.Bone, end: THREE.Bone, target: THREE.Vector3, pole: THREE.Vector3, weight: number): void {
  if (weight <= 0) return
  const q0u = upper.quaternion.clone(), q0m = mid.quaternion.clone()
  upper.updateWorldMatrix(true, true)
  const A = upper.getWorldPosition(new THREE.Vector3()), B = mid.getWorldPosition(new THREE.Vector3()), C = end.getWorldPosition(new THREE.Vector3())
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C)
  const toT = new THREE.Vector3().subVectors(target, A)
  const d = Math.min(Math.max(toT.length(), 1e-4), l1 + l2)
  const u = (toT.lengthSq() > 1e-12 ? toT : _u.set(0, -1, 0)).clone().normalize()
  // Bend direction: pole component orthogonal to u; fall back to the current bend, then any perpendicular.
  let perp = new THREE.Vector3().subVectors(pole, A); perp.addScaledVector(u, -perp.dot(u))
  if (perp.lengthSq() < 1e-8) { perp = new THREE.Vector3().subVectors(B, A); perp.addScaledVector(u, -perp.dot(u)) }
  if (perp.lengthSq() < 1e-8) perp = new THREE.Vector3(1, 0, 0).addScaledVector(u, -u.x)
  if (perp.lengthSq() < 1e-8) perp = new THREE.Vector3(0, 1, 0).addScaledVector(u, -u.y)
  perp.normalize()
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0))
  const P = A.clone().addScaledVector(u, a).addScaledVector(perp, h)

  aim(upper, mid, P.sub(A))
  upper.updateWorldMatrix(true, true)
  aim(mid, end, _c.subVectors(target, mid.getWorldPosition(_b)))

  if (weight < 1) {
    upper.quaternion.slerpQuaternions(q0u, upper.quaternion, weight)
    mid.quaternion.slerpQuaternions(q0m, mid.quaternion, weight)
  }
  upper.updateWorldMatrix(false, true)
}
