import { useMemo } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { MeshReflectorMaterial } from '@react-three/drei'
import { Rng } from '../engine/rng'
import {
  CENTER_R, CORNER_LEN, FT_FROM_BASELINE, HALF_L, HALF_W, KEY_W, RESTRICTED_R, RIM_FROM_BASELINE, THREE_CORNER, THREE_R,
  fromUV, hoop, type Side,
} from '../engine/court'
import type { TeamInfo } from '../engine/types'

export type Quality = 'high' | 'low'

const TEX_W = 4096
const TEX_H = 2179
const PX = TEX_W / (2 * HALF_L) // pixels per foot
const LINE_W = 2 / 12
const SIDES: Side[] = [1, -1]

function drawCourt(home: Pick<TeamInfo, 'primary' | 'abbr'>): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = TEX_W
  c.height = TEX_H
  const ctx = c.getContext('2d')!
  const rng = new Rng(7)

  // Maple planks, drawn in pixel space.
  const plankH = 0.25 * PX
  for (let y = 0; y < TEX_H; y += plankH) {
    let x = -rng.range(0, 8 * PX)
    while (x < TEX_W) {
      const w = rng.range(4, 10) * PX
      ctx.fillStyle = `hsl(${rng.range(33, 39)} ${rng.range(52, 64)}% ${rng.range(58, 68)}%)`
      ctx.fillRect(x, y, w, plankH)
      ctx.fillStyle = 'rgba(90,55,20,0.35)'
      ctx.fillRect(x, y, w, 1)
      ctx.fillRect(x, y, 1, plankH)
      x += w
    }
  }

  // Engine coordinates from here on: 1 unit = 1 ft, origin center court, y up on screen = engine +y.
  ctx.setTransform(PX, 0, 0, -PX, HALF_L * PX, HALF_W * PX)
  ctx.lineWidth = LINE_W
  ctx.strokeStyle = '#ffffff'
  ctx.fillStyle = '#ffffff'
  const P = (side: Side, u: number, v: number) => fromUV(side, u, v)
  const line = (side: Side, u0: number, v0: number, u1: number, v1: number) => {
    const a = P(side, u0, v0), b = P(side, u1, v1)
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
  }
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number, dash = false) => {
    ctx.setLineDash(dash ? [0.6, 0.6] : [])
    ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke()
    ctx.setLineDash([])
  }

  // Boundary, halfcourt line, center circle with home mark.
  ctx.strokeRect(-HALF_L + LINE_W / 2, -HALF_W + LINE_W / 2, 2 * HALF_L - LINE_W, 2 * HALF_W - LINE_W)
  ctx.beginPath(); ctx.moveTo(0, -HALF_W); ctx.lineTo(0, HALF_W); ctx.stroke()
  arc(0, 0, CENTER_R, 0, Math.PI * 2)
  ctx.save()
  ctx.scale(1, -1) // undo the y flip so text reads upright
  ctx.globalAlpha = 0.85
  ctx.fillStyle = home.primary
  ctx.font = `bold ${CENTER_R * 0.8}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(home.abbr, 0, 0)
  ctx.restore()

  for (const side of SIDES) {
    const face = side === 1 ? Math.PI : 0 // direction from the hoop toward midcourt
    const h = hoop(side)

    // Painted key at 85% so the planks show through.
    const k0 = P(side, 0, -KEY_W / 2), k1 = P(side, FT_FROM_BASELINE, KEY_W / 2)
    ctx.globalAlpha = 0.85
    ctx.fillStyle = home.primary
    ctx.fillRect(Math.min(k0.x, k1.x), Math.min(k0.y, k1.y), Math.abs(k1.x - k0.x), Math.abs(k1.y - k0.y))
    ctx.globalAlpha = 1
    ctx.strokeRect(Math.min(k0.x, k1.x), Math.min(k0.y, k1.y), Math.abs(k1.x - k0.x), Math.abs(k1.y - k0.y))

    // Free-throw circle: solid toward midcourt, dashed inside the key.
    const ft = P(side, FT_FROM_BASELINE, 0)
    arc(ft.x, ft.y, CENTER_R, face - Math.PI / 2, face + Math.PI / 2)
    arc(ft.x, ft.y, CENTER_R, face + Math.PI / 2, face + (3 * Math.PI) / 2, true)

    // Restricted-area arc, backboard-side tails to the baseline direction.
    arc(h.x, h.y, RESTRICTED_R, face - Math.PI / 2, face + Math.PI / 2)
    const rimU = RIM_FROM_BASELINE
    line(side, rimU - 1.25, -RESTRICTED_R, rimU, -RESTRICTED_R)
    line(side, rimU - 1.25, RESTRICTED_R, rimU, RESTRICTED_R)

    // Three-point: corner lines run to where they meet the arc.
    const arcU = rimU + Math.sqrt(THREE_R ** 2 - THREE_CORNER ** 2)
    line(side, 0, -THREE_CORNER, Math.max(arcU, CORNER_LEN), -THREE_CORNER)
    line(side, 0, THREE_CORNER, Math.max(arcU, CORNER_LEN), THREE_CORNER)
    const a = Math.asin(THREE_CORNER / THREE_R)
    arc(h.x, h.y, THREE_R, face - a, face + a)

    // Lane hash marks and block marks.
    for (const u of [7, 8, 11, 14, 17]) {
      line(side, u, KEY_W / 2, u, KEY_W / 2 + 0.7)
      line(side, u, -KEY_W / 2, u, -KEY_W / 2 - 0.7)
    }
    line(side, 4, KEY_W / 2, 4, KEY_W / 2 + 0.7)
    line(side, 4, -KEY_W / 2, 4, -KEY_W / 2 - 0.7)
  }
  return c
}

export function Court({ quality, home }: { quality: Quality; home: Pick<TeamInfo, 'primary' | 'abbr'> }) {
  const gl = useThree((s) => s.gl)
  const map = useMemo(() => {
    const t = new THREE.CanvasTexture(drawCourt(home))
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = gl.capabilities.getMaxAnisotropy()
    return t
  }, [home, gl])

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[2 * HALF_L, 2 * HALF_W]} />
        {quality === 'high' ? (
          <MeshReflectorMaterial
            map={map} resolution={1024} mirror={0.35} blur={[400, 100]} mixBlur={1} mixStrength={1.2}
            roughness={0.55} metalness={0} depthScale={0.6}
          />
        ) : (
          <meshStandardMaterial map={map} roughness={0.45} />
        )}
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[120, 80]} />
        <meshStandardMaterial color="#0b0d12" roughness={0.9} />
      </mesh>
    </group>
  )
}
