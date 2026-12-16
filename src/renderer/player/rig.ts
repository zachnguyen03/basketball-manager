import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { BALL_R } from '../../engine/court'
import type { PlayerInfo } from '../../engine/types'

export const BONES = [
  'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'ShoulderL', 'UpperArmL', 'ForeArmL', 'HandL', 'ShoulderR', 'UpperArmR', 'ForeArmR', 'HandR',
  'UpLegL', 'LegL', 'FootL', 'ToeL', 'UpLegR', 'LegR', 'FootR', 'ToeR',
] as const
export type BoneName = (typeof BONES)[number]
export const LOWER: readonly BoneName[] = ['Hips', 'UpLegL', 'LegL', 'FootL', 'ToeL', 'UpLegR', 'LegR', 'FootR', 'ToeR']
export const UPPER: readonly BoneName[] = BONES.filter((b) => !LOWER.includes(b))

export interface Rig {
  root: THREE.Group
  bones: Record<BoneName, THREE.Bone>
  sockets: { L: THREE.Object3D; R: THREE.Object3D }
  /** Shoe meshes by side - rigid children of the foot/toe bones, used for ground-contact checks. */
  shoes: { L: THREE.Mesh[]; R: THREE.Mesh[] }
  H: number
  dispose(): void
}

const SKIN = ['#f1c9a5', '#d9a37e', '#b57a52', '#8d5524', '#5c3a21']

const _shoeBox = new THREE.Box3()

/**
 * Lowest shoe height above the floor for one side (ft); negative = the shoe is through the floor.
 * Uses the shoe meshes' world AABBs so pitched feet (heel strike, pointed toe) measure correctly.
 */
export function soleHeight(rig: Rig, side: 'L' | 'R'): number {
  let low = Infinity
  for (const s of rig.shoes[side]) {
    _shoeBox.setFromObject(s)
    low = Math.min(low, _shoeBox.min.y)
  }
  return low
}

export const lowestSole = (rig: Rig): number => Math.min(soleHeight(rig, 'L'), soleHeight(rig, 'R'))

