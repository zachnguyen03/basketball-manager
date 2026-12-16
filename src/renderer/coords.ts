import * as THREE from 'three'
import type { Vec2, Vec3 } from '../engine/vec'

/** Engine (x, y, z-up) → three (X = x, Y = z, Z = −y). */
export const toThree = (v: Vec3 | Vec2, z = 0): THREE.Vector3 =>
  new THREE.Vector3(v.x, 'z' in v ? v.z : z, -v.y)

/** Engine facing θ (0 = +x) → model yaw; models face local +Z. */
export const yawOf = (theta: number): number => theta + Math.PI / 2
