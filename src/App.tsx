import { Canvas } from '@react-three/fiber'
import AnimationLab from './renderer/AnimationLab'
import { MatchScene } from './renderer/MatchScene'
import { pushEvents, runner } from './loop'
import { MatchHud } from './ui/MatchHud'
import { useUi } from './ui/store'
import type { CamMode } from './renderer/camera/BroadcastCamera'

const q = new URLSearchParams(location.search)

/** `?seed=&warp=<sec>&cam=&paused=1&sel=<playerId>` (screenshots; `?match=<sec>` = warp + paused). Warps the engine headless, then renders from there. */
function bootFromUrl(): void {
  if (q.has('lab')) return
  const ui = useUi.getState()
  const warp = Number(q.get('warp') ?? q.get('match') ?? 0)
  if (q.has('seed')) { ui.setSeed(Number(q.get('seed'))); ui.newGame() }
  if (q.has('cam')) ui.setCamera(q.get('cam') as CamMode)
  if (q.has('sel')) ui.select(q.get('sel'))
  if (warp > 0) { pushEvents(runner.warp(warp)); ui.sync() }
  if (q.get('paused') === '1' || q.has('match')) ui.setPaused(true)
}
bootFromUrl()

export default function App() {
  if (q.has('lab')) return <AnimationLab />
  return (
    <div className="relative h-full w-full">
      <Canvas shadows="percentage" dpr={[1, 2]} camera={{ fov: 30, position: [0, 26, 57], near: 0.5, far: 800 }}>
        <MatchScene />
      </Canvas>
      <MatchHud />
    </div>
  )
}