function numberTexture(n: number, fill: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null // node/test: no canvas
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d')!
  g.font = 'bold 190px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.lineJoin = 'round'; g.lineWidth = 16; g.strokeStyle = '#ffffff'; g.fillStyle = fill
  g.strokeText(String(n), 128, 138); g.fillText(String(n), 128, 138)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

export function buildRig(info: PlayerInfo, colors: { primary: string; secondary: string }): Rig {
  const H = info.heightIn / 12
  const armLen = info.wingspanIn / 24 - 0.11 * H
  const g = Math.sqrt((703 * info.weightLb) / (info.heightIn * info.heightIn) / 25)

  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.Material[] = []
  const std = (color: string | THREE.Color, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...extra }); mats.push(m); return m
  }
  const skin = std(SKIN[info.skin] ?? SKIN[0])
  const jersey = std(colors.primary)
  const shorts = std(colors.primary)
  const shoe = std('#f5f5f5')
  const hair = std(new THREE.Color(SKIN[info.skin] ?? SKIN[0]).multiplyScalar(0.18))

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    geos.push(geo)
    const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.position.set(x, y, z); parent.add(m); return m
  }
  /** Capsule hanging from the bone origin down `len` (dir -1) or up (dir 1). */
  const capsule = (bone: THREE.Object3D, len: number, r: number, mat: THREE.Material, dir: 1 | -1 = -1) =>
    mesh(new THREE.CapsuleGeometry(r, Math.max(len - 2 * r, 0.001), 4, 12), mat, bone, 0, (dir * len) / 2)
  const sphere = (bone: THREE.Object3D, r: number, mat: THREE.Material, y = 0) => mesh(new THREE.SphereGeometry(r, 14, 10), mat, bone, 0, y)
  /** Rounded box spanning y0..y1 (bone-local). */
  const box = (bone: THREE.Object3D, hw: number, y0: number, y1: number, hd: number, mat: THREE.Material, z = 0) =>
    mesh(new RoundedBoxGeometry(2 * hw, y1 - y0, 2 * hd, 3, Math.min(hw, hd) * 0.5), mat, bone, 0, (y0 + y1) / 2, z)

  const bones = {} as Record<BoneName, THREE.Bone>
  const bone = (name: BoneName, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); bones[name] = b; return b
  }

  const root = new THREE.Group()
  const hips = bone('Hips', root, 0, 0.53 * H, 0)
  const spine = bone('Spine', hips, 0, 0.05 * H, 0)
  const chest = bone('Chest', spine, 0, 0.12 * H, 0)
  const neck = bone('Neck', chest, 0, 0.13 * H, 0)
  const head = bone('Head', neck, 0, 0.045 * H, 0)

  // Torso (jersey), hips/shorts, neck, head.
  const hw = 0.085 * H * g, hd = 0.055 * H * g
  box(spine, hw, 0, 0.12 * H + 0.01 * H, hd, jersey)
  box(chest, hw, -0.01 * H, 0.145 * H, hd, jersey)
  box(hips, 0.095 * H * g, -0.04 * H, 0.055 * H, hd * 1.08, shorts)
  capsule(neck, 0.045 * H + 0.03 * H, 0.025 * H, skin, 1)
  sphere(head, 0.062 * H, skin, 0.06 * H)
  const cap = mesh(new THREE.SphereGeometry(0.066 * H, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, head, 0, 0.065 * H, -0.004 * H)
  cap.rotation.x = -0.45

  // Jersey numbers, front and back of the chest (skipped without a DOM).
  const tex = numberTexture(info.number, colors.secondary)
  if (tex) {
    mats.push(new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }))
    const numMat = mats[mats.length - 1]
    const geo = new THREE.PlaneGeometry(0.13 * H, 0.13 * H); geos.push(geo)
    const front = new THREE.Mesh(geo, numMat); front.position.set(0, 0.07 * H, hd + 0.002 * H)
    const back = new THREE.Mesh(geo, numMat); back.position.set(0, 0.07 * H, -hd - 0.002 * H); back.rotation.y = Math.PI
    chest.add(front, back)
  }

  const sockets = {} as Rig['sockets']
  const shoes: Rig['shoes'] = { L: [], R: [] }
  for (const [s, sx] of [['L', 1], ['R', -1]] as const) {
    const shoulder = bone(`Shoulder${s}`, chest, sx * 0.025 * H, 0.115 * H, 0)
    const up = bone(`UpperArm${s}`, shoulder, sx * 0.085 * H, 0, 0)
    const fore = bone(`ForeArm${s}`, up, 0, -0.42 * armLen, 0)
    const hand = bone(`Hand${s}`, fore, 0, -0.33 * armLen, 0)
    capsule(up, 0.42 * armLen, 0.026 * H * g, skin)
    sphere(fore, 0.024 * H * g, skin)
    capsule(fore, 0.33 * armLen, 0.022 * H * g, skin)
    capsule(hand, 0.25 * armLen, 0.02 * H * g, skin)
    const sock = new THREE.Object3D(); sock.name = `BallSocket${s}`
    // Palm normal at rest points at the body: left hand −X, right hand +X.
    sock.position.set(-sx * (BALL_R + 0.04), -0.6 * 0.25 * armLen, 0)
    hand.add(sock); sockets[s] = sock

    const leg = bone(`UpLeg${s}`, hips, sx * 0.055 * H, -0.03 * H, 0)
    const shin = bone(`Leg${s}`, leg, 0, -0.235 * H, 0)
    const foot = bone(`Foot${s}`, shin, 0, -0.232 * H, 0)
    const toe = bone(`Toe${s}`, foot, 0, -0.025 * H, 0.105 * H)
    capsule(leg, 0.235 * H, 0.042 * H * g, skin)
    capsule(leg, 0.6 * 0.235 * H, 0.046 * H * g, shorts) // shorts over the upper 60% of the thigh
    sphere(shin, 0.032 * H * g, skin)
    capsule(shin, 0.232 * H, 0.03 * H * g, skin)
    // Shoes reach the floor at rest: Foot sits .033H up, Toe .008H. The heel box runs on to the toe joint (z .105H) so the toe cap overlaps it instead of floating in front.
    const footY = (0.53 - 0.03 - 0.235 - 0.232) * H, toeY = footY - 0.025 * H
    shoes[s].push(
      mesh(new RoundedBoxGeometry(0.055 * H, footY + 0.025 * H, 0.15 * H, 2, 0.01 * H), shoe, foot, 0, (0.025 * H - footY) / 2, 0.03 * H),
      mesh(new RoundedBoxGeometry(0.055 * H, toeY + 0.02 * H, 0.055 * H, 2, 0.01 * H), shoe, toe, 0, (0.02 * H - toeY) / 2, 0.0075 * H),
    )
  }

  const dispose = () => {
    geos.forEach((x) => x.dispose())
    mats.forEach((m) => { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose() })
  }
  return { root, bones, sockets, shoes, H, dispose }
}
