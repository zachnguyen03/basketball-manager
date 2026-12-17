import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type HairStyle = 'buzz' | 'afro' | 'bald'
export type Beard = 'none' | 'stubble' | 'short'

/** Deterministic looks from a player id (FNV-1a). */
export function looksOf(id: string): { hair: HairStyle; beard: Beard } {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  h >>>= 0
  const a = h % 10, b = Math.floor(h / 10) % 10
  return { hair: a < 5 ? 'buzz' : a < 8 ? 'afro' : 'bald', beard: b < 4 ? 'none' : b < 7 ? 'stubble' : 'short' }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const bump = (y: number, c: number, w: number) => Math.max(0, 1 - Math.abs(y - c) / w)
const HEAD_R = 0.067 // skull radius / H (1.08x the old 0.062)
const CENTER = 0.058 // skull centre above the Head bone / H

/** Unit-sphere direction -> skull surface point (head units): wider cheekbones, squarer jaw, chin, brow ridge. */
function skull(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const jaw = clamp((-y - 0.1) / 0.5, 0, 1), chin = clamp((-y - 0.6) / 0.4, 0, 1)
  const X = x * 0.86 * (1 + 0.07 * bump(y, -0.2, 0.55) + 0.1 * jaw - 0.35 * chin)
  const Y = y * (1 + (y < 0 ? 0.08 * jaw : 0))
  const Z = z * 0.95 + 0.12 * chin * Math.max(z, 0) + 0.05 * bump(y, 0.15, 0.2) * Math.max(z, 0)
  return out.set(X, Y, Z)
}

/** Sphere conformed to the skull (scale `k`), optionally keeping only triangles whose centroid passes `keep(unit x,y,z)`. */
function shell(R: number, k: number, keep?: (x: number, y: number, z: number) => boolean, wSeg = 20, hSeg = 14): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, wSeg, hSeg)
  const p = g.getAttribute('position'), v = new THREE.Vector3()
  const unit = Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)])
  for (let i = 0; i < p.count; i++) { skull(unit[i][0], unit[i][1], unit[i][2], v); p.setXYZ(i, v.x * R * k, v.y * R * k, v.z * R * k) }
  if (keep) {
    const ix = g.index!, out: number[] = []
    for (let i = 0; i < ix.count; i += 3) {
      const [a, b, c] = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)]
      if (keep((unit[a][0] + unit[b][0] + unit[c][0]) / 3, (unit[a][1] + unit[b][1] + unit[c][1]) / 3, (unit[a][2] + unit[b][2] + unit[c][2]) / 3)) out.push(a, b, c)
    }
    g.setIndex(out)
  }
  g.computeVertexNormals()
  return g
}

function place(geo: THREE.BufferGeometry, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1], rx = 0, rz = 0): THREE.BufferGeometry {
  return geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(...scale)))
}

