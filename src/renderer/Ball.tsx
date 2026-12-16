import { useImperativeHandle, useMemo, useRef, type Ref } from 'react'
import * as THREE from 'three'
import { BALL_R } from '../engine/court'
import type { Game } from '../engine/types'
import type { Snap } from '../loop'
import type { PlayerHandle } from './player/Player'
const _l = new THREE.Vector3(), _r = new THREE.Vector3()

export interface BallHandle {
  /** Rendered position (three coords), valid after update(). */
  pos: THREE.Vector3
  /** Call after every Player.update: the ball reads the animated hand sockets. dt = sim seconds already × speed. */
  update(g: Game, s: Snap, players: PlayerHandle[], dt: number): void
}

const TAU_FLIGHT = 0.05 // error decay leaving a hand: the ball blends from the real hand into the engine path
const TAU_CATCH = 0.06 // ...and into the hand on a catch

function ballTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas'); c.width = 512; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#d9622b'; g.fillRect(0, 0, 512, 256)
  g.strokeStyle = '#141414'; g.lineWidth = 5
  g.beginPath()
  g.moveTo(0, 128); g.lineTo(512, 128) // equator
  for (const x of [0, 256, 512]) { g.moveTo(x, 0); g.lineTo(x, 256) } // meridians
  for (const x of [128, 384]) { // side seams
    g.moveTo(x, 0)
    for (let y = 0; y <= 256; y += 8) g.lineTo(x + 26 * Math.sin((y / 256) * Math.PI * 2), y)
  }
  g.stroke()
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}


export function Ball({ ref }: { ref?: Ref<BallHandle> }) {
  const mesh = useRef<THREE.Mesh>(null)
  const map = useMemo(ballTexture, [])
  const st = useRef({ key: '', init: false, tau: TAU_CATCH, vis: new THREE.Vector3(), err: new THREE.Vector3(), tgt: new THREE.Vector3() }).current

  useImperativeHandle(ref, () => ({
    pos: st.vis,
    update(g, s, players, dt) {
      const b = g.ball, t = st.tgt
      let key: string = b.mode
      if (b.mode === 'held' || b.mode === 'dribble') {
        key = b.mode + b.holder
        const h = players[g.players.findIndex((p) => p.id === b.holder)].animator
        const d = b.mode === 'dribble' ? h.dribbleBall() : null
        if (d) t.copy(d)
        else {
          const l = h.socket('L', _l), r = h.socket('R', _r)
          t.copy(b.hand === 'L' ? l : r)
          if (b.mode === 'held') { // two hands on it: blend hand -> midpoint as the hands close (no pop on a one-hand release)
            const w = THREE.MathUtils.smootherstep(1.4 - l.distanceTo(r), 0.1, 0.5)
            t.lerp(_l.add(_r).multiplyScalar(0.5), w)
          }
        }
      } else t.set(s.ball.x, s.ball.z, -s.ball.y)

      if (key !== st.key) {
        st.key = key
        st.tau = b.mode === 'flight' ? TAU_FLIGHT : TAU_CATCH
        if (st.init) st.err.copy(st.vis).sub(t)
        else st.err.set(0, 0, 0)
      }
      st.init = true
      st.err.multiplyScalar(Math.exp(-dt / st.tau))
      st.vis.copy(t).add(st.err)
      mesh.current?.position.copy(st.vis)
    },
  }), [st])

  return (
    <mesh ref={mesh} castShadow>
      <sphereGeometry args={[BALL_R, 24, 16]} />
      <meshStandardMaterial map={map} color={map ? '#ffffff' : '#d9622b'} roughness={0.6} />
    </mesh>
  )
}
