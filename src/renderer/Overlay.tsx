import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { Html, Line } from '@react-three/drei'
import { FT_FROM_BASELINE, KEY_W, SPOTS, THREE_CORNER, THREE_R, fromUV, hoop, type Side } from '../engine/court'
import type { Game } from '../engine/types'
import { runner } from '../loop'
import { useUi } from '../ui/store'

const Y = 0.1

/** Up to `max` line segments whose endpoints `fill` writes (three coords) each frame; returns the segment count. */
function Segments({ max, color, fill }: { max: number; color: string; fill: (pos: Float32Array, g: Game) => number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 6), 3))
    return g
  }, [max])
  useEffect(() => () => geo.dispose(), [geo])
  useFrame(() => {
    const n = fill((geo.attributes.position as THREE.BufferAttribute).array as Float32Array, runner.game)
    geo.setDrawRange(0, n * 2)
    geo.attributes.position.needsUpdate = true
  })
  return <lineSegments geometry={geo} frustumCulled={false} renderOrder={5}><lineBasicMaterial color={color} depthTest={false} transparent opacity={0.9} /></lineSegments>
}

const seg = (pos: Float32Array, n: number, ax: number, ay: number, bx: number, by: number) => {
  pos.set([ax, Y, -ay, bx, Y, -by], n * 6)
}

function Label({ i }: { i: number }) {
  const group = useRef<THREE.Group>(null), div = useRef<HTMLDivElement>(null)
  useFrame(() => {
    const p = runner.game.players[i]
    group.current?.position.set(p.pos.x, 7.5, -p.pos.y)
    if (div.current && div.current.textContent !== p.role) div.current.textContent = p.role
  })
  return (
    <group ref={group}>
      <Html center style={{ pointerEvents: 'none' }}>
        <div ref={div} className="whitespace-nowrap rounded bg-black/60 px-1 text-[9px] leading-tight text-amber-300" />
      </Html>
    </group>
  )
}

const arc = (side: Side): THREE.Vector3[] => {
  const pts: THREE.Vector3[] = [], c = hoop(side), a0 = Math.asin(THREE_CORNER / THREE_R)
  const tt = (x: number, y: number) => new THREE.Vector3(x, Y, -y)
  pts.push(tt(fromUV(side, 0, -THREE_CORNER).x, fromUV(side, 0, -THREE_CORNER).y))
  for (let k = 0; k <= 32; k++) {
    const a = -a0 + (2 * a0 * k) / 32
    pts.push(tt(c.x - side * THREE_R * Math.cos(a), side * THREE_R * Math.sin(a)))
  }
  pts.push(tt(fromUV(side, 0, THREE_CORNER).x, fromUV(side, 0, THREE_CORNER).y))
  return pts
}
const paint = (side: Side): THREE.Vector3[] =>
  ([[0, -1], [FT_FROM_BASELINE, -1], [FT_FROM_BASELINE, 1], [0, 1], [0, -1]] as const).map(([u, v]) => {
    const p = fromUV(side, u, (v * KEY_W) / 2)
    return new THREE.Vector3(p.x, Y, -p.y)
  })

function Zones() {
  const spots = useMemo(() => ([1, -1] as Side[]).flatMap((side) => Object.values(SPOTS).map(([u, v]) => fromUV(side, u, v))), [])
  return (
    <>
      {([1, -1] as Side[]).map((side) => (
        <group key={side}>
          <Line points={arc(side)} color="#fbbf24" lineWidth={3} depthTest={false} renderOrder={5} />
          <Line points={paint(side)} color="#38bdf8" lineWidth={3} depthTest={false} renderOrder={5} />
        </group>
      ))}
      {spots.map((p, i) => (
        <mesh key={i} position={[p.x, Y, -p.y]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5}>
          <circleGeometry args={[0.45, 16]} />
          <meshBasicMaterial color="#f43f5e" depthTest={false} transparent opacity={0.8} />
        </mesh>
      ))}
    </>
  )
}

/** Debug overlays driven by the store toggles (the skeleton toggle lives on each Player). */
export function Overlay() {
  const o = useUi((s) => s.overlays)
  return (
    <>
      {o.targets && (
        <>
          <Segments max={10} color="#22d3ee" fill={(pos, g) => {
            g.players.forEach((p, i) => seg(pos, i, p.pos.x, p.pos.y, p.target.x, p.target.y))
            return g.players.length
          }} />
          {[...Array(10).keys()].map((i) => <Label key={i} i={i} />)}
        </>
      )}
      {o.assignments && (
        <Segments max={10} color="#f87171" fill={(pos, g) => {
          let n = 0
          for (const p of g.players) {
            const m = p.guarding && g.players.find((q) => q.id === p.guarding)
            if (m) seg(pos, n++, p.pos.x, p.pos.y, m.pos.x, m.pos.y)
          }
          return n
        }} />
      )}
      {o.zones && <Zones />}
    </>
  )
}
