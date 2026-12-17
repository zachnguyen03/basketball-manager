import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { PlayerInfo } from '../../engine/types'
import { loftParts, SOCK_V, type BodyShape, type BodyPart } from './body'
import { BONES, type BoneName } from './bones'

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
/** Shorts hem V on the outer side (atlas u 0.25), painted as trim only (no cut: nothing can hang below the hem): half-width in u, height x H (~2 in). */
const NOTCH_U = 0.045, NOTCH_H = 0.025
/** Share of the Hips bone in the shorts tube at its top (under the waistband), gone by mid-thigh: closes the crotch in a stance yet follows a high knee (more, or any at the hem, and the thigh pokes through). */
const HANG = 0.45
/** Hem raised at the back by this x H: the tube follows the (usually flexed) thigh, which tips the back hem down into a tail below the front. */
const BACK_LIFT = 0.04
const wrapD = (u: number, c: number) => Math.abs((((u - c) % 1) + 1.5) % 1 - 0.5)
const holeEdge = (d: number, half: number, depth: number) => 1 - depth * Math.sqrt(Math.max(0, 1 - (d / half) ** 2))
const inHole = ([c, h, dep]: (typeof HOLES)[number], u: number, v: number) => { const d = wrapD(u, c); return d < h && v > holeEdge(d, h, dep) }

/** Jersey atlas: top half of the canvas, v in [0.5, 1]. Shorts: waistband v in [0.3, 0.46], legs in [0, 0.28]. */
const JV = (v: number) => 0.5 + 0.5 * v
const LEG_V = (v: number, vHem: number) => Math.max(0, 0.28 * (1 - v / vHem))

