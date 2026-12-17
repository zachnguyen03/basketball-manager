# Skinned Player Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the rigid-capsule mannequin with one procedural skinned body, plus a uniform, head and shoes, that reads like `references/lebrony/` at broadcast distance.

**Architecture:**
- `body.ts` lofts elliptical rings along the existing bone chains into one `SkinnedMesh`, with smoothstep joint weights.
- `uniform.ts` builds the jersey and shorts shells from the same lofts, pushed outward, and paints trim and numbers into a canvas texture.
- `head.ts` builds rigid head, hair, beard and hands.
- `rig.ts` keeps bones, sockets, the shoes API and the `Rig` shape, and swaps its capsules for these.

**Tech Stack:** three 0.187 (SkinnedMesh, Skeleton, BufferGeometry), vitest. No new deps.

**Spec:** `docs/superpowers/specs/2026-12-17-skinned-player-model-design.md`. References: `references/lebrony/01_Turnaround_Sheet.png`, `02_InGame_Broadcast_Angle.png`, `03_Animation_Pose_Sheet_3x3.png`.

## Global Constraints
- README "Global Constraints" bind (TS strict, focused files, vitest beside code, no new deps).
- Bone names, bone offsets, `BONES`/`LOWER`/`UPPER`, the `Rig` interface, `buildRig(info, colors)`, `soleHeight`/`lowestSole` and the socket positions must not change. The existing tests in `animator.test.ts`, `ik.test.ts`, `clips.test.ts`, `dribble.test.ts` and `rig.test.ts` stay green with their assertions unedited.
- No external assets, no CDN, no new npm packages. Textures are `CanvasTexture`, created only when `document` exists, so node and tests skip them, as `numberTexture` does today.
- Deterministic: the same `PlayerInfo` gives identical geometry. Use a hash of `info.id`, never `Math.random`.
- Budget: at most 12k triangles per player in total. One `Skeleton` per player. `MeshStandardMaterial`, roughness about 0.75, metalness 0. The body casts shadows.
- Skinned meshes set `frustumCulled = false`, because their bind-pose bounds don't cover dunks and jumps.
- `dispose()` frees every geometry, material and texture created.

## Review Focus
1. **Extreme builds.** The 72 in / 160 lb guard and the 88 in / 290 lb center in the Lab height selector must still stand on the floor, with no self-intersection at rest. Test both in `body.test.ts`.
2. **Deep joint bends.** Knee 120°, elbow 140° (from shot and dunk clips) and shoulder raised 170° must not collapse or stretch the skin. Edge-stretch test in `body.test.ts`.
3. **Clothing poke-through.** The body must not show through the jersey or shorts in the reboundJump, slideL and dunk poses. Covered by the Task 4 screenshot check, which names those poses.
4. **Click selection.** Clicking a player must still select him (raycast on a SkinnedMesh). Task 4 manual check in a match screenshot run with `?sel`, or by reading `Player.tsx`'s onClick path on the primitive.
5. **Repeated New game and Lab height changes.** `dispose` must free everything with no leak. `rig.test.ts` asserts every geometry and material has been disposed (spy on `dispose`).

---

### Task 1: Skinned body loft (`body.ts`)

**Files:**
- Create: `src/renderer/player/body.ts`, `src/renderer/player/body.test.ts`

**Interfaces:**
- Consumes: the bone hierarchy built in `rig.ts` (bones already parented, rest pose, `root.updateMatrixWorld(true)` called).
- Produces:
  ```ts
  export interface BodyShape { H: number; g: number /* BMI girth, as rig.ts */; muscle: number /* 0..1 from strength */; armLen: number }
  export interface Loft { geometry: THREE.BufferGeometry /* position, normal, uv, skinIndex, skinWeight */; rings: number; segs: number }
  export function shapeOf(info: PlayerInfo): BodyShape
  export function buildBodyGeometry(bones: Record<BoneName, THREE.Bone>, shape: BodyShape): THREE.BufferGeometry
  export function buildBody(bones: Record<BoneName, THREE.Bone>, shape: BodyShape, skin: THREE.Material): THREE.SkinnedMesh
  /** Same lofts as the body, radii scaled by `inflate` and limited to parts; Task 2 makes shells with it. */
  export function loftParts(bones: Record<BoneName, THREE.Bone>, shape: BodyShape, parts: BodyPart[], inflate: (part: BodyPart, t: number) => number): THREE.BufferGeometry
  export type BodyPart = 'torso' | 'neck' | 'armL' | 'armR' | 'legL' | 'legR'
  ```
  `uv` convention, used by Task 2: u = angle around the ring in 0..1, where u = 0 is the front centre (+Z) and u increases toward the character's left (+X). v = 0..1 along the part, from root to tip (torso: pelvis 0 to shoulders 1).

