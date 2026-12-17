# Skinned player model — design

**References:** `references/lebrony/` (turnaround, broadcast angle, 3×3 pose sheet); prompt notes in `docs/design/nano-banana-player-mockups.md`.

## Intent
Replace the rigid-capsule mannequin with a player model that reads like the reference sheets at broadcast distance: one continuous body that bends smoothly at shoulders, elbows, hips and knees, athletic muscle shape, a stylized head, and a real-looking uniform. Every player in the Phase 2 database must get a distinct body from data alone, without model files.

## Goals
- One smooth **SkinnedMesh** body per player, bound to the existing 21 bones. Clips, the animator, IK, ball sockets, foot ground contact and the Lab keep working unchanged.
- Shape is driven by data: height, wingspan and weight (BMI girth) as today, plus `strength` for muscle definition. Proportions are stylized slightly, per the reference: a slightly larger head and hands, long limbs, and a V-taper torso.
- Uniform:
  - The jersey is a loose sleeveless shell with a scooped neckline and armholes.
  - The shorts are wide and knee length, with a side notch at the hem.
  - Trim in team `secondary` at the neckline, armholes, hems and side panels.
  - The number front and back, white with a trim outline.
- White crew socks to mid-shin. High-top shoes: white upper, a team-colour accent and a gum sole.
- Head:
  - The face is modelled in simple shapes: jaw, brow, nose, ears, and painted eyes and brows.
  - Hair styles: buzz, short afro or bald. Beard: none, stubble or short.
  - Both are picked deterministically from the player id; skin tone comes from `info.skin`.

## Non-goals
- Facial animation and individual fingers (the hand is a mitten with a thumb).
- Cloth simulation and LODs.
- Any real player's likeness.
- Photoreal shading.

## Anti-goals (failure even if it works)
- A visible change in any animation, IK hand placement, ball-in-hand position or foot contact.
- Visible joint pinching or candy-wrapper twisting at elbows and knees in the Lab's shot and dunk poses.
- External assets, new dependencies, or a noticeable FPS drop with 10 players.

## Approach (chosen: option 2 of 3)
1. Restyle the rigid pieces: cheap, but the joints stay segmented.
2. **One procedural skinned body built in code (chosen):** smooth joints and data-driven variety, with no assets.
3. Modelled GLB plus retargeting: closest to the reference, but needs external assets, and making 450+ distinct players is hard.

## Design
- **Geometry (new `src/renderer/player/body.ts`):**
  - Lofted elliptical cross-sections along each bone chain: torso from pelvis to shoulders, each arm, each leg, and the neck.
  - Each part has a radius profile with muscle bulges: deltoid, biceps and triceps, forearm taper, glute, quad, knee, calf and ankle.
  - The torso loft is welded to the limb roots, so the body is one continuous skin.
- **Skinning:** each ring is weighted to its bone. Rings inside a blend zone around a joint are split between parent and child with smoothstep, so bends stay smooth. Weights sum to 1 and use at most 2–4 bones per vertex. The `Skeleton` is built from the existing bones in rest pose; bone names and offsets do not change.
- **Clothing:**
  - The jersey and shorts are skinned shells, using the body's weights pushed outward, so they follow the body exactly.
  - A canvas texture, keyed by UV around and along each shell, paints trim, side panels and numbers.
  - Socks are a skin-texture band.
- **Rigid parts:**
  - The head (face shapes, hair, beard) is attached to the Head bone.
  - The hands are mittens attached to Hand. A single-bone attachment is equivalent to skinning there and cheaper.
  - The shoes are attached to Foot and Toe and stay in `rig.shoes`, so `soleHeight`/`lowestSole` keep working.
- **API:** `buildRig(info, colors): Rig` keeps its signature and return shape. `Player.tsx`, the animator, the skeleton overlay and the Lab need no changes beyond rendering what they get.
- **Budget:** about 8–12k triangles and 1 skeleton per player, MeshStandardMaterial with matte roughness, and shadows cast from the body.

## Checks
- **Unit tests:**
  - Every bone in the skeleton.
  - Weights sum to 1, with no NaN.
  - Bind-pose height ≈ H (±3%).
  - Soles at the floor in rest pose.
  - Knee at 90° and elbow at 120° leave no edge stretched more than 2× its rest length.
  - Deterministic: same player, same geometry.
- **Visual:**
  - Lab screenshots of the turnaround (front, 34 and side views, idle and at rest), compared with `01_Turnaround_Sheet.png`.
  - Poses compared with `03_Animation_Pose_Sheet_3x3.png`: jog, sprint, slide, dribble, chest pass, set shot at release, layup, tomahawk at contact.
  - A broadcast match frame compared with `02_InGame_Broadcast_Angle.png`.
  - Every PNG is read.
- `typecheck`, `test` and `build` are green, and the animator and IK tests are unchanged and passing.

## Left to the builder
Exact radius profiles, ring and segment counts, blend-zone widths, face shapes and hair meshes, and texture layout. Tune them by eye against the references.
