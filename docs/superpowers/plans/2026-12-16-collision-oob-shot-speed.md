# Collision, Out-of-Bounds, Shot Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Players no longer pass through each other or the ball, out-of-bounds works, and jump-shot animations are 10% quicker.

**Architecture:** All rules live in the headless engine (`src/engine`). Contact resolution runs once per tick after all players move. Ball-to-body hits run inside the flight update and change outcomes for real. The renderer needs no changes beyond what follows from TIMING.

**Tech Stack:** TypeScript strict, vitest, existing engine. No new deps.

**Spec:** user decisions in conversation (2026-12-16):
- Fix out of bounds.
- Real player-to-player collision.
- Real ball-to-body collision that changes outcomes.
- Recalibrate stats to the existing bands.
- Make shooting animations 10% quicker.

## Global Constraints
- README.md "Global Constraints" bind: the engine is headless, uses `Rng` only, never `Math.random`, and is deterministic per seed; TS strict; vitest `*.test.ts` next to code; conventional commits.
- Engine units are feet. Lines: `HALF_L = 47`, `HALF_W = 25` (`court.ts`). The line itself is out.
- Calibration bands for `npm run sim -- 20`, per team-game:

  | Stat | Band |
  |---|---|
  | pace | 96–104 |
  | PTS | 106–120 |
  | FG% | 45.5–49 |
  | 3PA | 30–42 |
  | 3P% | 34–38.5 |
  | FTA | 17–26 |
  | FT% | 75–81 |
  | OREB | 8–13 |
  | AST | 22–29 |
  | TOV | 11–16 |
  | STL | 6–9.5 |
  | BLK | 3.5–6.5 |
  | PF | 16–23 |

## Review Focus
1. Screens, box-outs and tight on-ball defense must still connect after the spacing grows from 1.7 ft to about 2 ft (test in Task 3).
2. A pass to a receiver standing behind his own defender should mostly deflect, while passes into open lanes still connect (tests in Task 4).
3. The inbounder stands out of bounds by design and must be exempt from clamping, from collision with the wall, and from out-of-bounds grab rules (Tasks 2–3).
4. Free-throw lane line-ups (3 ft apart) and jump-ball circles must not explode apart under the new contact radius (Task 3 test).
5. Determinism: same seed gives the same score (existing test) after every task.

---

### Task 1: Shot animations 10% quicker
**Files:** Modify `src/engine/timing.ts`. Test: `src/engine/timing.test.ts` (create).
- [ ] Test `shot timings are 0.9× the old values`. Assert:
  - `TIMING.set` toEqual `{dur: .9, gather: 0, jump: .27, release: .558, land: .855, jumpFrac: .45}`, within 1e-9 per field.
  - `pullup.dur` ≈ .945, `ft.release` ≈ 1.035, `hook.land` ≈ .81.
  - `fingerRoll.dur` is still 1.00 (layups and dunks unchanged).
- [ ] Multiply `dur` and every offset (not `jumpFrac`) by 0.9 for `set, pullup, stepback, fadeaway, floater, hook, ft`. Write the multiplied literals, or a small `scale09()` helper used at definition.
- [ ] `npm test` stays green. The clip tests already assert that clip durations and markers equal TIMING. If any engine test hard-codes the old shot times, update it.
- [ ] Re-run `npm run sim -- 20` and record the table in the report; no retune here.
- [ ] Commit `feat(engine): jump shots and free throws 10% quicker`.

### Task 2: Out of bounds
**Files:** Modify:
- `src/engine/court.ts`: add `isOut`.
- `src/engine/physics.ts`: floor `out`.
- `src/engine/movement.ts`: clamp.
- `src/engine/game.ts`: `setTarget` clamp, `tryGrab`, `passChecks` catch.

Tests go in `physics.test.ts`, `game.test.ts` and `movement.test.ts` (create if missing).

**Interfaces:** Produces `isOut(p: Vec2, margin = 0): boolean` in `court.ts`: `|x| > HALF_L - margin || |y| > HALF_W - margin`.

