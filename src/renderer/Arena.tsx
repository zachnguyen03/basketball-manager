import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { Rng } from '../engine/rng'

const TIERS = 4
const TIER_D = 4
const TIER_H = 2.5
const CROWD = 3000
const LONG_Z = 32 // inner face of the sideline stands
const END_X = 58 // inner face of the baseline stands

interface Stand { axis: 'x' | 'z'; sign: 1 | -1; len: number }
const STANDS: Stand[] = [
  { axis: 'z', sign: 1, len: 116 }, { axis: 'z', sign: -1, len: 116 },
  { axis: 'x', sign: 1, len: 96 }, { axis: 'x', sign: -1, len: 96 },
]
const inner = (s: Stand) => (s.axis === 'z' ? LONG_Z : END_X)

function Environment() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    scene.environment = target.texture
    scene.environmentIntensity = 0.4
    return () => {
      scene.environment = null
      target.dispose()
      room.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return null
}

function Crowd() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const anim = useMemo(() => {
    const rng = new Rng(2024)
    const baseY = new Float32Array(CROWD)
    const phase = new Float32Array(CROWD)
    const speed = new Float32Array(CROWD)
    return { rng, baseY, phase, speed }
  }, [])

  useEffect(() => {
    const m = ref.current!
    const { rng, baseY, phase, speed } = anim
    const col = new THREE.Color()
    const dummy = new THREE.Object3D()
    for (let i = 0; i < CROWD; i++) {
      const st = STANDS[rng.weighted(STANDS.map((s) => ({ w: s.len })))]
      const tier = rng.int(0, TIERS - 1)
      const along = rng.range(-st.len / 2, st.len / 2)
      const depth = inner(st) + tier * TIER_D + rng.range(0.6, TIER_D - 0.6)
      const y = TIER_H * (tier + 1) + 0.7
      dummy.position.set(st.axis === 'z' ? along : st.sign * depth, y, st.axis === 'z' ? st.sign * depth : along)
      dummy.scale.set(0.9, 1.4, 0.7)
      dummy.updateMatrix()
      m.setMatrixAt(i, dummy.matrix)
      m.setColorAt(i, col.setHSL(rng.next(), rng.range(0.15, 0.35), rng.range(0.14, 0.3)))
      baseY[i] = y
      phase[i] = rng.range(0, Math.PI * 2)
      speed[i] = rng.range(1.2, 3)
    }
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  }, [anim])

  useFrame(({ clock }) => {
    const m = ref.current
    if (!m) return
    const t = clock.elapsedTime
    const a = m.instanceMatrix.array as Float32Array
    for (let i = 0; i < CROWD; i++) a[i * 16 + 13] = anim.baseY[i] + 0.12 * Math.max(0, Math.sin(t * anim.speed[i] + anim.phase[i]))
    m.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, CROWD]} frustumCulled={false}>
      <boxGeometry />
      <meshStandardMaterial roughness={1} />
    </instancedMesh>
  )
}

export function Arena() {
  return (
    <group>
      <Environment />
      <hemisphereLight args={['#aab4d0', '#1a1c24', 0.35]} />
      <ambientLight color="#ffd9b0" intensity={0.25} />
      {[[-12, true], [12, true], [-34, false], [34, false]].map(([x, shadow]) => (
        <spotLight
          key={x as number} position={[x as number, 55, 0]} angle={0.7} penumbra={0.5} intensity={2200} decay={2}
          castShadow={shadow as boolean} shadow-mapSize={[2048, 2048]} shadow-bias={-0.0005} shadow-camera-near={10} shadow-camera-far={120}
        />
      ))}

      {STANDS.flatMap((st) =>
        Array.from({ length: TIERS }, (_, k) => {
          const c = inner(st) + k * TIER_D + TIER_D / 2
          const h = TIER_H * (k + 1)
          return (
            <mesh
              key={`${st.axis}${st.sign}${k}`}
              position={st.axis === 'z' ? [0, h / 2, st.sign * c] : [st.sign * c, h / 2, 0]}
            >
              <boxGeometry args={st.axis === 'z' ? [st.len, h, TIER_D] : [TIER_D, h, st.len]} />
              <meshStandardMaterial color={k % 2 ? '#171a22' : '#1d212b'} roughness={0.95} />
            </mesh>
          )
        }),
      )}
      <Crowd />

      {/* scorer's table, near side */}
      <mesh position={[0, 1.5, 28.5]}>
        <boxGeometry args={[20, 3, 2.5]} />
        <meshStandardMaterial color="#232a38" roughness={0.6} />
      </mesh>
      <mesh position={[0, 3.05, 28.5]}>
        <boxGeometry args={[20.2, 0.1, 2.7]} />
        <meshStandardMaterial color="#8a93a8" roughness={0.4} />
      </mesh>
    </group>
  )
}
