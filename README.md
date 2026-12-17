# NBA Manager — Phase 1: Broadcast Match Sandbox

Personal-use NBA manager webgame. Phase 1 = a standalone 5v5 match engine (AI vs AI) rendered in a 3D
broadcast view, with scorebug, play-by-play and debug camera/animation controls.
Later phases (franchise DB, tactics, executive UI) build on top of this.

## Folder structure

```
nba-manager/
  scripts/  sim.ts (headless batch stats)  screens.ts (playwright screenshots)  fps.ts (rAF FPS)
  src/engine/      headless sim: vec, court, rng, types, timing, physics, movement, odds, game, ai/{offense,defense}
  src/renderer/    coords, Court, Hoop, Arena, Scene/MatchScene, Ball, Overlay, AnimationLab,
                   camera/BroadcastCamera, player/{rig, ik, clips, clipDefs/*, animator, dribble, Player}
  src/data/        sampleTeams (Phase 2: full NBA DB + schemas)
  src/ui/          store (zustand), Scorebug, PlayByPlay, DebugPanel
  src/loop.ts      fixed-step runner + snapshot interpolation
```

## Run

```
npm install
npm run dev          # http://localhost:5173 — live AI vs AI match at 1x
npm run typecheck && npm test && npm run build
```

## Debug panel (top-left of the match view)

Pause/Resume/Step, speed 0.25x–8x, camera (broadcast / high / baseline / follow / free orbit), render quality,
overlays (targets, assignments, zones, skeleton), force a play, per-team defensive scheme, quarter length + seed + New game.
Click a player to select: the panel shows their live animation layer weights and the follow camera tracks them.

URL params (also used by the screenshot script): `?seed=N&warp=<sec>&cam=<mode>&paused=1&sel=<playerId>`;
`?match=<sec>` = warp that many game seconds, then pause.

## Animation Lab

`http://localhost:5173/?lab` — pick any clip, scrub `t`, loop/play, crossfade A→B, locomotion blend sliders,
upper-body modes, IK ball, skeleton overlay, height slider, side/front/34 views.
Deep links: `?lab&clip=<name>&t=<seconds>&view=<side|front|34>`.

## Scripts

```
npm run sim -- [games=10] [seed=1]            # headless batch: per-team-game averages (pace, PTS, FG%, 3P, FT, REB, AST, TOV, STL, BLK, PF)
npm run screens -- <outDir> <spec…>           # headless Chromium (swiftshader) PNGs at 1280x720
    lab:<clip>@<t>[:<view>]                   #   e.g. lab:pullup@.64
    match:<seconds>[:<camera>[:seed=N|sel=ID]] #   e.g. match:40:follow:sel=hbk-c
npm run fps -- [seconds=60]                   # live match at 1x, logs requestAnimationFrame FPS (no assert)
```

Determinism is per runtime: the same seed gives the same game in node (`sim`, tests) or in Chromium, but the two can
diverge after about a minute of game time (last-bit `Math.*` differences amplified by rim physics). To capture a specific
moment (jumper release, dunk contact, inbound), find its tick in the browser (e.g. step `runner.game` from a Playwright
`page.evaluate`) rather than scanning in node, then reload with `?seed=N&warp=<sec>&paused=1`.

`screens` and `fps` need Playwright's Chromium (`npx playwright install chromium`). Software rendering is slow
(~5 fps for `fps`); real GPUs are far faster, so treat it as a regression number, not a target.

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

9. **Physical contacts**: bodies push apart by radius and mass and the ball deflects off torsos; the offense picks pass variants by simulated lane and steers around blockers.

## Rig conventions (`src/renderer/player/rig.ts`)

`buildRig(info, {primary, secondary}) → { root, bones, sockets: {L, R}, H, dispose() }`. Units feet; H = heightIn/12;
armLen = wingspanFt/2 − .11H. Every `Bone.name` equals its `BoneName`, unique within a rig (AnimationMixer tracks:
`${boneName}.quaternion`, `Hips.position`). Sockets are named `BallSocketL/R`.

**Hierarchy** (`root` Group → Hips; offsets are local, L side shown, R mirrors x):

```
Hips (0,.53H,0 under root)
├─ Spine (0,.05H,0) → Chest (0,.12H,0)
│   ├─ Neck (0,.13H,0) → Head (0,.045H,0)
│   ├─ ShoulderL (.025H,.115H,0) → UpperArmL (.085H,0,0) → ForeArmL (0,−.42armLen,0) → HandL (0,−.33armLen,0)
│   └─ ShoulderR (−.025H,.115H,0) → UpperArmR → ForeArmR → HandR   (same, x mirrored)
├─ UpLegL (.055H,−.03H,0) → LegL (0,−.235H,0) → FootL (0,−.232H,0) → ToeL (0,−.025H,.105H)
└─ UpLegR (−.055H,−.03H,0) → LegR → FootR → ToeR
```

`BONES` lists all 21; `LOWER = [Hips, UpLeg*, Leg*, Foot*, Toe*]`, `UPPER` = the rest (Spine, Chest, Neck, Head, Shoulder/UpperArm/ForeArm/Hand).
Hips sits at .53H; foot bones at .033H, toes .008H above the floor (shoes reach y = 0).

**Rest pose & axes.** All bones have identity local rotation at rest (standing, arms hanging, palms toward the body).
Character faces local +Z, its left is +X, up is +Y (root yaw = θ + π/2).
- UpLeg: +X swings the leg backward (−X = hip flexion, forward). Leg: +X = knee flexion.
- UpperArm: −X raises the arm forward. ForeArm: −X = elbow flexion.
- Spine/Chest: +X = lean forward.
- Left limb: +Z = abduction (outward); right limb: −Z = outward.
- **Mirror rule**: swap L↔R tracks and negate the Y and Z quaternion components (X, W unchanged); `Hips.position` mirrors x.

**Ball sockets.** `BallSocketL/R` is an Object3D child of the hand at (0, −.6·.25·armLen, 0) + palmNormal·(BALL_R + .04);
palm normal at rest is −X for the left hand, +X for the right (palms face the body). Read `getWorldPosition` after animation + IK.

**IK** (`ik.ts`): `solveTwoBone(upper, mid, end, target, pole, weight)` — world-space target; `pole` is a world-space point
the mid joint bends toward (e.g. elbow out/down). Call after the mixer update, before reading sockets. Unreachable
targets straighten the limb at the target; weight 0 is a no-op, 0..1 slerps from the animated pose.

**Model files.** `body.ts`: one skinned loft body (torso, neck, arms, legs; girth g = sqrt(BMI/25), muscle from strength); `uniform.ts`: skinned jersey/shorts shells cut from the same lofts plus rigid shoes on Foot/Toe (`rig.shoes`); `head.ts`: head, hair, beard and mitten hands, rigid on Head/Hand. UV convention: u runs around each loft from the front centre (u = 0, toward +X), v along the part (0 at the start ring); the cloth atlas puts the jersey in v ∈ [.5, 1], waistband [.3, .46], shorts legs [0, .28]; openings are alpha-cut and the shorts hem V is painted in the 512² canvas texture (needs a DOM; without one the cloth is plain primary). Body/jersey/shorts do not raycast (CPU skinning); an invisible `ClickProxy` capsule on Chest takes torso clicks. `rig.dispose()` frees geometry/materials/textures and the skeleton.