- [ ] Tests:
  - `rolling ball crossing the sideline emits out`: pos (0, 24, BALL_R), vel (0, 6, 0), step 1 s → one `out` event.
  - `players stay inside the lines`: a player with target (0, 40) after 3 s has `|y| ≤ 24.6`; the inbounder is exempt.
  - `player standing out cannot grab a loose ball`: construct a loose ball at (0, 26.5, 3) falling and the only nearby player at y = 25.3 (force the pos after move, or exempt via inbounder-free setup) → no grab, and the ball later goes `out`.
  - `catching a pass while standing out is out of bounds`: the receiver's pos is forced to (0, 25.2) → an `out`/turnover path fires, not a catch.
- [ ] `physics.ts` floor: emit `out` once per flight on any floor contact, including rolling (`vz` zeroed), when `isOut(pos)`; drop the `impact < -1` gate for `out` only (`floor` events keep it).
- [ ] `movement.ts`: clamp non-inbounders to `|x| ≤ 46.6`, `|y| ≤ 24.6`. `setTarget` clamps targets to `|x| ≤ 46`, `|y| ≤ 24` except for the current inbounder.
- [ ] `tryGrab`/catch: a candidate whose pos `isOut(p.pos, 0.3)` (a foot on the line) touching the ball makes the ball out. Last touch goes to that player; route it through the existing `out` handling (turnover if offense touched it, offense keeps it if defense did).
- [ ] Probe: the 4-game check (players past line, holder past line, grabs past line) reports 0 for all three. Paste the output.
- [ ] Commit `fix(engine): out of bounds on rolling balls and touches by players on or over the line`.

### Task 3: Player-to-player collision
**Files:** Modify:
- `src/engine/movement.ts`: remove the per-player separation loop; add `resolveContacts`.
- `src/engine/game.ts`: call it after all `movePlayer` calls in `step`; screen radius.
- `src/engine/ai/offense.ts`: screen spot.
- `src/engine/ai/defense.ts`: box-out offset and on-ball minimum.

Test: `movement.test.ts`.

**Interfaces:** Produces:
- `bodyRadius(info: PlayerInfo): number` = `0.95 * sqrt(BMI/25)`, clamped to [0.9, 1.15], where `BMI = 703·lb/in²`.
- `resolveContacts(g: Game): void`. Task 4 uses `bodyRadius`.

- [ ] Tests:
  - `two players aiming at one spot end at least r1+r2-0.05 apart` (60 ticks).
  - `a set defender stops a driver`: the defender is stationary at (10, 0), the driver starts at (0, 0) and targets (20, 0) at urgency 1 for 2 s. The driver never gets within 0.1 ft of the defender's far side, `x < def.x` throughout. The driver ends deflected sideways or stopped, never past the defender's x with `|y| < r1 + r2 - 0.1`.
  - `free-throw line-up stays stable`: after `beginFreeThrow` + 120 ticks, every lane player is within 0.6 ft of their spot.
  - `pnr screen still connects`: `forcedPlay = 'pnr'`, 60 s → at least 1 `screened` hit. Read the existing offense test and reuse its pattern.
- [ ] `resolveContacts`:
  - 3 passes over all pairs.
  - Minimum distance `r_i + r_j`. Skip a pair if either player is the inbounder or `|z_i - z_j| > 2.5`.
  - Push split inversely by mass `m = weightLb * (0.75 + strength/200) * (set ? 2.5 : 1)`, where `set` = speed < 3 and `beatenUntil ≤ t`.
  - After pushing, remove each player's velocity component toward the other (only if approaching).
  - Re-apply the court clamp from Task 2.
- [ ] Retune distances:
  - Screen detection (`applyScreens` 2.2) becomes `r_s + r_d + 0.4`.
  - The pnr screen spot moves from 1.7 ft from the defender to `r_s + r_d + 0.1`.
  - Box-out spot moves from 1.5 to `r_def + r_man + 0.1` from the man.
  - On-ball guard distance is floored at `r_def + r_man + 0.3`.
