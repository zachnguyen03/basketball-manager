import { useEffect, useRef, type ComponentRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'

export type CamMode = 'broadcast' | 'high' | 'baseline' | 'follow' | 'free'
export type CamState = 'set' | 'drive' | 'post' | 'break' | 'ft' | 'dead'

/** Written by the match loop (three coords), read by the camera. */
export const camFeed: {
  focus: THREE.Vector3
  ballVel: THREE.Vector3
  state: CamState
  follow: THREE.Vector3 | null
  attackSide: 1 | -1
} = { focus: new THREE.Vector3(), ballVel: new THREE.Vector3(), state: 'set', follow: null, attackSide: 1 }

const W_POS = 3.0
const W_FOV = 2.0
const FOV: Record<CamState, number> = { set: 30, drive: 25, post: 25, break: 34, ft: 26, dead: 30 }

/** Critically damped spring on a scalar (exact step). */
function spring(x: number, v: number, target: number, w: number, dt: number): [number, number] {
  const d = x - target
  const j = v + w * d
  const e = Math.exp(-w * dt)
  return [target + (d + j * dt) * e, (v - w * j * dt) * e]
}

function springVec(x: THREE.Vector3, v: THREE.Vector3, target: THREE.Vector3, w: number, dt: number) {
  for (const k of ['x', 'y', 'z'] as const) [x[k], v[k]] = spring(x[k], v[k], target[k], w, dt)
}

const PAINT = (side: 1 | -1) => new THREE.Vector3(side * 37.5, 0, 0)

export function BroadcastCamera({ mode }: { mode: CamMode }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null)
  const sim = useRef({
    init: false, pos: new THREE.Vector3(), posV: new THREE.Vector3(), look: new THREE.Vector3(), lookV: new THREE.Vector3(),
    fov: 30, fovV: 0,
  }).current
  const tp = useRef(new THREE.Vector3()).current
  const tl = useRef(new THREE.Vector3()).current

  // Entering free mode: aim OrbitControls at the current look target before its first update, so the view doesn't snap.
  useEffect(() => {
    if (mode !== 'free' || !controls.current) return
    controls.current.target.copy(sim.look)
    controls.current.update()
  }, [mode, sim])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    const { focus, ballVel, state, follow, attackSide } = camFeed
    if (mode === 'free') {
      // Springs track the camera so leaving free mode continues from where the user left it.
      sim.pos.copy(camera.position); sim.posV.set(0, 0, 0)
      if (controls.current) sim.look.copy(controls.current.target)
      sim.lookV.set(0, 0, 0); sim.fov = camera.fov; sim.fovV = 0
      return
    }

    let fov = FOV[state]
    if (mode === 'broadcast') {
      const fx = focus.x + (state === 'break' ? ballVel.x * 0.5 : 0)
      const fz = focus.z + (state === 'break' ? ballVel.z * 0.5 : 0)
      tp.set(fx * 0.85, 26, 57)
      tl.set(fx, 4, -fz * 0.3)
    } else if (mode === 'high') {
      tp.set(focus.x * 0.8, 42, 62)
      tl.set(focus.x, 0, -focus.z * 0.3)
      fov = 32
    } else if (mode === 'baseline') {
      tp.set(attackSide * 52, 16, 36) // off-axis: the basket support stands dead centre behind the baseline
      tl.copy(PAINT(attackSide))
      fov = 30
    } else {
      const f = follow ?? focus
      tp.set(f.x - attackSide * 18, f.y + 11, f.z)
      tl.set(f.x + attackSide * 4, f.y + 3.5, f.z)
      fov = 36
    }

    if (!sim.init) {
      sim.init = true
      sim.pos.copy(tp); sim.look.copy(tl); sim.fov = fov
    } else {
      springVec(sim.pos, sim.posV, tp, W_POS, dt)
      springVec(sim.look, sim.lookV, tl, W_POS, dt)
      ;[sim.fov, sim.fovV] = spring(sim.fov, sim.fovV, fov, W_FOV, dt)
    }
    camera.position.copy(sim.pos)
    camera.lookAt(sim.look)
    if (Math.abs(camera.fov - sim.fov) > 1e-4) { camera.fov = sim.fov; camera.updateProjectionMatrix() }
  })

  return <OrbitControls ref={controls} enabled={mode === 'free'} />
}
