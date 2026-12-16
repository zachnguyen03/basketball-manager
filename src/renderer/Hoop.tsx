import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { BOARD_BOTTOM, BOARD_FROM_BASELINE, BOARD_H, BOARD_W, HALF_L, RIM_FROM_BASELINE, RIM_H, RIM_R, RIM_TUBE, type Side } from '../engine/court'

const STRANDS = 12
const RINGS = 6
const NET_LEN = 1.5
const NET_R_BOTTOM = 0.45
const OMEGA = 14
const ZETA = 0.25
const RIM_X = HALF_L - RIM_FROM_BASELINE
const BOARD_X = HALF_L - BOARD_FROM_BASELINE
const BOARD_FRONT = BOARD_X - 0.05

/** Net displacement per basket (ft, positive = stretched down) and its velocity. */
const net: Record<Side, { x: number; v: number }> = { [1]: { x: 0, v: 0 }, [-1]: { x: 0, v: 0 } }

/** Jolt a net: damped spring (ω 14, ζ .25) swings and stretches it, then it settles. Strength ~1 = a clean make. */
export function kickNet(side: Side, strength: number): void {
  net[side].v += strength * 4
}

function Frame({ w, h, t, y }: { w: number; h: number; t: number; y: number }) {
  const m = <meshStandardMaterial color="#ffffff" roughness={0.6} />
  return (
    <group position={[BOARD_FRONT - 0.005, y, 0]}>
      <mesh position={[0, h / 2 - t / 2, 0]}><boxGeometry args={[0.02, t, w]} />{m}</mesh>
      <mesh position={[0, -h / 2 + t / 2, 0]}><boxGeometry args={[0.02, t, w]} />{m}</mesh>
      <mesh position={[0, 0, w / 2 - t / 2]}><boxGeometry args={[0.02, h, t]} />{m}</mesh>
      <mesh position={[0, 0, -w / 2 + t / 2]}><boxGeometry args={[0.02, h, t]} />{m}</mesh>
    </group>
  )
}

/** One basket. Built for the +x end; the −x end is the same group mirrored. */
export function Hoop({ side }: { side: Side }) {
  const { geo, base } = useMemo(() => {
    const base = new Float32Array(RINGS * STRANDS * 3)
    for (let i = 0; i < RINGS; i++) {
      const r = RIM_R + (NET_R_BOTTOM - RIM_R) * (i / (RINGS - 1))
      for (let s = 0; s < STRANDS; s++) {
        const a = (s / STRANDS) * Math.PI * 2
        base.set([Math.cos(a) * r, -NET_LEN * (i / (RINGS - 1)), Math.sin(a) * r], (i * STRANDS + s) * 3)
      }
    }
    const idx: number[] = []
    for (let i = 0; i < RINGS; i++) {
      for (let s = 0; s < STRANDS; s++) {
        idx.push(i * STRANDS + s, i * STRANDS + ((s + 1) % STRANDS))
        if (i < RINGS - 1) idx.push(i * STRANDS + s, (i + 1) * STRANDS + s)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3))
    geo.setIndex(idx)
    return { geo, base }
  }, [])
  const settled = useRef(true)

  useFrame((_, dt) => {
    const n = net[side]
    if (settled.current && Math.abs(n.v) < 1e-6) return
    const steps = Math.ceil(Math.min(dt, 0.1) / (1 / 240))
    const h = Math.min(dt, 0.1) / steps
    for (let k = 0; k < steps; k++) {
      n.v += (-OMEGA * OMEGA * n.x - 2 * ZETA * OMEGA * n.v) * h
      n.x += n.v * h
    }
    settled.current = Math.abs(n.x) < 1e-4 && Math.abs(n.v) < 1e-4
    if (settled.current) { n.x = 0; n.v = 0 }
    const pos = geo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < RINGS; i++) {
      const w = i / (RINGS - 1)
      for (let s = 0; s < STRANDS; s++) {
        const j = (i * STRANDS + s) * 3
        pos.setXYZ(
          j / 3,
          base[j] + n.x * w * 0.3, // sway toward the baseline
          base[j + 1] - n.x * w * 1.5, // stretch down
          base[j + 2],
        )
      }
    }
    pos.needsUpdate = true
  })

  return (
    <group scale={[side, 1, 1]}>
      {/* padded base + stanchion arm */}
      <mesh position={[HALF_L + 4, 6, 0]}>
        <boxGeometry args={[2, 12, 3.5]} />
        <meshStandardMaterial color="#1a1f2b" roughness={0.8} />
      </mesh>
      <mesh position={[(BOARD_X + HALF_L + 3.5) / 2, 11, 0]}>
        <boxGeometry args={[HALF_L + 3.5 - BOARD_X, 0.5, 0.5]} />
        <meshStandardMaterial color="#2b3140" roughness={0.5} metalness={0.5} />
      </mesh>
      {/* backboard */}
      <mesh position={[BOARD_X, BOARD_BOTTOM + BOARD_H / 2, 0]}>
        <boxGeometry args={[0.1, BOARD_H, BOARD_W]} />
        <meshPhysicalMaterial color="#cfe6ff" transparent opacity={0.25} roughness={0.05} />
      </mesh>
      <Frame w={BOARD_W} h={BOARD_H} t={0.12} y={BOARD_BOTTOM + BOARD_H / 2} />
      <Frame w={2} h={1.5} t={0.1} y={RIM_H + 0.75} />
      {/* bracket + rim */}
      <mesh position={[(BOARD_FRONT + RIM_X + RIM_R) / 2, RIM_H, 0]}>
        <boxGeometry args={[BOARD_FRONT - (RIM_X + RIM_R), 0.12, 0.5]} />
        <meshStandardMaterial color="#ff5a1f" roughness={0.4} metalness={0.4} />
      </mesh>
      <mesh position={[RIM_X, RIM_H, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[RIM_R, RIM_TUBE, 10, 32]} />
        <meshStandardMaterial color="#ff5a1f" roughness={0.4} metalness={0.4} />
      </mesh>
      <lineSegments position={[RIM_X, RIM_H, 0]} geometry={geo} frustumCulled={false}>
        <lineBasicMaterial color="#ffffff" transparent opacity={0.85} />
      </lineSegments>
    </group>
  )
}