- [ ] **Step 1: Write the failing tests** in `body.test.ts`. Build bones by calling `buildRig` for `SAMPLE_TEAMS[0].players[4]` and for two synthetic extremes: `{heightIn:72, weightLb:160, wingspanIn:76}` and `{heightIn:88, weightLb:290, wingspanIn:94}`.
  - `skins every vertex`: every `skinWeight` quad sums to 1 ±1e-4, all values are finite, and every `skinIndex` is less than `skeleton.bones.length`.
  - `binds all 21 bones`: `mesh.skeleton.bones.map(b => b.name)` contains every `BONES` entry.
  - `stands at height`: in rest pose the skinned bounding box (`mesh.computeBoundingBox()`) has `max.y` within 0.80H–0.92H (the head is a separate mesh) and `min.y` ≥ 0.03H (ankle; the shoes cover the foot).
  - `bends without tearing`:
    - Set `LegL.rotation.x = 120°`, `ForeArmR.rotation.x = -140°` and `UpperArmL.rotation.x = -170°`, then `updateMatrixWorld`.
    - Compute skinned positions with `mesh.applyBoneTransform(i, v)` for every vertex.
    - For every triangle edge, require posed length / rest length < 2.0 and > 0.35.
  - `deterministic`: two builds for the same info give equal position arrays.
  - `triangle budget`: index count / 3 ≤ 8000.
- [ ] **Step 2: Run** `npx vitest run src/renderer/player/body.test.ts` and expect it to FAIL (module missing).
- [ ] **Step 3: Implement `body.ts`.**
  - Each part is a sequence of control rings placed along bone segments. Each ring is an ellipse with half-width and half-depth taken from a radius profile, a function of t along the part times H × g, with muscle bulges scaled by `muscle`:
    - arms: deltoid cap, biceps, elbow narrowing, forearm bulge, wrist;
    - legs: glute and hip, quad, knee, calf, ankle;
    - torso: pelvis, waist (narrowest), ribcage, chest and lats V-taper, shoulder line;
    - neck.
  - Ring orientation follows the bone direction in rest pose.
  - About 16 segments around and 10–14 rings per bone.
  - Weld the limb roots into the torso loft: arm rings start inside the shoulder cap and leg rings inside the pelvis, so no gap is visible.
  - Joint weights: for a ring at distance d from joint J, with blend half-width w ≈ 0.25 × the shorter adjacent segment length, `wChild = smoothstep(-w, w, d)` and `wParent = 1 − wChild`.
  - Torso rings blend Hips→Spine→Chest the same way, and shoulder rings blend Chest→Shoulder→UpperArm.
  - `buildBody`:
    - Create `new THREE.Skeleton(BONES.map(n => bones[n]))` and the `SkinnedMesh`, and add the mesh to the bones' root.
    - Call `bind(skeleton)` after `root.updateMatrixWorld(true)`.
    - Set `castShadow = true` and `frustumCulled = false`.
  - `shapeOf`: `H = heightIn/12`, `g = sqrt(703·lb/in²/25)`, `muscle = clamp((r.strength − 40)/55, 0, 1)`, `armLen = wingspanIn/24 − 0.11H`.
- [ ] **Step 4: Run** `npx vitest run src/renderer/player/body.test.ts` and expect PASS. Then run `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(renderer): procedural skinned body loft with smooth joint weights`.

### Task 2: Uniform, socks and high-top shoes (`uniform.ts`)

**Files:**
- Create: `src/renderer/player/uniform.ts`, `src/renderer/player/uniform.test.ts`

**Interfaces:**
- Consumes: `loftParts`, `BodyShape`, `BodyPart` and the uv convention from Task 1.
- Produces:
  ```ts
  export interface Uniform { jersey: THREE.SkinnedMesh; shorts: THREE.SkinnedMesh; shoes: { L: THREE.Mesh[]; R: THREE.Mesh[] }; dispose(): void }
  export function buildUniform(bones: Record<BoneName, THREE.Bone>, skeleton: THREE.Skeleton, shape: BodyShape, info: PlayerInfo, colors: { primary: string; secondary: string }): Uniform
  export function skinTexture(skinHex: string): THREE.CanvasTexture | null // skin colour plus white sock band
  ```
