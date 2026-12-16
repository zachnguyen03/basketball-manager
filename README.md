# NBA Manager — Phase 1: Broadcast Match Sandbox

Personal-use NBA manager webgame. Phase 1 = a standalone 5v5 match engine (AI vs AI) rendered in a 3D
broadcast view, with scorebug, play-by-play and debug camera/animation controls.
Later phases (franchise DB, tactics, executive UI) build on top of this.

## Folder structure

```
nba-manager/
  scripts/  sim.ts (headless batch stats)  screens.ts (playwright screenshots)
  src/engine/      headless sim: vec, court, rng, types, timing, physics, movement, odds, game, ai/{offense,defense}
  src/renderer/    coords, Court, Hoop, Arena, Scene/MatchScene, Ball, Overlay, AnimationLab,
                   camera/BroadcastCamera, player/{rig, ik, clips, clipDefs/*, animator, dribble, Player}
  src/data/        sampleTeams (Phase 2: full NBA DB + schemas)
  src/ui/          store (zustand), Scorebug, PlayByPlay, DebugPanel
  src/loop.ts      fixed-step runner + snapshot interpolation
```

## Global Constraints

1. Stack (exact versions): react/react-dom ^19.3.1, three ^0.187.0, @react-three/fiber ^9.8.2,
   @react-three/drei ^10.7.9, zustand ^5.1.0; dev: typescript ^5.7.2, vite ^6.4.6, @vitejs/plugin-react ^4.7.0,
   tailwindcss ^4.3.5, @tailwindcss/vite ^4.3.5, vitest ^2.1.8, tsx ^4.19.2, @types/react ^19.3.0,
   @types/react-dom ^19.3.0, @types/three (newest 0.187.x or nearest), @types/node ^22.10.0, playwright ^1.65.1.
   **No other deps.**
2. `src/engine/**` is headless: no imports of three/react/zustand/DOM; no `Math.random` (use `Rng` from
   `engine/rng.ts`) and no wall-clock time. Deterministic per seed.
3. Engine units: feet, seconds, radians. Engine coords: origin center court, x along the 94 ft length
   (−47..47), y across (−25..25), z up. Three coords: `X = x, Y = z, Z = −y` (helper `toThree` in
   `renderer/coords.ts`). Facing θ (engine, 0 = +x) → model yaw `rotation.y = θ + π/2` (models face local +Z).
4. Engine fixed step `DT = 1/60`; AI decisions 10 Hz (offense on `tick % 6 === 0`, defense on `tick % 6 === 3`).
5. TypeScript strict. Focused files. No speculative abstractions, no placeholders "for later" beyond what a task names.
6. Tests: vitest `*.test.ts` colocated. Each task leaves `npm run typecheck` and `npm test` green.
7. One or more commits per task, conventional messages (`feat(engine): …`).

## Animation & ball-sync approach

1. **Rig**: `THREE.Bone` hierarchy sized from height/wingspan/weight; rigid capsule segments parented to bones.
2. **Clips**: sparse key poses → Catmull-Rom smoothed → baked 30 fps `AnimationClip`s; mirrored for left hand;
   each carries markers (gather/jump/release/contact/land/handSwap) whose times come from the same `TIMING`
   table the engine uses.
3. **Layers**: clips split into lower/upper sub-clips so the `AnimationMixer` blends per body half (legs run
   the locomotion blend while arms dribble; full-body one-shots fade both halves).
4. **Locomotion blend space**: idle/jog/sprint/backpedal/slide weights recomputed every frame from velocity
   relative to facing; all cycles share one phase advanced by speed/stride, so feet stay in sync and stride
   matches ground speed.
5. **Fades**: per-transition weight ramps (0.08 s dribble moves … 0.25 s landing back to locomotion). No snapping.
6. **Marker time-warp**: the engine schedules key times (release, contact, pass arrival); the animator scales
   clip speed so the clip's marker frame lands exactly on that engine tick, at any sim speed.
7. **Post-pass**: two-bone IK pulls hands onto the ball; head looks at the ball.
8. **Ball-hand sync**: the engine owns dribble phase; the dribble clip time and the rendered ball path read the
   same phase (cannot drift). In the contact window the ball sits in the hand socket, read after
   animation + IK. In flight the ball leaves from the real hand and blends into the engine trajectory over
   ~0.1 s, so release and catch never pop.
