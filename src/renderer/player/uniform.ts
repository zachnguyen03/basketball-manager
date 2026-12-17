import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { PlayerInfo } from '../../engine/types'
import { loftParts, type BodyShape, type BodyPart } from './body'
import type { BoneName } from './rig'

export interface Uniform {
  jersey: THREE.SkinnedMesh
  shorts: THREE.SkinnedMesh
  shoes: { L: THREE.Mesh[]; R: THREE.Mesh[] }
  dispose(): void
}

const SKIN_TEX_SOCK_V = 0.8 // leg-loft v where the white sock starts (mid-shin); v = 1 is the ankle
const GUM = '#c89a5b'
const OFF = 0.01 // jersey/band stand-off from the body ring, x H (radial, on top of the inflate scale)
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const smooth = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t) }

interface Tri { x: number; y: number; z: number; u: number; v: number; vMax: number }

/** Keep triangles whose centroid passes `keep`, dropping unused vertices. */
function cutTris(geo: THREE.BufferGeometry, keep: (t: Tri) => boolean): THREE.BufferGeometry {
  const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), ix = geo.index!
  const remap = new Map<number, number>(), kept: number[] = []
  for (let i = 0; i < ix.count; i += 3) {
    const [a, b, c] = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)]
    const t: Tri = {
      x: (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, y: (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, z: (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3,
      u: (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, v: (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3, vMax: Math.max(uv.getY(a), uv.getY(b), uv.getY(c)),
    }
    if (!keep(t)) continue
    for (const k of [a, b, c]) { if (!remap.has(k)) remap.set(k, remap.size); kept.push(remap.get(k)!) }
  }
  const out = new THREE.BufferGeometry()
  for (const name of ['position', 'uv', 'normal', 'skinIndex', 'skinWeight']) {
    const src = geo.getAttribute(name) as THREE.BufferAttribute, n = src.itemSize
    const arr = new (src.array.constructor as new (n: number) => THREE.TypedArray)(remap.size * n)
    for (const [o, w] of remap) for (let k = 0; k < n; k++) arr[w * n + k] = src.array[o * n + k]
    out.setAttribute(name, new THREE.BufferAttribute(arr, n))
  }
  out.setIndex(kept)
  return out
}

/** Torso-axis stand-off: push every vertex outward by `off` in the xz plane. */
function pushOut(geo: THREE.BufferGeometry, off: number) {
  const p = geo.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i))
    if (r > 1e-6) { const k = (r + off) / r; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k) }
  }
}

const mapUV = (geo: THREE.BufferGeometry, f: (u: number, v: number) => [number, number]) => {
  const a = geo.getAttribute('uv')
  for (let i = 0; i < a.count; i++) a.setXY(i, ...f(a.getX(i), a.getY(i)))
}

/** Boundary edges of the cut shells in uv space (trim follows the neckline, armholes, hems and notches), minus the u = 0/1 seam. */
function boundaryUV(geo: THREE.BufferGeometry): [number, number, number, number][] {
  const ix = geo.index!, uv = geo.getAttribute('uv'), count = new Map<number, number>()
  const key = (a: number, b: number) => Math.min(a, b) * 1e6 + Math.max(a, b)
  for (let i = 0; i < ix.count; i += 3) for (let k = 0; k < 3; k++) { const e = key(ix.getX(i + k), ix.getX(i + ((k + 1) % 3))); count.set(e, (count.get(e) ?? 0) + 1) }
  const out: [number, number, number, number][] = []
  for (const [e, c] of count) {
    if (c !== 1) continue
    const a = Math.floor(e / 1e6), b = e % 1e6
    const [ua, ub] = [uv.getX(a), uv.getX(b)]
    if ((ua === 0 && ub === 0) || (ua === 1 && ub === 1)) continue
    out.push([ua, uv.getY(a), ub, uv.getY(b)])
  }
  return out
}