- [ ] **Step 1: Write the failing tests** in `uniform.test.ts` (node, no DOM):
  - `jersey covers torso, not arms`: the jersey geometry's skinIndex set includes Spine and Chest, and contains no ForeArm or Hand bones.
  - `shorts end above the knee joint`: in rest pose, the shorts' lowest vertex y is greater than the world y of `LegL` minus 0.02H and at most 0.08H above it (knee-length).
  - `shell outside body`: for 200 sampled jersey vertices, the distance to the torso axis is greater than the body ring radius at the same t (radius increased by ≥ 0.008H).
  - `shoes reach the floor`: `soleHeight` over `uniform.shoes` returns 0 ±0.01 in rest pose. The shoe top is at ≥ 0.07H (high-top above the ankle).
  - `null textures without DOM`: `skinTexture(...)` returns `null` in node.
- [ ] **Step 2: Run** `npx vitest run src/renderer/player/uniform.test.ts` and expect FAIL.
- [ ] **Step 3: Implement `uniform.ts`.**
  - **Jersey:** `loftParts(['torso'])` with inflate of about 1.06–1.12, roomier at the hem.
    - Cut a scooped neckline (front lower than back) and armholes by dropping the shoulder-ring triangles outside the strap band: about 0.06H wide straps over each shoulder.
    - The hem ends at the hip, about 0.03H below the Hips bone.
  - **Shorts:** `loftParts(['legL','legR'])` from the hip root to t ≈ 0.62 of the thigh, plus a pelvis band from the torso loft with t < 0.12. Inflate about 1.25, flaring toward the hem, with a small V notch at the outer side of the hem.
  - Both shells use the body skeleton: call `bind(skeleton, bindMatrix)` with the same bind matrix as the body.
  - **Uniform texture:** one canvas (1024²), with the jersey in the top half and shorts in the bottom half.
    - Primary fill, and `secondary` trim stripes about 1.5% of the canvas wide at the neckline, armholes, jersey hem, shorts waistband, shorts hem and down both side seams (u = 0.25 and 0.75).
    - The number in white with a `secondary` outline, centred at u = 0 (front) and u = 0.5 (back), about 0.18 of the canvas tall on the jersey.
  - **`skinTexture`:** a skin-colour canvas with a white band from the ankle to mid-shin, applied to the body material through leg-loft v. Task 3 wires it.
  - **Shoes:** rigid high-tops on `FootX` and `ToeX`, built from rounded boxes and lathe pieces, about 1.15× the current footprint.
    - White upper, a `primary` accent on the collar and swoosh-free side panel, and a gum sole `#c89a5b`.
    - The collar reaches about 0.07H.
    - The shoes keep the current floor placement maths (`footY`, `toeY`).
- [ ] **Step 4: Run** the uniform tests and expect PASS. Then run `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(renderer): skinned jersey and shorts shells, painted trim and numbers, high-top shoes`.

### Task 3: Head, hands and `buildRig` integration

**Files:**
- Create: `src/renderer/player/head.ts`, `src/renderer/player/head.test.ts`
- Modify: `src/renderer/player/rig.ts`: replace all capsule, sphere and box meshes, plus `numberTexture`, with body, uniform, head and hands. Keep bones, sockets, `soleHeight`, `lowestSole` and `Rig`.
- Modify: `src/renderer/player/rig.test.ts`: add the dispose test only; the existing assertions stay as they are.

**Interfaces:**
- Consumes: `buildBody`, `shapeOf` (Task 1), `buildUniform`, `skinTexture` (Task 2).
- Produces:
  ```ts
  export type HairStyle = 'buzz' | 'afro' | 'bald'; export type Beard = 'none' | 'stubble' | 'short'
  export function looksOf(id: string): { hair: HairStyle; beard: Beard } // deterministic hash of id
  export function buildHead(head: THREE.Bone, H: number, skinHex: string, looks: { hair: HairStyle; beard: Beard }): { group: THREE.Group; dispose(): void }
  export function buildHand(hand: THREE.Bone, armLen: number, H: number, g: number, skin: THREE.Material, side: 'L' | 'R'): THREE.Mesh // mitten + thumb, palm toward the socket side
  ```