- [ ] Probe: pair-ticks under `r_i + r_j - 0.1` at end of tick is under 1% of live ticks (previously about 50%). Paste it.
- [ ] `npm run sim -- 20` table in the report. Retune only if a band breaks; Task 5 owns final calibration.
- [ ] Commit `feat(engine): body contact resolution with mass and set-defender blocking`.

### Task 4: Ball-to-body collision (real outcomes)
**Files:** Modify:
- `src/engine/physics.ts`: add `hitBody`.
- `src/engine/game.ts`: flight update and `passChecks`.
- `src/engine/types.ts`: add `'deflection'` to `EventType`.
- `src/ui/format.ts`: PBP shows deflections.

Tests: `physics.test.ts`, `game.test.ts`.

**Interfaces:**
- Consumes `bodyRadius`.
- Produces `hitBody(ball: Vec3, vel: Vec3, p: {pos: Vec2; z: number; heightFt: number; r: number; handR: number; handTop: number}): boolean`.
  - It mutates `vel` on a hit and returns true.
  - Body: a vertical cylinder of radius `r + BALL_R` from `z` to `z + heightFt`.
  - Hands: radius `handR + BALL_R` up to `handTop`.
  - On a hit: reflect the horizontal velocity about the contact normal ×0.45, `vz *= 0.5`, and push the ball out of the cylinder.

- [ ] Tests:
  - `pass through a stationary defender's body deflects`: chest pass from (0, 0) to a receiver at (20, 0); the defender stands at (10, 0) with arms down. The ball becomes `loose`, `lastTouch` = defender team, a `deflection` event fires, and no catch.
  - `pass over a defender's head (lob) is not deflected`: same setup with a `lob` whose path at x = 10 is above `handTop` → the receiver catches it.
  - `open-lane pass is caught` (no defender within 3 ft of the path).
  - `receiver and passer are never deflectors`: the passer for the first 0.15 s, the receiver always; `passChecks` catch takes priority.
- [ ] Hand reach: `handTop = reachFt + (jumping ? z : 0)`. `handR = 1.4` when the player's action is `contest` or `closeout`, or when they are a defender within 6 ft of the ball with `upper` defense (use `guarding` + distance). Otherwise `handR = r`, so hands are part of the body.
- [ ] In `updateFlight`, for `pass` and `loose` kinds only (shots excluded: blocks stay pre-rolled), test every player except the exclusions above. Each player gets a 0.25 s per-player cooldown.
  - On a hit, set `lastTouch`/`lastToucher`.
  - A pass becomes `loose` with `looseFromShot = false`.
  - Emit `deflection` with text `"<Name> deflects the pass"`, or `"<Name> tips the loose ball"` for a loose ball.
  - The existing `tryGrab` and out rules then decide possession. A defender's later recovery is already a steal and a bad-pass turnover (M6 path).
- [ ] Keep the `interceptChance` rolls (hands catching clean). Task 5 retunes their scale.
- [ ] Commit `feat(engine): ball-to-body collision with deflections`.

### Task 5: Calibration and visual verification
**Files:** `src/engine/odds.ts`, `src/engine/ai/*.ts` (constants only), `README.md` (one line under the approach section: contacts and deflections are physical).
- [ ] `npm run sim -- 20`. Retune minimally until every stat sits inside its Global Constraints band. Expected levers:
  - `interceptChance` scale.
  - The AI pass lane-risk threshold: avoid passes whose straight path crosses a body cylinder, to keep TOV at 11–16.
  - Drive and handler logic, if contact kills too many drives and pace drops.
- [ ] `npm run typecheck && npm test && npm run build` green.
- [ ] `npm run screens -- /tmp/claude-1000/s/659790364584/scratchpad/collide match:30 match:60:high` plus 3 browser-found frames: a pnr screen contact, a drive stopped by a set defender, and a deflected pass. Read every PNG: bodies are not interpenetrating, players are inside the lines, and the ball is not passing through torsos.
- [ ] Commit `chore(engine): recalibrate after contact and deflections`.
