import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { BALL_R } from '../engine/court'
import type { Action, PlayerInfo } from '../engine/types'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { Court } from './Court'
import { buildLibrary } from './player/clips'
import { buildRig } from './player/rig'
import { Animator } from './player/animator'

type Mode = 'clip' | 'loco' | 'dribble'
type View = 'side' | 'front' | '34' | 'back'
type Upper = 'armSwing' | 'dribble' | 'hold' | 'defense'
const NONE: Action = { kind: 'none', variant: '', hand: 'R', start: 0, end: 0, keys: {}, jumpHeight: 0 }
const VIEWS: Record<View, [number, number, number]> = { side: [1, 0.1, 0], front: [0, 0.1, 1], '34': [0.62, 0.22, 0.75], back: [0, 0.1, -1] }
const IK_BALL = new THREE.Vector3(0, 3.6, 1.1)

interface Lab {
  mode: Mode; clip: string; b: string; u: number | null; t: number; frozen: boolean; playing: boolean; loop: boolean; timeScale: number
  xfDur: number; xfToken: number; speed: number; dir: number; upper: Upper; ik: boolean; skeleton: boolean; hIn: number; view: View
}

const q = new URLSearchParams(location.search)
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d)
const initial = (): Lab => {
  const clip = q.get('clip') ?? 'idle'
  const mode = (q.get('mode') as Mode) ?? (clip.startsWith('dribble') ? 'dribble' : 'clip')
  return {
    mode, clip, b: q.get('b') ?? 'sprint', u: q.has('u') ? num('u', 0) : null, t: num('t', 0), frozen: q.has('t'), playing: !q.has('t'), loop: true,
    timeScale: 1, xfDur: 0.3, xfToken: 0, speed: num('speed', 0), dir: num('dir', 0), upper: (q.get('upper') as Upper) ?? 'armSwing',
    ik: q.has('ik'), skeleton: q.has('skeleton'), hIn: num('h', 78), view: (q.get('view') as View) ?? '34',
  }
}

function info(hIn: number): PlayerInfo {
  const r = { speed: 70, accel: 70, vertical: 70, strength: 70, finishing: 70, dunk: 70, close: 70, mid: 70, three: 70, ft: 70, handle: 70, pass: 70, offIQ: 70, perimD: 70, interiorD: 70, steal: 70, block: 70, helpIQ: 70, rebound: 70 }
  return { id: 'lab', name: 'Lab', number: 23, pos: 'SF', heightIn: hIn, wingspanIn: hIn * 1.04, weightLb: hIn * 2.7, skin: 2, r }
}