/** Primary base, side stripes, numbers and trim; jersey openings are cut to alpha 0 (the cloth uses alphaTest). */
function uniformTexture(number: number, colors: { primary: string; secondary: string }, notchV: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const S = 512, w = 0.014 * S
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
  // hem V on the outer side of both legs (mirrored right leg puts both at u = 0.25): trim lines only
  const notch = new Path2D()
  notch.moveTo(X(0.25 - NOTCH_U), S); notch.lineTo(X(0.25), Y(notchV)); notch.lineTo(X(0.25 + NOTCH_U), S)
  g.strokeStyle = colors.secondary; g.lineWidth = 2 * w
  for (const p of holes) g.stroke(p)
  g.lineWidth = w; g.stroke(notch)
  g.globalCompositeOperation = 'destination-out'
  for (const p of holes) g.fill(p)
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

  // A triangle is dropped only when all its vertices are in the same hole (a strap is narrower than one loft segment).
  // --- jersey: loose torso shell; neckline and armholes are cut coarsely here and exactly by the texture's alpha ---
  const hem = at('Hips').y - 0.03 * H
  let jersey = loftParts(bones, shape, ['torso'], (_p, t) => 1.05 + 0.1 * (1 - Math.min(1, t / 0.35))) // loose over the hips, close over the chest
  jersey = cutTris(jersey, (t) => Math.max(...t.ys) >= hem && !HOLES.some((h) => t.uvs.every(([u, v]) => inHole(h, u, v))))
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
    l = cutTris(l, (t) => Math.max(...t.ys) <= waist - 0.035 * H && Math.max(...t.ys) > hemS) // the ring straddling the hem is clamped to it below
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
    const lx = at(part === 'legL' ? 'UpLegL' : 'UpLegR').x, hips = BONES.indexOf('Hips')
    for (let i = 0; i < p.count; i++) {
      const a = uv.getX(i) * Math.PI * 2, sa = Math.sin(a), hemA = hemS + BACK_LIFT * H * Math.max(0, -Math.cos(a))
      const y = Math.max(p.getY(i), hemA), f = (waist - y) / (waist - hemS)
      const outer = sa * lx > 0, hw = (outer ? 0.044 + 0.022 * Math.sqrt(f) : 0.085 - 0.025 * f) * g * H, hd = (0.064 + 0.014 * Math.sqrt(f)) * g * H, cx = (1.1 + 0.1 * f) * lx
      p.setXYZ(i, cx + hw * sa, y, hd * Math.cos(a))
      // the upper tube hangs from the hips more than it follows the thigh: no splayed crotch or flaring tops in a stance
      const k = HANG * Math.max(0, 1 - f / 0.45) ** 2, w = new Map<number, number>()
      for (let c = 0; c < 4; c++) w.set(si.getComponent(i, c), (w.get(si.getComponent(i, c)) ?? 0) + (1 - k) * sw.getComponent(i, c))
      w.set(hips, (w.get(hips) ?? 0) + k)
      const top = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4), sum = top.reduce((x, y) => x + y[1], 0)
      for (let c = 0; c < 4; c++) { si.setComponent(i, c, top[c]?.[0] ?? 0); sw.setComponent(i, c, top[c] ? top[c][1] / sum : 0) }
      uv.setY(i, (vHem * (legTop - y)) / (legTop - hemA)) // v linear in y down to this column's hem: the hem is one straight atlas row
    }
    mapUV(l, (u, v) => [mirror ? 1 - u : u, LEG_V(v, vHem)])
    return l
  }
  const shortsGeo = mergeGeometries([band, leg('legL', false), leg('legR', true)])!
  shortsGeo.computeVertexNormals()

  const tex = uniformTexture(info.number, colors, LEG_V(vHem - (NOTCH_H * H) / (legTop - legBot), vHem))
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
  // White upper extruded from a side profile (ankle tapering in, vamp sloping to a rounded toe box on Toe), a gum sole cut from
  // the footprint outline under it, a team-colour collar.
  const white = std('#f5f5f5'), gum = std(GUM), accent = std(colors.primary)
  const shoes: Uniform['shoes'] = { L: [], R: [] }
  const add = (bone: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Mesh[]) => {
    geos.push(geo); const m = new THREE.Mesh(geo, mat); m.castShadow = true; bone.add(m); list.push(m)
  }
  const bev = 0.006 * H
  /** Side profile [z, height above the floor] (x H) extruded across `w`, then narrowed per vertex by `keep(height, z)`; floor at y = -f. */
  const upper = (prof: [number, number][], w: number, f: number, keep: (y: number, z: number) => number) => {
    const sh = new THREE.Shape()
    prof.forEach(([z, y], i) => (i ? sh.lineTo(z * H, y * H - f) : sh.moveTo(z * H, y * H - f)))
    const geo = new THREE.ExtrudeGeometry(sh, { depth: w - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 2 })
    geo.translate(0, 0, -(w - 2 * bev) / 2).rotateY(-Math.PI / 2) // shape x -> forward z, extrusion -> across x
    const p = geo.getAttribute('position')
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * keep((p.getY(i) + f) / H, p.getZ(i) / H))
    geo.deleteAttribute('uv'); geo.deleteAttribute('normal')
    const smoothGeo = mergeVertices(geo); geo.dispose() // weld the extrusion's split vertices: smooth shading over the bevels
    smoothGeo.computeVertexNormals()
    return smoothGeo
  }
  /** Footprint from z0 to z1 (x H), rounded by r0 at the heel end and r1 at the toe end, `t` thick, on the floor (y = -f). */
  const footprint = (w: number, z0: number, z1: number, r0: number, r1: number, t: number, f: number) => {
    const hw = w / 2, sh = new THREE.Shape()
    sh.moveTo(-hw, z0 * H + r0); sh.lineTo(-hw, z1 * H - r1); sh.quadraticCurveTo(-hw, z1 * H, -hw + r1, z1 * H); sh.lineTo(hw - r1, z1 * H)
    sh.quadraticCurveTo(hw, z1 * H, hw, z1 * H - r1); sh.lineTo(hw, z0 * H + r0); sh.quadraticCurveTo(hw, z0 * H, hw - r0, z0 * H); sh.lineTo(-hw + r0, z0 * H)
    sh.quadraticCurveTo(-hw, z0 * H, -hw, z0 * H + r0)
    const geo = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false, curveSegments: 4 })
    return geo.rotateX(Math.PI / 2).translate(0, -f + t, 0) // shape y -> forward z, extrusion -> down from the sole top
  }
  const uw = 0.062 * H, sw = uw + 0.004 * H, sole = 0.013 * H
  const collarR = (0.024 * g + 0.011) * H
  const taper = (y: number) => 1 - 0.2 * clamp((y - 0.045) / 0.05, 0, 1) // high-top narrows toward the ankle
  for (const s of ['L', 'R'] as const) {
    const foot = bones[`Foot${s}`], toe = bones[`Toe${s}`], list = shoes[s]
    const F = at(`Foot${s}`).y, T = at(`Toe${s}`).y // heights above the floor at rest
    const tz = toe.position.z / H // toe joint, forward of the foot bone
    add(foot, footprint(sw, -0.05, tz, 0.026 * H, 0.004 * H, sole, F), gum, list)
    add(foot, upper([[-0.044, 0.012], [-0.05, 0.03], [-0.05, 0.06], [-0.045, 0.085], [-0.038, 0.096], [0.005, 0.092], [0.02, 0.08], [0.035, 0.066], [0.07, 0.052], [tz - 0.005, 0.043], [tz - 0.005, 0.012]], uw, F, taper), white, list)
    add(toe, footprint(sw, -0.03, 0.044, 0.004 * H, 0.03 * H, sole, T), gum, list)
    // toe box: sloping top to a rounded nose, narrowing to the tip in plan
    add(toe, upper([[-0.035, 0.012], [-0.035, 0.047], [0.0, 0.044], [0.02, 0.039], [0.033, 0.031], [0.04, 0.021], [0.04, 0.012]], uw, T,
      (_y, z) => Math.sqrt(Math.max(0.3, 1 - (Math.max(0, z) / 0.05) ** 2))), white, list)
    const collarTop = 0.098 * H - F
    const collar = new THREE.LatheGeometry(
      [[collarR - 0.006 * H, 0.016 * H], [collarR + 0.002 * H, 0.016 * H], [collarR + 0.003 * H, collarTop], [collarR - 0.003 * H, collarTop]].map(([x, y]) => new THREE.Vector2(x, y)), 14,
    )
    add(foot, collar, accent, list)
  }

  const dispose = () => {
    jerseyMesh.removeFromParent(); shortsMesh.removeFromParent()
    for (const s of ['L', 'R'] as const) shoes[s].forEach((m) => m.removeFromParent())
    geos.forEach((x) => x.dispose()); tex?.dispose(); mats.forEach((m) => m.dispose())
  }
  return { jersey: jerseyMesh, shorts: shortsMesh, shoes, dispose }
}
