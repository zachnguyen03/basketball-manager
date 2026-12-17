import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { PlayerInfo } from '../../engine/types'
import { loftParts, SOCK_V, type BodyShape, type BodyPart } from './body'
import { BONES, type BoneName } from './rig'

export interface Uniform {
  jersey: THREE.SkinnedMesh
  shorts: THREE.SkinnedMesh
  shoes: { L: THREE.Mesh[]; R: THREE.Mesh[] }
  dispose(): void
}

const GUM = '#c89a5b'
const OFF = 0.01 // jersey/band stand-off from the body ring, x H (radial, on top of the inflate scale)
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

interface Tri { ys: number[]; uvs: [number, number][] }

/** Keep triangles that pass `keep`, dropping unused vertices. */
function cutTris(geo: THREE.BufferGeometry, keep: (t: Tri) => boolean): THREE.BufferGeometry {
  const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), ix = geo.index!
  const remap = new Map<number, number>(), kept: number[] = []
  for (let i = 0; i < ix.count; i += 3) {
    const vs = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)]
    if (!keep({ ys: vs.map((k) => pos.getY(k)), uvs: vs.map((k) => [uv.getX(k), uv.getY(k)]) })) continue
    for (const k of vs) { if (!remap.has(k)) remap.set(k, remap.size); kept.push(remap.get(k)!) }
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

/**
 * Jersey openings in torso-loft uv (u around from the front centre, v up the torso; the shoulder-dome caps sit at v = 1):
 * [centre u, half-width in u, depth in v below the top]. Neckline front and back, then both armholes; the straps are what is left
 * between the neck and armhole edges (u 0.07-0.115, about 2 in at the shoulder).
 */
const HOLES: [number, number, number][] = [[0, 0.07, 0.15], [0.5, 0.07, 0.05], [0.25, 0.135, 0.4], [0.75, 0.135, 0.4]]
/** Shorts hem notch on the outer side (atlas u 0.25): half-width in u, height in atlas v. */
const NOTCH = [0.05, 0.07]
/** Share of the Hips bone in the shorts tube at its top (tucked under the waistband), fading out by mid-thigh (more and the thigh pokes through). */
const HANG = 0.85
const wrapD = (u: number, c: number) => Math.abs((((u - c) % 1) + 1.5) % 1 - 0.5)
const holeEdge = (d: number, half: number, depth: number) => 1 - depth * Math.sqrt(Math.max(0, 1 - (d / half) ** 2))
const inHole = (u: number, v: number) => HOLES.some(([c, h, dep]) => { const d = wrapD(u, c); return d < h && v > holeEdge(d, h, dep) })

/** Jersey atlas: top half of the canvas, v in [0.5, 1]. Shorts: waistband v in [0.3, 0.46], legs in [0, 0.28]. */
const JV = (v: number) => 0.5 + 0.5 * v
const LEG_V = (v: number, vHem: number) => Math.max(0, 0.28 * (1 - v / vHem))