function Stage({ lab, labRef, onWeights, onXfDone }: { lab: Lab; labRef: React.RefObject<Lab>; onWeights: (w: Record<string, number>) => void; onXfDone: (to: string) => void }) {
  const { camera } = useThree()
  const rig = useMemo(() => buildRig(info(lab.hIn), { primary: SAMPLE_TEAMS[0].primary, secondary: SAMPLE_TEAMS[0].secondary }), [lab.hIn])
  const lib = useMemo(() => buildLibrary(rig.H), [rig])
  const animator = useMemo(() => new Animator(rig, lib), [rig, lib])
  const skel = useMemo(() => { const h = new THREE.SkeletonHelper(rig.root); (h.material as THREE.LineBasicMaterial).depthTest = false; return h }, [rig])
  const ball = useRef<THREE.Mesh>(null)
  const st = useRef({ mixer: null as THREE.AnimationMixer | null, acts: new Map<string, THREE.AnimationAction>(), xf: -1, seen: 0, key: '', time: 0, now: 0, frames: 0, dphase: 0 })
  useEffect(() => () => rig.dispose(), [rig])

  useEffect(() => {
    const d = VIEWS[lab.view], n = Math.hypot(...d)
    camera.position.set(...(d.map((x) => (x / n) * num('dist', 19)) as [number, number, number])).y += rig.H * num('aim', 0.5)
  }, [lab.view, camera, rig])

  useFrame((_, delta) => {
    const L = labRef.current, S = st.current
    const dt = L.frozen ? 0 : Math.min(delta, 0.1) * (L.playing ? L.timeScale : 0)
    S.now += dt
    if (L.xfToken !== S.seen) { S.seen = L.xfToken; S.xf = S.now }
    const input = { dt, now: S.now, velLocal: { fwd: 0, side: 0 }, action: NONE, upper: 'armSwing' as Upper } as Parameters<Animator['update']>[0]
    let showBall: THREE.Vector3 | null = null
    // Frozen frames: settle fades with one big step, once per distinct frozen state, so the pose is the same every load.
    const settle = (l: Lab, inp: typeof input) => {
      const key = l.frozen ? JSON.stringify([l.mode, l.clip, l.t, l.speed, l.dir, l.upper, l.ik, l.hIn]) : ''
      if (key && key !== S.key) animator.update({ ...inp, dt: 1 })
      S.key = key
    }

    if (L.mode === 'clip') {
      if (!S.mixer) S.mixer = new THREE.AnimationMixer(rig.root)
      const raw = (n: string) => {
        let a = S.acts.get(n)
        if (!a) { a = S.mixer!.clipAction(lib.get(n)!.full); a.timeScale = 0; a.play(); S.acts.set(n, a) }
        return a
      }
      const A = lib.get(L.clip)
      if (A) {
        if (!L.frozen && L.playing) S.time += dt
        if (L.frozen) S.time = L.t
        // A→B crossfade: both clips keep playing on their own clocks (B starts at A's time).
        let u = L.u ?? 0
        if (S.xf >= 0 && L.u === null) { u = Math.min(1, (S.now - S.xf) / L.xfDur) }
        const B = u > 0 ? lib.get(L.b) : undefined
        for (const a of S.acts.values()) a.setEffectiveWeight(0)
        const set = (n: string, w: number) => {
          const d = lib.get(n)!.def.duration, a = raw(n)
          a.time = L.loop ? ((S.time % d) + d) % d : Math.min(S.time, d - 1e-4)
          a.setEffectiveWeight(w)
        }
        set(L.clip, B ? 1 - u : 1)
        if (B) set(L.b, u)
        S.mixer.update(0)
        if (S.xf >= 0 && u >= 1 && L.u === null) { S.xf = -1; onXfDone(L.b) }
      }
    } else {
      if (S.mixer) { S.mixer.stopAllAction(); S.mixer.uncacheRoot(rig.root); S.mixer = null; S.acts.clear() }
      if (L.mode === 'loco') {
        const a = (L.dir * Math.PI) / 180
        input.velLocal = { fwd: L.speed * Math.cos(a), side: L.speed * Math.sin(a) }
        input.upper = L.upper
        if (L.ik) input.ik = { L: IK_BALL, R: IK_BALL, weight: 1 }
        settle(L, input)
      } else {
        const d = lib.get(L.clip)?.def
        const dur = d?.duration ?? 0.5
        if (L.frozen) S.dphase = L.t / dur; else S.dphase = (S.dphase + dt / dur) % 1
        input.upper = 'dribble'
        input.dribble = { phase: S.dphase, hand: L.clip.endsWith('_m') ? 'L' : 'R' }
        settle(L, input)
      }
      animator.update(input)
      showBall = L.mode === 'dribble' ? animator.dribbleBall() : L.ik ? IK_BALL : null
    }
    if (ball.current) { ball.current.visible = !!showBall; if (showBall) ball.current.position.copy(showBall) }
    skel.visible = L.skeleton
    if (++S.frames === 3) (window as unknown as { __ready: boolean }).__ready = true
    if (S.frames % 6 === 0 && L.mode !== 'clip') onWeights(animator.weights())
  })

  return (
    <>
      <color attach="background" args={['#0b0f17']} />
      <hemisphereLight args={['#ffffff', '#3a3f4a', 1.1]} />
      <directionalLight position={[6, 14, 8]} intensity={2.2} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-8} shadow-camera-right={8} shadow-camera-top={8} shadow-camera-bottom={-8} />
      <Court quality="low" home={SAMPLE_TEAMS[0]} />
      <primitive object={rig.root} />
      <primitive object={skel} />
      <mesh ref={ball} castShadow visible={false}>
        <sphereGeometry args={[BALL_R, 24, 16]} />
        <meshStandardMaterial color="#d9622b" roughness={0.6} />
      </mesh>
      <OrbitControls target={[0, rig.H * num('aim', 0.5), 0.2]} />
    </>
  )
}

