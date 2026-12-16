import { useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { attackSide } from '../engine/court'
import { DT, attackHoop, holder } from '../engine/game'
import type { Game } from '../engine/types'
import { interp, pushEvents, runner, type Snap } from '../loop'
import { useUi } from '../ui/store'
import { Ball, type BallHandle } from './Ball'
import { Overlay } from './Overlay'
import { Scene } from './Scene'
import { kickNet } from './Hoop'
import { BroadcastCamera, camFeed, type CamState } from './camera/BroadcastCamera'
import { Player, type PlayerHandle } from './player/Player'

const IDX = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const NET_KICK = { make: 1, swish: 0.3, rim: 0.4 } as const
const _prevBall = new THREE.Vector3(), _eb = new THREE.Vector3()

function camState(g: Game): CamState {
  if (g.phase === 'freethrow') return 'ft'
  if (g.phase === 'dead' || g.phase === 'final') return 'dead'
  const h = holder(g)
  if (g.phase !== 'live') return 'set'
  if (!h) return g.play?.type === 'fastbreak' ? 'break' : 'set' // ball in flight: don't pump the FOV on every pass
  const hp = attackHoop(g, h.team), dx = hp.x - h.pos.x, dy = hp.y - h.pos.y, d = Math.hypot(dx, dy)
  const speed = Math.hypot(h.vel.x, h.vel.y)
  if (d < 14 && h.vel.x * dx + h.vel.y * dy > 0 && speed > 3) return 'drive'
  if (g.play?.type === 'post' && d < 12 && speed < 3) return 'post'
  return g.play?.type === 'fastbreak' ? 'break' : 'set'
}

/** Live match: court, 10 players, ball, overlays, camera. One useFrame runs the sim and then renders from it. */
export function MatchScene() {
  const players = useRef<PlayerHandle[]>([])
  const ball = useRef<BallHandle>(null)
  const loop = useRef({ steps: useUi.getState().stepRequest, frames: 0, hz: 0, settled: false }).current
  const quality = useUi((u) => u.quality), camera = useUi((u) => u.camera)

  // Priority −1: run before BroadcastCamera's frame so it reads this frame's camFeed (also on its first, snapping frame).
  useFrame((_, rawDt) => {
    const ui = useUi.getState()
    let alpha = 1, dt = 0
    if (!runner.paused) {
      const r = runner.advance(rawDt)
      alpha = r.alpha; dt = Math.min(rawDt, 0.25) * runner.speed
      pushEvents(r.events); netKicks(r.events)
      loop.steps = ui.stepRequest
    } else {
      for (; loop.steps < ui.stepRequest; loop.steps++) { const ev = runner.stepOnce(); dt += DT; pushEvents(ev); netKicks(ev) }
    }
    const g = runner.game, s = interp(runner.prev, g, alpha)
    _eb.set(s.ball.x, s.ball.z, -s.ball.y)
    const hs = players.current
    if (hs.length < 10 || !ball.current) return
    // First frame (e.g. after a URL warp): run the poses to steady state so upper-body modes and hold IK have faded in.
    for (let k = loop.settled ? 1 : 20; k > 0; k--) {
      const d = loop.settled ? dt : DT
      for (let i = 0; i < 10; i++) hs[i].update(g, s, _eb, d, alpha)
      ball.current.update(g, s, hs, d)
    }
    loop.settled = true
    writeCam(g, s, ball.current.pos, ui.selectedId)

    loop.hz += rawDt
    if (ui.selectedId && loop.hz >= 0.1) {
      loop.hz = 0
      const i = g.players.findIndex((p) => p.id === ui.selectedId)
      if (i >= 0) {
        const an = hs[i].animator
        ui.setWeights({ ...an.weights(), ...Object.fromEntries([...an.missing()].map((n) => [`missing.${n}`, 1])) })
      }
    }
    if (++loop.frames === 3) (window as unknown as { __ready: boolean }).__ready = true
  }, -1)

  return (
    <>
      <Scene quality={quality} />
      {IDX.map((i) => <Player key={i} idx={i} ref={(h) => { if (h) players.current[i] = h }} />)}
      <Ball ref={ball} />
      <Overlay />
      <BroadcastCamera mode={camera} />
    </>
  )
}

function netKicks(events: { type: string; side?: 1 | -1 }[]): void {
  for (const e of events) if (e.side && e.type in NET_KICK) kickNet(e.side, NET_KICK[e.type as keyof typeof NET_KICK])
}

function writeCam(g: Game, s: Snap, ballPos: THREE.Vector3, selectedId: string | null): void {
  let ax = 0, az = 0
  for (let i = 0; i < 10; i++) { ax += s.pos[i].x; az -= s.pos[i].y }
  camFeed.focus.set(0.6 * ballPos.x + 0.04 * ax, 0, 0.6 * ballPos.z + 0.04 * az)
  _prevBall.set(g.ballPos.x - runner.prev.ball.x, g.ballPos.z - runner.prev.ball.z, -(g.ballPos.y - runner.prev.ball.y)).multiplyScalar(1 / DT)
  camFeed.ballVel.copy(_prevBall)
  camFeed.state = camState(g)
  const sel = selectedId ? g.players.findIndex((p) => p.id === selectedId) : -1
  if (sel >= 0) {
    camFeed.follow ??= new THREE.Vector3()
    camFeed.follow.set(s.pos[sel].x, s.z[sel], -s.pos[sel].y)
  } else camFeed.follow = null
  camFeed.attackSide = attackSide(g.possession, g.quarter)
}