- [ ] **Step 1: Write the failing tests** in `head.test.ts`:
  - `looksOf deterministic and varied`: the same id gives the same result, and the ids of all 10 `SAMPLE_TEAMS` players produce at least 2 distinct hair styles.
  - `head scale`: the head group's bounding box height is 0.13H–0.16H (stylized, slightly large), and its top is at H ±3% in rest pose when parented through `buildRig`.
  - `hand does not cover the ball socket`: `rig.sockets.L` world position lies outside the hand mesh bounding box, on the palm side.

  Add to `rig.test.ts`:
  - `dispose frees everything`: spy on `BufferGeometry.prototype.dispose` and `Material.prototype.dispose`, call `rig.dispose()`, and expect every geometry and material reachable by `root.traverse` to have been disposed.
- [ ] **Step 2: Run** `npx vitest run src/renderer/player` and expect the new tests to FAIL.
- [ ] **Step 3: Implement `head.ts`:**
  - The skull is a deformed sphere: wider cheekbones, a squarer jaw, a chin, a brow ridge, a nose wedge and ear discs.
  - Eyes and brows are painted on a small face canvas mapped to the front of the skull. Without a DOM, use flat dark spheres for the eyes.
  - Hair:
    - **buzz:** a thin cap with the hairline at the forehead and temples.
    - **afro:** a scaled sphere about 1.15× the skull, above the ears.
    - **bald:** no cap.
  - Beard:
    - **stubble:** a darkened jaw ring.
    - **short:** a jaw-and-chin shell plus a moustache.
  - Head size is about 1.08× the current 0.062H radius (stylized).

  **Update `rig.ts`:**
  - Build the bones as today, call `updateMatrixWorld`, then add:
    - `buildBody` (skin material uses the `skinTexture` map when present),
    - `buildUniform`,
    - `buildHead` on Head,
    - `buildHand` on HandL/R.
  - `shoes` comes from the uniform.
  - `dispose` chains all parts.
- [ ] **Step 4: Run** `npm run typecheck && npm test` and expect every suite to PASS, with the earlier animator, IK, clips, dribble and rig assertions untouched.
- [ ] **Step 5: Commit** `feat(renderer): stylized head, hair, beard and hands; rig uses the skinned body`.

### Task 4: Visual match against the references and tuning

**Files:**
- Modify: `body.ts`, `uniform.ts`, `head.ts` (profile constants only, as tuning requires).
- Modify: `README.md`: one line under the Rig conventions section, giving the body/uniform/head file map and the uv convention.

- [ ] **Step 1: Turnaround.**
  - Run `npm run screens -- <scratch>/turn lab:idle@0:front lab:idle@0:34 lab:idle@0:side`. (Check which view names `scripts/screens.ts` and `AnimationLab` support, and add `front` or `back` to the Lab's view map if missing.)
  - Read each PNG next to `references/lebrony/01_Turnaround_Sheet.png`.
  - Tune proportions, muscle, shell fit, trim and head until the silhouette reads the same way: V-taper, long limbs, knee-length shorts, high-tops.
- [ ] **Step 2: Poses.**
  - Run `npm run screens -- <scratch>/poses lab:jog@.2:34 lab:sprint@.3:34 lab:slideL@.25:34 lab:dribbleR@.25:34 lab:chestPass@.2:34 lab:set@.62:side lab:fingerRoll@.72:34 lab:tomahawk@.8:34 lab:reboundJump@.5:34`.
  - Read each one against `03_Animation_Pose_Sheet_3x3.png`.
  - Fix pinching, candy-wrapper twist and poke-through at elbows, knees, shoulders and the jersey or shorts (Review Focus 2 and 3).
- [ ] **Step 3: Extremes.** Repeat `lab:idle@0:34` and `lab:tomahawk@.8:34` with `h=72` and `h=88` as the extra query (Review Focus 1).
- [ ] **Step 4: Broadcast.**
  - Run `npm run screens -- <scratch>/match match:30 match:45:follow` and compare with `02_InGame_Broadcast_Angle.png`. The uniform colours of both teams must read clearly.
  - Confirm click selection still works (Review Focus 4): read the onClick path, or take a follow-cam screen with `sel=`.
- [ ] **Step 5: Run** `npm run typecheck && npm test && npm run build`, then `npm run fps`. Log FPS and compare with the pre-change number in the report; there is no assert.
- [ ] **Step 6: Commit** `fix(renderer): tune player model against reference sheets` and `docs: player model files in README`. The report lists every screenshot path and what was tuned.
