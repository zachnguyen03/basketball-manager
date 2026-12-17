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
const HEAD_R = 0.075 // skull radius / H: stylized, ~1.2x a real head (head.test caps the tallest hair+beard at 0.175H)
const CENTER = 0.061 // skull centre above the Head bone / H

/** Unit-sphere direction -> skull surface point (head units): wider cheekbones, squarer jaw, chin, brow ridge. */
function skull(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const jaw = clamp((-y - 0.1) / 0.5, 0, 1), chin = clamp((-y - 0.6) / 0.4, 0, 1)
  const X = x * 0.86 * (1 + 0.07 * bump(y, -0.2, 0.55) + 0.1 * jaw - 0.35 * chin)
  const Y = y * (1 + (y < 0 ? 0.08 * jaw : 0))
  const Z = z * 0.95 + 0.12 * chin * Math.max(z, 0) + 0.05 * bump(y, 0.15, 0.2) * Math.max(z, 0)
  return out.set(X, Y, Z)
}

/**
 * Sphere conformed to the skull. `k` scales it; a function `k(x, y, z)` of the unit direction gives a per-vertex scale: a hair/beard
 * shell rises just above the skin inside its region and sinks below it outside, so the visible edge is the smooth skin intersection.
 * Triangles with every vertex at or under the skin are dropped.
 */
function shell(R: number, k: number | ((x: number, y: number, z: number) => number), wSeg = 20, hSeg = 14): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, wSeg, hSeg)
  const p = g.getAttribute('position'), v = new THREE.Vector3()
  const ks: number[] = []
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)], kk = typeof k === 'number' ? k : k(x, y, z)
    ks.push(kk); skull(x, y, z, v); p.setXYZ(i, v.x * R * kk, v.y * R * kk, v.z * R * kk)
  }
  if (typeof k !== 'number') {
    const ix = g.index!, out: number[] = []
    for (let i = 0; i < ix.count; i += 3) if ([0, 1, 2].some((j) => ks[ix.getX(i + j)] > 1)) out.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2))
    g.setIndex(out)
  }
  g.computeVertexNormals()
  return g
}

/** Shell scale from a signed region margin `s` (> 0 inside): `lift` above the skin inside, the same below it outside. */
const rise = (s: number, lift: number) => 1 + lift * clamp(s / 0.12, -1, 1)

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
    place(ball(0.16 * R, 8, 6), surf(0, -0.15, 1, 0.03), [1.15, 0.9, 0.85]),
    place(ball(0.09 * R, 6, 4), surf(0, 0.0, 1, 0.02), [1, 2, 1]), // bridge
  ]
  add(mergeGeometries(skinGeos.map((g) => g.index ? g.toNonIndexed() : g))!, mat(skinC))
  skinGeos.forEach((g) => g.dispose())

  // face: white eyes with dark irises, heavy brows, lips
  const dark = mat(new THREE.Color('#1a1210'), 0.4), white = mat(new THREE.Color('#f2ede6'), 0.5)
  const face: THREE.BufferGeometry[] = [], eyes: THREE.BufferGeometry[] = []
  for (const s of [1, -1]) {
    eyes.push(place(ball(0.14 * R), surf(s * 0.36, 0.1, 0.93, -0.06), [1.2, 0.68, 0.4]))
    face.push(place(ball(0.08 * R), surf(s * 0.35, 0.1, 0.94, 0.0), [1, 1, 0.5]))
    face.push(place(new THREE.BoxGeometry(0.38 * R, 0.08 * R, 0.08 * R), surf(s * 0.38, 0.28, 0.9, -0.015), [1, 1, 1], -0.2, s * -0.1))
  }
  add(mergeGeometries(eyes.map((g) => g.toNonIndexed()))!, white)
  add(mergeGeometries(face.map((g) => g.toNonIndexed()))!, dark)
  face.forEach((g) => g.dispose()); eyes.forEach((g) => g.dispose())
  add(place(new THREE.CapsuleGeometry(0.07 * R, 0.22 * R, 2, 6), surf(0, -0.44, 0.92, 0.0), [1, 1, 0.6], 0, Math.PI / 2), mat(skinC.clone().multiplyScalar(0.62)))

  // hair: buzz cap hugging the skull, hairline smooth (see shell)
  const hairM = mat(hairC, 0.9)
  if (looks.hair === 'buzz') add(shell(R, (x, y, z) => rise(Math.min(y - Math.max(-0.3, -0.1 + 0.45 * z), Math.max(0.5 - z, y - 0.38)), 0.03)), hairM)
  else if (looks.hair === 'afro') {
    const a = new THREE.SphereGeometry(1.1 * R, 18, 12)
    const p = a.getAttribute('position'), ix = a.index!, out: number[] = []
    const ok = (i: number) => { const y = p.getY(i) / (1.1 * R), z = p.getZ(i) / (1.1 * R); return y > 0.1 + 0.3 * Math.max(z, 0) }
    for (let i = 0; i < ix.count; i += 3) if ([0, 1, 2].every((k) => ok(ix.getX(i + k)))) out.push(ix.getX(i), ix.getX(i + 1), ix.getX(i + 2))
    a.setIndex(out); place(a, [0, 0.006 * H, -0.004 * H], [1, 1, 1])
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * 0.96)
    a.computeVertexNormals(); add(a, hairM)
  }

  // beard: jaw line from ear to ear, mouth left open; short adds a moustache
  const mouth = (x: number, y: number, z: number) => Math.max(-0.52 - y, y + 0.3, Math.abs(x) - 0.3, 0.5 - z)
  if (looks.beard === 'stubble') add(shell(R, (x, y, z) => rise(Math.min(-0.18 - y, y + 0.95, z + 0.1, mouth(x, y, z)), 0.012)), mat(skinC.clone().lerp(hairC, 0.55), 0.9))
  else if (looks.beard === 'short') {
    const bm = mat(hairC, 0.9)
    add(shell(R, (x, y, z) => rise(Math.min(-0.12 - y, z + 0.2, mouth(x, y, z)), 0.06)), bm)
    add(place(new THREE.BoxGeometry(0.5 * R, 0.1 * R, 0.1 * R), surf(0, -0.3, 0.97, 0.05)), bm)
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
  const L = 0.25 * armLen, w = 0.027 * H * Math.sqrt(g), t = 0.014 * H * Math.sqrt(g)
  // broad palm, a slimmer finger block curled a little toward the palm, and a thumb angled forward off the palm side
  const palm = place(new THREE.SphereGeometry(1, 12, 8), [0, -0.36 * L, 0], [t, 0.36 * L, w])
  const fingers = place(new THREE.SphereGeometry(1, 10, 6), [px * 0.3 * t, -0.74 * L, 0], [0.8 * t, 0.32 * L, 0.95 * w])
  const thumb = place(new THREE.CapsuleGeometry(0.0095 * H, 0.032 * H, 3, 6), [px * 0.7 * t, -0.36 * L, 1.0 * w], [1, 1, 1], -0.6)
  const parts = [palm, fingers, thumb]
  const geo = mergeGeometries(parts)!
  parts.forEach((p) => p.dispose())
  const m = new THREE.Mesh(geo, skin); m.name = `Hand${side}Mesh`; m.castShadow = true
  hand.add(m)
  return m
}