function uniformTexture(edges: [number, number, number, number][], number: number, colors: { primary: string; secondary: string }): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const S = 1024, w = 0.015 * S
  const c = document.createElement('canvas'); c.width = c.height = S
  const g = c.getContext('2d')!
  g.fillStyle = colors.primary; g.fillRect(0, 0, S, S)
  g.fillStyle = colors.secondary
  g.fillRect(0.25 * S - w / 2, 0, w, S) // side seams: jersey, waistband and both legs' outer side (right leg is mirrored)
  g.fillRect(0.75 * S - w / 2, 0, w, 0.7 * S) // ...inner side of the legs is not striped
  g.strokeStyle = colors.secondary; g.lineWidth = 2 * w; g.lineCap = 'round'
  for (const [u0, v0, u1, v1] of edges) { g.beginPath(); g.moveTo(u0 * S, (1 - v0) * S); g.lineTo(u1 * S, (1 - v1) * S); g.stroke() }
  g.font = `bold ${0.18 * S}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.lineJoin = 'round'; g.lineWidth = 0.016 * S; g.strokeStyle = colors.secondary; g.fillStyle = '#ffffff'
  const num = (x: number) => { g.strokeText(String(number), x, 0.21 * S); g.fillText(String(number), x, 0.21 * S) }
  num(0); num(S) // front: centred on the u = 0 seam
  g.save(); g.translate(0.5 * S, 0); g.scale(-1, 1); num(0); g.restore() // back: u runs right-to-left for a viewer behind the player
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

/** Skin colour plus a white crew-sock band (leg-loft v from SKIN_TEX_SOCK_V to the ankle). null without a DOM. */
export function skinTexture(skinHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas'); c.width = 8; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = skinHex; g.fillRect(0, 0, 8, 256)
  g.fillStyle = '#f5f5f5'; g.fillRect(0, 0, 8, (1 - SKIN_TEX_SOCK_V) * 256) // v = 1 is the canvas top
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function buildUniform(
  bones: Record<BoneName, THREE.Bone>, skeleton: THREE.Skeleton, shape: BodyShape, _info: PlayerInfo, colors: { primary: string; secondary: string },
): Uniform {
  const { H, g } = shape
  const root = bones.Hips.parent!
  root.updateMatrixWorld(true)
  const at = (n: BoneName) => root.worldToLocal(bones[n].getWorldPosition(new THREE.Vector3()))
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = []
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...extra }); mats.push(m); return m }

  // --- jersey ---
  const hem = at('Hips').y - 0.03 * H
  const top = 0.84 * H, yScoop = 0.81 * H, yArm = 0.72 * H, neckHalf = 0.04 * H, strapOuter = neckHalf + 0.06 * H
  let jersey = loftParts(bones, shape, ['torso'], (_p, t) => 1.05 + 0.08 * (1 - Math.min(1, t / 0.5)))
  jersey = cutTris(jersey, (c) => {
    if (c.y < hem) return false
    const ax = Math.abs(c.x)
    if (ax < neckHalf && c.y > yScoop - (c.z > 0 ? 0.075 : 0.03) * H * Math.sqrt(1 - (ax / neckHalf) ** 2)) return false // scooped neckline, deeper in front
    return !(c.y > yArm && ax > strapOuter && c.y <= top + 0.05 * H) // armholes: leave ~0.06H straps over the shoulders
  })
  pushOut(jersey, OFF * H)
  const jp = jersey.getAttribute('position')
  for (let i = 0; i < jp.count; i++) jp.setY(i, Math.max(jp.getY(i), hem)) // straight hem
  mapUV(jersey, (u, v) => [u, 0.5 + 0.5 * v]) // atlas: jersey in the top half

  // --- shorts: waistband from the torso loft + two flared legs ---
  const kneeY = at('LegL').y, hemS = kneeY + 0.07 * H, waist = 0.516 * H
  let band = loftParts(bones, shape, ['torso'], () => 1.08)
  band = cutTris(band, (c) => c.vMax <= 0.15)
  pushOut(band, OFF * H)
  mapUV(band, (u, v) => [u, 0.3 + 0.16 * (v / 0.15)])
  const leg = (part: BodyPart, outerU: number, mirror: boolean) => {
    let l = loftParts(bones, shape, [part], (_p, t) => 1.15 + 0.35 * smooth(t / 0.43))
    l = cutTris(l, (c) => {
      if (c.y > waist || c.y < hemS) return false
      return !(c.y < hemS + 0.04 * H * (1 - Math.abs(c.u - outerU) / 0.07)) // V notch at the outer side of the hem
    })
    const p = l.getAttribute('position')
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(p.getY(i), hemS))
    mapUV(l, (u, v) => [mirror ? 1 - u : u, 0.28 * (1 - v / 0.45)])
    return l
  }
  const shortsGeo = mergeGeometries([band, leg('legL', 0.25, false), leg('legR', 0.75, true)])!

  const edges = [...boundaryUV(jersey), ...boundaryUV(shortsGeo)]
  const tex = uniformTexture(edges, _info.number, colors)
  const cloth = () => std(tex ? '#ffffff' : colors.primary, { map: tex })
  const jerseyMat = cloth(), shortsMat = cloth()
  geos.push(jersey, shortsGeo)

  root.updateMatrixWorld(true)
  const bindMatrix = root.matrixWorld.clone() // same bind as the body (mesh local = identity under root); never recompute the shared skeleton's inverses
  const skinned = (geo: THREE.BufferGeometry, mat: THREE.Material, name: string) => {
    const m = new THREE.SkinnedMesh(geo, mat); m.name = name; m.castShadow = true; m.frustumCulled = false
    root.add(m); m.bind(skeleton, bindMatrix); return m
  }
  const jerseyMesh = skinned(jersey, jerseyMat, 'Jersey'), shortsMesh = skinned(shortsGeo, shortsMat, 'Shorts')

  // --- high-top shoes: rigid on Foot/Toe, floor placement as in rig.ts (Foot and Toe heights at rest) ---
  const white = std('#f5f5f5'), gum = std(GUM), accent = std(colors.primary)
  const shoes: Uniform['shoes'] = { L: [], R: [] }
  const rb = (w: number, y0: number, y1: number, d: number, r: number) => new RoundedBoxGeometry(w, y1 - y0, d, 1, r)
  const piece = (bone: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, y: number, z: number, list: THREE.Mesh[]) => {
    geos.push(geo)
    const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.position.set(0, y, z); bone.add(m); list.push(m)
  }
  const collarR = (0.024 * g + 0.011) * H
  for (const s of ['L', 'R'] as const) {
    const foot = bones[`Foot${s}`], toe = bones[`Toe${s}`], list = shoes[s]
    const F = at(`Foot${s}`).y, T = at(`Toe${s}`).y // heights above the floor at rest
    const collarTop = 0.072 * H - F
    piece(foot, rb(0.063 * H, -F, -F + 0.014 * H, 0.1725 * H, 0.006 * H), gum, -F + 0.007 * H, 0.03 * H, list)
    piece(foot, rb(0.062 * H, -F + 0.012 * H, 0.022 * H, 0.113 * H, 0.012 * H), white, (-F + 0.034 * H) / 2, 0.0035 * H, list)
    piece(foot, rb(0.066 * H, 0, 0.01 * H, 0.05 * H, 0.004 * H), accent, 0.01 * H, 0.02 * H, list)
    const collar = new THREE.LatheGeometry(
      [[collarR - 0.006 * H, 0.02 * H], [collarR, 0.02 * H], [collarR + 0.004 * H, collarTop], [collarR - 0.002 * H, collarTop]].map(([x, y]) => new THREE.Vector2(x, y)), 14,
    )
    piece(foot, collar, accent, 0, 0, list)
    piece(toe, rb(0.063 * H, -T, -T + 0.014 * H, 0.075 * H, 0.006 * H), gum, -T + 0.007 * H, 0.0075 * H, list)
    piece(toe, rb(0.062 * H, -T + 0.012 * H, 0.02 * H, 0.072 * H, 0.01 * H), white, (-T + 0.032 * H) / 2, 0.0075 * H, list)
  }

  const dispose = () => {
    jerseyMesh.removeFromParent(); shortsMesh.removeFromParent()
    for (const s of ['L', 'R'] as const) shoes[s].forEach((m) => m.removeFromParent())
    geos.forEach((x) => x.dispose()); tex?.dispose(); mats.forEach((m) => m.dispose())
  }
  return { jersey: jerseyMesh, shorts: shortsMesh, shoes, dispose }
}
