import * as THREE from 'three'

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3()
const _u = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion()
const _perp = new THREE.Vector3(), _dir = new THREE.Vector3(), _axis = new THREE.Vector3()
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3()
const _qa = new THREE.Quaternion(), _q0u = new THREE.Quaternion(), _q0m = new THREE.Quaternion()
const _qIKu = new THREE.Quaternion(), _qIKm = new THREE.Quaternion()

/** Rotate `bone` (world space) so its direction to `child` points along `dir`, then write the local quaternion. */
function aim(bone: THREE.Bone, child: THREE.Object3D, dir: THREE.Vector3) {
  bone.updateWorldMatrix(true, true)
  bone.getWorldPosition(_a); child.getWorldPosition(_b)
  _b.sub(_a)
  if (_b.lengthSq() < 1e-12 || dir.lengthSq() < 1e-12) return
  bone.getWorldQuaternion(_q)
  _qa.setFromUnitVectors(_axis.copy(_b).normalize(), _dir.copy(dir).normalize())
  _q.premultiply(_qa)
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
  _q0u.copy(upper.quaternion)
  _q0m.copy(mid.quaternion)
  upper.updateWorldMatrix(true, true)
  const A = upper.getWorldPosition(_a), B = mid.getWorldPosition(_b), C = end.getWorldPosition(_c)
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C)
  const toT = _u.subVectors(target, A)
  const reach = toT.length()
  const d = Math.min(Math.max(reach, 1e-4), l1 + l2)
  if (reach > 1e-6) toT.divideScalar(reach); else toT.set(0, -1, 0)
  // Bend direction: pole component orthogonal to u; fall back to the current bend, then any perpendicular.
  const perp = _perp.subVectors(pole, A)
  perp.addScaledVector(toT, -perp.dot(toT))
  if (perp.lengthSq() < 1e-8) { perp.subVectors(B, A); perp.addScaledVector(toT, -perp.dot(toT)) }
  if (perp.lengthSq() < 1e-8) perp.set(1, 0, 0).addScaledVector(toT, -toT.x)
  if (perp.lengthSq() < 1e-8) perp.set(0, 1, 0).addScaledVector(toT, -toT.y)
  perp.normalize()
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0))
  const P = _p.copy(A).addScaledVector(toT, a).addScaledVector(perp, h)

  aim(upper, mid, _t1.subVectors(P, A))
  upper.updateWorldMatrix(true, true)
  aim(mid, end, _t2.subVectors(target, mid.getWorldPosition(_b)))

  if (weight < 1) {
    // Save the solved pose first: slerpQuaternions(qa, qb, t) writes into `this` before reading `qb`,
    // so passing the bone's own quaternion as `qb` would silently discard the partial weight.
    _qIKu.copy(upper.quaternion); _qIKm.copy(mid.quaternion)
    upper.quaternion.slerpQuaternions(_q0u, _qIKu, weight)
    mid.quaternion.slerpQuaternions(_q0m, _qIKm, weight)
  }
  upper.updateWorldMatrix(false, true)
}
