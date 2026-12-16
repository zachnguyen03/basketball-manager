import { useUi } from './store'
import { fmtClock, fmtShot, quarterLabel } from './format'

function Dots({ n }: { n: number }) {
  return (
    <span className="flex gap-0.5">
      {[0, 1, 2, 3, 4].map((i) => <i key={i} className={`h-1 w-1 rounded-full ${i < n ? 'bg-amber-400' : 'bg-white/20'}`} />)}
    </span>
  )
}

export function Scorebug() {
  const h = useUi((s) => s.hud)
  const team = (i: 0 | 1) => {
    const t = h.teams[i], poss = h.possession === i && h.phase !== 'final'
    return (
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-2 px-2 py-0.5" style={{ background: t.primary }}>
          <span className="w-4 text-xs text-white">{poss ? '▸' : ''}</span>
          <span className="w-9 text-sm font-bold tracking-tight text-white">{t.abbr}</span>
          <span className="w-7 text-right text-xl font-bold leading-none text-white">{h.score[i]}</span>
        </div>
        <div className="flex items-center gap-1 px-2 text-[9px] leading-none text-white/60">
          <Dots n={Math.min(5, h.teamFouls[i])} />
          {h.teamFouls[1 - i] >= 5 && <b className="text-amber-400">BONUS</b>}
        </div>
      </div>
    )
  }
  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-stretch gap-3 rounded bg-black/70 p-1.5 tabular-nums tracking-tight text-white backdrop-blur">
      {team(0)}
      <div className="flex min-w-24 flex-col items-center justify-center leading-tight">
        {h.phase === 'final'
          ? <span className="text-base font-bold tracking-widest text-amber-400">FINAL</span>
          : <>
              <span className="text-[10px] uppercase text-white/60">{quarterLabel(h.quarter)}</span>
              <span className="text-lg font-bold">{fmtClock(h.clock)}</span>
            </>}
      </div>
      {h.phase !== 'final' && (
        <div className={`flex w-7 items-center justify-center self-center text-lg font-bold ${h.shotClock <= 5 ? 'text-red-500' : 'text-amber-300'}`}>
          {h.shotClock <= h.clock ? fmtShot(h.shotClock) : ''}
        </div>
      )}
      {team(1)}
    </div>
  )
}
