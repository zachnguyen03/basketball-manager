import * as THREE from 'three'
import { BALL_R } from '../../engine/court'
import type { PlayerInfo } from '../../engine/types'
import { buildBody, shapeOf } from './body'
import { buildHand, buildHead, looksOf } from './head'
import { buildUniform, skinTexture } from './uniform'

export { BONES, LOWER, UPPER, type BoneName } from './bones'
import type { BoneName } from './bones'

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

export function buildRig(info: PlayerInfo, colors: { primary: string; secondary: string }): Rig {
  const H = info.heightIn / 12
  const armLen = info.wingspanIn / 24 - 0.11 * H
  const g = Math.sqrt((703 * info.weightLb) / (info.heightIn * info.heightIn) / 25)

  const skinHex = SKIN[info.skin] ?? SKIN[0]

  const bones = {} as Record<BoneName, THREE.Bone>
  const bone = (name: BoneName, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); bones[name] = b; return b
  }

  const root = new THREE.Group()
  const hips = bone('Hips', root, 0, 0.53 * H, 0)
  const spine = bone('Spine', hips, 0, 0.05 * H, 0)
  const chest = bone('Chest', spine, 0, 0.12 * H, 0)
  const neck = bone('Neck', chest, 0, 0.13 * H, 0)
  bone('Head', neck, 0, 0.045 * H, 0)

  const sockets = {} as Rig['sockets']
  for (const [s, sx] of [['L', 1], ['R', -1]] as const) {
    const shoulder = bone(`Shoulder${s}`, chest, sx * 0.025 * H, 0.115 * H, 0)
    const up = bone(`UpperArm${s}`, shoulder, sx * 0.085 * H, 0, 0)
    const fore = bone(`ForeArm${s}`, up, 0, -0.42 * armLen, 0)
    const hand = bone(`Hand${s}`, fore, 0, -0.33 * armLen, 0)
    const sock = new THREE.Object3D(); sock.name = `BallSocket${s}`
    // Palm normal at rest points at the body: left hand −X, right hand +X.
    sock.position.set(-sx * (BALL_R + 0.04), -0.6 * 0.25 * armLen, 0)
    hand.add(sock); sockets[s] = sock

    const leg = bone(`UpLeg${s}`, hips, sx * 0.055 * H, -0.03 * H, 0)
    const shin = bone(`Leg${s}`, leg, 0, -0.235 * H, 0)
    const foot = bone(`Foot${s}`, shin, 0, -0.232 * H, 0)
    bone(`Toe${s}`, foot, 0, -0.025 * H, 0.105 * H)
  }

  const skinTex = skinTexture(skinHex)
  const bodySkin = new THREE.MeshStandardMaterial({ color: skinTex ? '#ffffff' : skinHex, map: skinTex, roughness: 0.7, metalness: 0 })
  const handSkin = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.7, metalness: 0 })
  const shape = shapeOf(info)
  const body = buildBody(bones, shape, bodySkin)
  const uniform = buildUniform(bones, body.skeleton, shape, info, colors)
  const headPart = buildHead(bones.Head, H, skinHex, looksOf(info.id))
  const hands = (['L', 'R'] as const).map((s) => buildHand(bones[`Hand${s}`], armLen, H, g, handSkin, s))

  // Skinned meshes CPU-skin every triangle on raycast: click-test the torso through one invisible capsule instead.
  for (const m of [body, uniform.jersey, uniform.shorts]) m.raycast = () => {}
  const r = 0.09 * g * H, proxyGeo = new THREE.CapsuleGeometry(r, 0.3 * H - 2 * r, 2, 8)
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false })
  const proxy = new THREE.Mesh(proxyGeo, proxyMat); proxy.name = 'ClickProxy'; proxy.position.y = -0.02 * H // hips (.53H) to neck (.83H); Chest is at .70H
  bones.Chest.add(proxy)

  const dispose = () => {
    proxy.removeFromParent(); proxyGeo.dispose(); proxyMat.dispose(); body.skeleton.dispose()
    body.removeFromParent(); body.geometry.dispose(); bodySkin.dispose(); skinTex?.dispose(); handSkin.dispose()
    hands.forEach((m) => { m.removeFromParent(); m.geometry.dispose() })
    headPart.dispose(); uniform.dispose()
  }
  return { root, bones, sockets, shoes: uniform.shoes, H, dispose }
}
