import { useUi } from './store'

export function PlayByPlay() {
  const pbp = useUi((s) => s.pbp), teams = useUi((s) => s.hud.teams)
  const lines = pbp.slice(-8)
  return (
    <div className="pointer-events-none absolute right-3 top-1/2 flex w-64 -translate-y-1/2 flex-col gap-1 text-xs tracking-tight text-white">
      {lines.map((l, i) => (
        <div key={l.id} className="flex gap-2 rounded bg-black/70 px-2 py-1 backdrop-blur" style={{ opacity: 0.35 + 0.65 * ((i + 1) / lines.length) }}>
          <i className="w-1 shrink-0 rounded-sm" style={{ background: l.team === null ? '#9ca3af' : teams[l.team].primary }} />
          <span className="w-12 shrink-0 tabular-nums text-white/50">Q{l.quarter} {l.clock}</span>
          <span>{l.text}</span>
        </div>
      ))}
    </div>
  )
}
