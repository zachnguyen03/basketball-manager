import { Canvas } from '@react-three/fiber'
import AnimationLab from './renderer/AnimationLab'
import { Scene } from './renderer/Scene'
import { MatchHud } from './ui/MatchHud'
import { useUi } from './ui/store'

export default function App() {
  const camera = useUi((s) => s.camera), quality = useUi((s) => s.quality)
  if (new URLSearchParams(location.search).has('lab')) return <AnimationLab />
  return (
    <div className="relative h-full w-full">
      <Canvas shadows="percentage" dpr={[1, 2]} camera={{ fov: 30, position: [0, 26, 57], near: 0.5, far: 800 }}>
        <Scene mode={camera} quality={quality} />
      </Canvas>
      <MatchHud />
    </div>
  )
}
