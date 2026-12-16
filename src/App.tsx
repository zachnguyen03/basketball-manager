import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'

export default function App() {
  return (
    <div className="relative h-full w-full">
      <Canvas shadows dpr={[1, 2]} camera={{ fov: 30, position: [0, 26, 57], near: 0.5, far: 800 }}>
        <hemisphereLight args={['#ffffff', '#445566', 1.2]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[94, 50]} />
          <meshStandardMaterial color="#d2b48c" />
        </mesh>
        <OrbitControls />
      </Canvas>
      <div className="pointer-events-none absolute left-4 top-4 text-sm font-semibold text-white/80">
        NBA Manager · Phase 1
      </div>
    </div>
  )
}