/** Primary base, side stripes, numbers and trim; openings and the hem notch are cut to alpha 0 (the cloth uses alphaTest). */
function uniformTexture(number: number, colors: { primary: string; secondary: string }): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const S = 1024, w = 0.014 * S
  const c = document.createElement('canvas'); c.width = c.height = S
  const g = c.getContext('2d')!
  const X = (u: number) => u * S, Y = (v: number) => (1 - v) * S
  g.fillStyle = colors.primary; g.fillRect(0, 0, S, S)
  g.fillStyle = colors.secondary
  g.fillRect(0.25 * S - w / 2, 0, w, S) // side stripes: jersey, waistband and both legs' outer side (right leg is mirrored)
  g.fillRect(0.75 * S - w / 2, 0, w, 0.7 * S) // ...inner side of the legs is not striped
  g.fillRect(0, S - w, S, w) // shorts hem trim (atlas v = 0 is the hem, see LEG_V)
  g.font = `bold ${0.18 * S}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.lineJoin = 'round'; g.lineWidth = 0.016 * S; g.strokeStyle = colors.secondary; g.fillStyle = '#ffffff'
  const num = (x: number) => { g.strokeText(String(number), x, 0.21 * S); g.fillText(String(number), x, 0.21 * S) }
  num(0); num(S); num(0.5 * S) // front on the u = 0 seam, back at u = 0.5 (u increases to the viewer's right from both sides)
  // openings: one path per hole (the front neck twice, across the seam), stroked for trim and then cut out
  const holes: Path2D[] = []
  for (const [c0, h, dep] of HOLES) for (const cc of c0 === 0 ? [0, 1] : [c0]) {
    const p = new Path2D(); p.moveTo(X(cc - h), -w)
    for (let k = 0; k <= 32; k++) { const d = -h + (2 * h * k) / 32; p.lineTo(X(cc + d), Y(JV(holeEdge(Math.abs(d), h, dep)))) }
    p.lineTo(X(cc + h), -w); p.closePath(); holes.push(p)
  }
  // hem notch on the outer side of both legs (mirrored right leg puts both at u = 0.25)
  const notch = new Path2D()
  notch.moveTo(X(0.25 - NOTCH[0]), S + w); notch.lineTo(X(0.25), Y(NOTCH[1])); notch.lineTo(X(0.25 + NOTCH[0]), S + w); notch.closePath()
  g.strokeStyle = colors.secondary; g.lineWidth = 2 * w
  for (const p of [...holes, notch]) g.stroke(p)
  g.globalCompositeOperation = 'destination-out'
  for (const p of [...holes, notch]) g.fill(p)
  g.globalCompositeOperation = 'source-over'
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

/** Skin colour plus a white crew-sock band (top part of the body's leg uv region, see bodyUV). null without a DOM. */
export function skinTexture(skinHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas'); c.width = 8; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = skinHex; g.fillRect(0, 0, 8, 256)
  g.fillStyle = '#f5f5f5'; g.fillRect(0, 0, 8, (1 - SOCK_V) * 256) // v = 1 is the canvas top
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function buildUniform(
  bones: Record<BoneName, THREE.Bone>, skeleton: THREE.Skeleton, shape: BodyShape, info: PlayerInfo, colors: { primary: string; secondary: string },
): Uniform {
  const { H, g } = shape
  const root = bones.Hips.parent!
  root.updateMatrixWorld(true)
  const at = (n: BoneName) => root.worldToLocal(bones[n].getWorldPosition(new THREE.Vector3()))
  const geos: THREE.BufferGeometry[] = [], mats: THREE.Material[] = []
  const std = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...extra }); mats.push(m); return m }

  // --- jersey: loose torso shell; neckline and armholes are cut coarsely here and exactly by the texture's alpha ---
  const hem = at('Hips').y - 0.03 * H
  let jersey = loftParts(bones, shape, ['torso'], (_p, t) => 1.05 + 0.08 * (1 - Math.min(1, t / 0.5)))
  jersey = cutTris(jersey, (t) => Math.max(...t.ys) >= hem && !t.uvs.every(([u, v]) => inHole(u, v)))
  pushOut(jersey, OFF * H)
  const jp = jersey.getAttribute('position')
  for (let i = 0; i < jp.count; i++) jp.setY(i, Math.max(jp.getY(i), hem)) // straight hem, tucked under the waistband
  mapUV(jersey, (u, v) => [u, JV(v)])

  // --- shorts: waistband from the torso loft + two wide, straight leg tubes ---
  const kneeY = at('LegL').y, hemS = kneeY + 0.07 * H, waist = 0.516 * H, legTop = 0.54 * H, legBot = 0.06 * H // leg loft span (body.ts)
  const vHem = (legTop - hemS) / (legTop - legBot)
  let band = loftParts(bones, shape, ['torso'], (_p, t) => 1.25 - 0.7 * t) // tapers in to sit under the jersey at its top
  band = cutTris(band, (t) => t.uvs.every(([, v]) => v <= 0.15))
  pushOut(band, OFF * H)
  mapUV(band, (u, v) => [u, 0.3 + 0.16 * (v / 0.15)])
  const leg = (part: BodyPart, mirror: boolean) => {
    let l = loftParts(bones, shape, [part], () => 1)
    l = cutTris(l, (t) => Math.max(...t.ys) <= waist - 0.025 * H && Math.max(...t.ys) > hemS) // the ring straddling the hem is clamped to it below
    // Clamped hem vertices take the weights of the lowest unclamped vertex in their column, so the hem moves with the thigh, not the shin.
    const p = l.getAttribute('position'), uv = l.getAttribute('uv'), si = l.getAttribute('skinIndex'), sw = l.getAttribute('skinWeight')
    const above = new Map<number, number>()
    for (let i = 0; i < p.count; i++) {
      const k = Math.round(uv.getX(i) * 64), j = above.get(k)
      if (p.getY(i) >= hemS && (j === undefined || p.getY(i) < p.getY(j))) above.set(k, i)
    }
    for (let i = 0; i < p.count; i++) {
      const j = above.get(Math.round(uv.getX(i) * 64))
      if (p.getY(i) < hemS && j !== undefined) for (let c = 0; c < 4; c++) { si.setComponent(i, c, si.getComponent(j, c)); sw.setComponent(i, c, sw.getComponent(j, c)) }
    }
    // Re-shape each ring to a loose, nearly straight tube around the thigh: half-widths / H (inner side wider at the crotch so the
    // inner thigh never pokes through), depth, x g; the centre moves out a little toward the hem.
    const lx = at(part === 'legL' ? 'UpLegL' : 'UpLegR').x, hips = BONES.indexOf('Hips') // (rig imports this module: no top-level BONES use)
    for (let i = 0; i < p.count; i++) {
      const y = Math.max(p.getY(i), hemS), f = (waist - y) / (waist - hemS), a = uv.getX(i) * Math.PI * 2, sa = Math.sin(a)
      const outer = sa * lx > 0, hw = (outer ? 0.046 + 0.016 * Math.sqrt(f) : 0.085 - 0.025 * f) * g * H, hd = (0.064 + 0.018 * Math.sqrt(f)) * g * H, cx = (1.1 + 0.1 * f) * lx
      p.setXYZ(i, cx + hw * sa, y, hd * Math.cos(a))
      // the upper tube hangs from the hips more than it follows the thigh: no splayed crotch or flaring tops in a stance
      const k = HANG * Math.max(0, 1 - f / 0.55) ** 2, w = new Map<number, number>()
      for (let c = 0; c < 4; c++) w.set(si.getComponent(i, c), (w.get(si.getComponent(i, c)) ?? 0) + (1 - k) * sw.getComponent(i, c))
      w.set(hips, (w.get(hips) ?? 0) + k)
      const top = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4), sum = top.reduce((x, y) => x + y[1], 0)
      for (let c = 0; c < 4; c++) { si.setComponent(i, c, top[c]?.[0] ?? 0); sw.setComponent(i, c, top[c] ? top[c][1] / sum : 0) }
      uv.setY(i, (legTop - y) / (legTop - legBot)) // keep v linear in y after the hem clamp: the hem is one straight atlas row
    }
    mapUV(l, (u, v) => [mirror ? 1 - u : u, LEG_V(v, vHem)])
    return l
  }
  const shortsGeo = mergeGeometries([band, leg('legL', false), leg('legR', true)])!
  shortsGeo.computeVertexNormals()

  const tex = uniformTexture(info.number, colors)
  const cloth = () => std(tex ? '#ffffff' : colors.primary, { map: tex, alphaTest: tex ? 0.5 : 0 })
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
  // One shoe from overlapping rounded pieces of equal width: gum sole under a white upper (heel/midfoot on Foot, toe box on Toe),
  // team-colour heel counter and collar.
  const white = std('#f5f5f5'), gum = std(GUM), accent = std(colors.primary)
  const shoes: Uniform['shoes'] = { L: [], R: [] }
  /** Rounded box spanning [y0, y1] x [z0, z1] in the bone frame. */
  const box = (bone: THREE.Object3D, mat: THREE.Material, w: number, y0: number, y1: number, z0: number, z1: number, r: number, list: THREE.Mesh[], seg = 2) => {
    const geo = new RoundedBoxGeometry(w, y1 - y0, z1 - z0, seg, Math.min(r, (y1 - y0) / 2 - 1e-4)); geos.push(geo)
    const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.position.set(0, (y0 + y1) / 2, (z0 + z1) / 2); bone.add(m); list.push(m)
  }
  const uw = 0.062 * H, sw = uw + 0.002 * H, sole = 0.013 * H
  const collarR = (0.024 * g + 0.011) * H
  for (const s of ['L', 'R'] as const) {
    const foot = bones[`Foot${s}`], toe = bones[`Toe${s}`], list = shoes[s]
    const F = at(`Foot${s}`).y, T = at(`Toe${s}`).y // heights above the floor at rest
    const tz = toe.position.z // toe joint, forward of the foot bone
    const up = (yAbs: number) => yAbs * H - F // floor height (x H) -> Foot frame
    box(foot, gum, sw, -F, -F + sole, -0.046 * H, tz, 0.006 * H, list, 1)
    box(foot, white, uw, -F + 0.5 * sole, up(0.088), -0.044 * H, 0.0, 0.02 * H, list) // heel and ankle, up to the collar
    box(foot, white, uw, -F + 0.5 * sole, up(0.055), -0.02 * H, tz + 0.012 * H, 0.016 * H, list, 1) // vamp, sloping down to the toe box
    box(foot, accent, uw + 0.003 * H, -F + sole, up(0.075), -0.047 * H, -0.024 * H, 0.012 * H, list, 1) // heel counter
    box(toe, gum, sw, -T, -T + sole, -0.03 * H, 0.036 * H, 0.006 * H, list, 1)
    box(toe, white, uw, -T + 0.5 * sole, -T + 0.042 * H, -0.04 * H, 0.037 * H, 0.019 * H, list) // rounded toe box
    const collarTop = 0.095 * H - F
    const collar = new THREE.LatheGeometry(
      [[collarR - 0.006 * H, 0.016 * H], [collarR + 0.002 * H, 0.016 * H], [collarR + 0.004 * H, collarTop], [collarR - 0.002 * H, collarTop]].map(([x, y]) => new THREE.Vector2(x, y)), 14,
    )
    geos.push(collar)
    const cm = new THREE.Mesh(collar, accent); cm.castShadow = true; foot.add(cm); list.push(cm)
  }

  const dispose = () => {
    jerseyMesh.removeFromParent(); shortsMesh.removeFromParent()
    for (const s of ['L', 'R'] as const) shoes[s].forEach((m) => m.removeFromParent())
    geos.forEach((x) => x.dispose()); tex?.dispose(); mats.forEach((m) => m.dispose())
  }
  return { jersey: jerseyMesh, shorts: shortsMesh, shoes, dispose }
}