export default function AnimationLab() {
  const [lab, setLab] = useState<Lab>(initial)
  const [weights, setWeights] = useState<Record<string, number>>({})
  const labRef = useRef(lab)
  labRef.current = lab
  const set = (p: Partial<Lab>) => setLab((l) => ({ ...l, ...p }))
  const lib65 = useMemo(() => buildLibrary(6.5), [])
  const clips = useMemo(() => [...lib65.keys()], [lib65])
  const dur = lib65.get(lab.clip)?.def.duration ?? 1
  const row = 'flex items-center gap-2 mb-1'
  const btn = 'rounded bg-slate-700 px-2 py-0.5 text-xs hover:bg-slate-600'
  return (
    <div className="relative h-full w-full">
      <Canvas shadows dpr={1} camera={{ fov: 28, near: 0.1, far: 400 }} gl={{ preserveDrawingBuffer: true }}>
        <Stage lab={lab} labRef={labRef} onWeights={setWeights} onXfDone={(to) => set({ clip: to })} />
      </Canvas>
      <div className="absolute left-2 top-2 max-h-[96%] w-64 overflow-auto rounded bg-slate-900/85 p-2 text-xs text-slate-100">
        <div className={row}>
          {(['clip', 'loco', 'dribble'] as Mode[]).map((m) => (
            <button key={m} className={`${btn} ${lab.mode === m ? 'bg-sky-600' : ''}`} onClick={() => set({ mode: m, frozen: false, playing: true })}>{m}</button>
          ))}
        </div>
        <select className="mb-1 w-full bg-slate-800" size={8} value={lab.clip} onChange={(e) => set({ clip: e.target.value, mode: e.target.value.startsWith('dribble') ? 'dribble' : lab.mode === 'dribble' ? 'clip' : lab.mode })}>
          {clips.map((c) => <option key={c}>{c}</option>)}
        </select>
        <div className={row}>
          <button className={btn} onClick={() => set({ playing: !lab.playing, frozen: false })}>{lab.playing && !lab.frozen ? 'pause' : 'play'}</button>
          <label><input type="checkbox" checked={lab.loop} onChange={(e) => set({ loop: e.target.checked })} /> loop</label>
          <label><input type="checkbox" checked={lab.skeleton} onChange={(e) => set({ skeleton: e.target.checked })} /> skeleton</label>
        </div>
        <div className={row}>t <input className="flex-1" type="range" min={0} max={dur} step={0.01} value={lab.t} onChange={(e) => set({ t: +e.target.value, frozen: true, playing: false })} /> {lab.t.toFixed(2)}</div>
        <div className={row}>speed× <input className="flex-1" type="range" min={0.1} max={2} step={0.1} value={lab.timeScale} onChange={(e) => set({ timeScale: +e.target.value })} /> {lab.timeScale}</div>
        <div className={row}>
          A→B <select className="bg-slate-800" value={lab.b} onChange={(e) => set({ b: e.target.value })}>{clips.map((c) => <option key={c}>{c}</option>)}</select>
          <input className="w-16" type="range" min={0.05} max={1.5} step={0.05} value={lab.xfDur} onChange={(e) => set({ xfDur: +e.target.value })} />{lab.xfDur}s
        </div>
        <div className={row}><button className={btn} onClick={() => { setLab((l) => ({ ...l, mode: 'clip', frozen: false, playing: true, u: null, xfToken: l.xfToken + 1 })) }}>crossfade A→B</button></div>
        <div className={row}>loco speed <input className="flex-1" type="range" min={0} max={25} step={0.5} value={lab.speed} onChange={(e) => set({ speed: +e.target.value, mode: 'loco', frozen: false })} /> {lab.speed}</div>
        <div className={row}>dir <input className="flex-1" type="range" min={-180} max={180} step={5} value={lab.dir} onChange={(e) => set({ dir: +e.target.value, mode: 'loco', frozen: false })} /> {lab.dir}</div>
        <div className={row}>
          upper <select className="bg-slate-800" value={lab.upper} onChange={(e) => set({ upper: e.target.value as Upper })}>
            {['armSwing', 'dribble', 'hold', 'defense'].map((u) => <option key={u}>{u}</option>)}
          </select>
          <label><input type="checkbox" checked={lab.ik} onChange={(e) => set({ ik: e.target.checked })} /> IK ball</label>
        </div>
        <div className={row}>height <input className="flex-1" type="range" min={72} max={88} step={1} value={lab.hIn} onChange={(e) => set({ hIn: +e.target.value })} /> {lab.hIn}in</div>
        <div className={row}>{(['side', 'front', '34', 'back'] as View[]).map((v) => <button key={v} className={`${btn} ${lab.view === v ? 'bg-sky-600' : ''}`} onClick={() => set({ view: v })}>{v}</button>)}</div>
        <table className="w-full"><tbody>
          {Object.entries(weights).sort((a, b) => b[1] - a[1]).map(([k, w]) => <tr key={k}><td>{k}</td><td className="text-right">{w.toFixed(2)}</td></tr>)}
        </tbody></table>
      </div>
    </div>
  )
}
