# Player model mockups - Nano Banana prompt

Use with Nano Banana (Gemini image). Generate a design sheet first, then re-run with one
variation per player archetype. The game renders stylized broadcast-distance players, so the
prompt asks for clean silhouettes and readable uniforms, not photoreal renders.

## Main prompt (copy-paste)

> A character design sheet for a stylized 3D basketball video game, shown as a clean turnaround
> on a neutral light-grey studio background. One male basketball player, athletic build,
> roughly 6'6", dark skin, short black hair, short beard: four views in a row - front, three-quarter,
> side and back - standing in a relaxed ready stance with knees slightly bent and hands at the
> waist. He wears a modern sleeveless basketball jersey and shorts in deep navy with a thin gold
> trim, white number 23 printed large on the chest and back, white crew socks and high-top white
> sneakers. Semi-realistic stylized proportions: slightly oversized head and hands, long limbs,
> simplified facial features, flat matte shading with soft ambient occlusion, no visible
> skin pores or fabric micro-texture. Consistent character across all four views, same height and
> costume. Clean vector-like edges, high contrast silhouette, no text labels, no watermark.

## Variation knobs (swap one per sheet)

| Knob | Options to try |
| --- | --- |
| Build | lean guard (6'2"), muscular wing (6'7"), heavy center (6'11", broader shoulders) |
| Skin tone | light / medium / dark - keep the same face shape per sheet |
| Hair | buzz cut, short afro, braids, headband |
| Jersey | home white with red trim, away navy with gold trim, alternate black with neon accents |
| Pose | dribbling low, shooting follow-through, defensive stance, dunking |
| Camera | full-body turnaround, bust close-up, in-game broadcast angle |

## In-game angle prompt (second pass)

> Same character, rendered as an in-game screenshot from a broadcast camera: high sideline angle,
> 3D arena with a hardwood court, blurred crowd in the background, player mid-dribble with the
> ball low, soft arena spotlights, slightly desaturated colors, stylized game-render look with
> clean outlines. Keep the character design identical to the turnaround sheet.

## Animation pose sheet (third pass)

> A 3x3 grid of the same character on a white background, each cell a different basketball pose:
> idle, jog, sprint, backpedal, dribble, pass, jump shot, layup, dunk. Same costume and lighting in
> every cell, full body visible, consistent scale, no text.

## Avoid

- Photorealism, sweat, subsurface scattering, fabric weave detail
- Inconsistent jersey or number between views
- Extra limbs or props, text labels, color swatches
- Changing the character's face between poses in the grid

## Notes

- The engine's units are feet/seconds and the rig is height-driven (`heightIn`, `wingspanIn`,
  `weightLb` in `PlayerInfo`), so mockups with clean joint landmarks map more easily onto the
  capsule rig in `src/renderer/player/rig.ts`.
- Palette guidance: court and uniforms come from `SAMPLE_TEAMS` in `src/data/sampleTeams.ts`.