export function buildHead(
  head: THREE.Bone, H: number, skinHex: string, looks: { hair: HairStyle; beard: Beard },
): { group: THREE.Group; dispose(): void } {
  const R = HEAD_R * H
  const skinC = new THREE.Color(skinHex)
  const hairC = skinC.clone().multiplyScalar(0.18)
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = []
  const mat = (c: THREE.Color, roughness = 0.75) => { const m = new THREE.MeshStandardMaterial({ color: c, roughness, metalness: 0 }); mats.push(m); return m }
  const group = new THREE.Group(); group.name = 'HeadGroup'; group.position.y = CENTER * H
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => {
    geos.push(geo); const o = new THREE.Mesh(geo, m); o.castShadow = true; group.add(o)
  }
  /** Point on the skull surface in the direction (x,y,z), pushed `d` (x R) outward. */
  const surf = (x: number, y: number, z: number, d = 0): [number, number, number] => {
    const l = Math.hypot(x, y, z), v = skull(x / l, y / l, z / l)
    return [v.x * R * (1 + d), v.y * R * (1 + d), v.z * R * (1 + d)]
  }
  const ball = (r: number, w = 8, h = 6) => new THREE.SphereGeometry(r, w, h)

  // skin: skull + ears + nose
  const skinGeos = [
    shell(R, 1),
    ...[1, -1].map((s) => place(ball(0.2 * R, 8, 6), surf(s * 1, -0.05, 0.05, 0.04), [0.35, 1.2, 0.8])),
    place(new THREE.ConeGeometry(0.2 * R, 0.5 * R, 4, 1), surf(0, -0.1, 1, 0.12), [1, 1, 1], Math.PI / 2 + 0.25),
  ]
  add(mergeGeometries(skinGeos.map((g) => g.index ? g.toNonIndexed() : g))!, mat(skinC))
  skinGeos.forEach((g) => g.dispose())

  // face: flat dark eyes, brows, mouth
  const dark = mat(new THREE.Color('#1a1210'), 0.4)
  const face: THREE.BufferGeometry[] = []
  for (const s of [1, -1]) {
    face.push(place(ball(0.1 * R), surf(s * 0.38, 0.12, 0.92, -0.01), [1, 0.8, 0.4]))
    face.push(place(new THREE.BoxGeometry(0.34 * R, 0.07 * R, 0.08 * R), surf(s * 0.4, 0.3, 0.9, 0.0), [1, 1, 1], -0.2, s * -0.18))
  }
  face.push(place(new THREE.BoxGeometry(0.3 * R, 0.04 * R, 0.05 * R), surf(0, -0.42, 0.9, 0.0)))
  add(mergeGeometries(face.map((g) => g.toNonIndexed()))!, dark)
  face.forEach((g) => g.dispose())

  // hair
  const hairM = mat(hairC, 0.9)
  if (looks.hair === 'buzz') add(shell(R, 1.035, (x, y, z) => y > Math.max(-0.3, -0.1 + 0.45 * z) && !(z > 0.5 && y < 0.38)), hairM)
  else if (looks.hair === 'afro') {
    const a = new THREE.SphereGeometry(1.15 * R, 18, 12)
    const p = a.getAttribute('position'), ix = a.index!, out: number[] = []
    const ok = (i: number) => { const y = p.getY(i) / (1.15 * R), z = p.getZ(i) / (1.15 * R); return y > 0.1 + 0.3 * Math.max(z, 0) }
    for (let i = 0; i < ix.count; i += 3) if ([0, 1, 2].every((k) => ok(ix.getX(i + k)))) out.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2))
    a.setIndex(out); place(a, [0, 0.008 * H, -0.004 * H], [1, 1, 1])
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 0.96)
    a.computeVertexNormals(); add(a, hairM)
  }

  // beard
  if (looks.beard === 'stubble') add(shell(R, 1.012, (x, y, z) => y < -0.18 && y > -0.95 && z > -0.1 && !(y > -0.4 && y < -0.3 && Math.abs(x) < 0.3)), mat(skinC.clone().lerp(hairC, 0.55), 0.9))
  else if (looks.beard === 'short') {
    const bm = mat(hairC, 0.9)
    add(shell(R, 1.05, (x, y, z) => y < -0.12 && z > -0.2 && !(y > -0.5 && y < -0.25 && Math.abs(x) < 0.3 && z > 0.5)), bm)
    add(place(new THREE.BoxGeometry(0.46 * R, 0.09 * R, 0.1 * R), surf(0, -0.3, 0.97, 0.05)), bm)
  }

  head.add(group)
  return {
    group,
    dispose: () => { group.removeFromParent(); geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()) },
  }
}

/** Mitten + thumb in the Hand bone frame (hangs down -y); thin along the palm axis, palm toward the ball socket (-x for L, +x for R). */
export function buildHand(hand: THREE.Bone, armLen: number, H: number, g: number, skin: THREE.Material, side: 'L' | 'R'): THREE.Mesh {
  const px = side === 'L' ? -1 : 1 // palm side
  const L = 0.25 * armLen, w = 0.019 * H * Math.sqrt(g), t = 0.011 * H * Math.sqrt(g)
  const palm = new THREE.SphereGeometry(1, 12, 8)
  place(palm, [0, -0.46 * L, 0], [t, 0.52 * L, w])
  const thumb = place(new THREE.CapsuleGeometry(0.007 * H, 0.03 * H, 3, 6), [px * t * 0.4, -0.3 * L, 0.9 * w], [1, 1, 1], -0.3)
  const geo = mergeGeometries([palm, thumb])!
  palm.dispose(); thumb.dispose()
  const m = new THREE.Mesh(geo, skin); m.name = `Hand${side}Mesh`; m.castShadow = true
  hand.add(m)
  return m
}
