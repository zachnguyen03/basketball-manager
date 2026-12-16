/** m:ss, tenths under 60 s (42.3). */
export function fmtClock(s: number): string {
  s = Math.max(0, s)
  if (s < 60) return (Math.floor(s * 10) / 10).toFixed(1)
  const t = Math.ceil(s)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

export const fmtShot = (s: number): string => String(Math.max(0, Math.ceil(s)))

export function quarterLabel(q: number): string {
  if (q <= 4) return ['1st', '2nd', '3rd', '4th'][q - 1] ?? '1st'
  return q === 5 ? 'OT' : `${q - 4}OT`
}

/** Event types too noisy for the play-by-play feed. */
export const PBP_HIDDEN = new Set(['rim', 'board', 'swish', 'pass', 'catch', 'move', 'shot', 'assist'])
