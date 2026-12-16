import { useState } from 'react'
import type { PlayType, Scheme } from '../engine/types'
import type { CamMode } from '../renderer/camera/BroadcastCamera'
import { runner } from '../loop'
import { SPEEDS, useUi, type Overlays } from './store'

const btn = 'rounded bg-white/10 px-1.5 py-0.5 hover:bg-white/20'
const on = 'bg-amber-500 text-black hover:bg-amber-500'
const sel = 'rounded bg-black/60 px-1 py-0.5'
const PLAYS: (PlayType | '')[] = ['', 'pnr', 'iso', 'post', 'motion', 'fastbreak']
const CAMS: CamMode[] = ['broadcast', 'high', 'baseline', 'follow', 'free']

export function DebugPanel() {
  const [open, setOpen] = useState(true)
  const u = useUi()
  const player = u.selectedId ? runner.game.players.find((p) => p.id === u.selectedId) : null
  return (
    <div className="absolute left-3 top-3 w-56 rounded bg-black/70 p-2 text-[11px] tracking-tight text-white backdrop-blur">
      <button className="flex w-full justify-between font-semibold" onClick={() => setOpen(!open)}>
        <span>Debug</span><span>{open ? '–' : '+'}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex flex-wrap gap-1">
            <button className={`${btn} ${u.paused ? on : ''}`} onClick={() => u.setPaused(!u.paused)}>{u.paused ? 'Resume' : 'Pause'}</button>
            <button className={btn} disabled={!u.paused} onClick={u.requestStep}>Step</button>
          </div>
          <div className="flex flex-wrap gap-1">
            {SPEEDS.map((s) => <button key={s} className={`${btn} tabular-nums ${u.speed === s ? on : ''}`} onClick={() => u.setSpeed(s)}>{s}x</button>)}
          </div>
          <label className="flex justify-between">Camera
            <select className={sel} value={u.camera} onChange={(e) => u.setCamera(e.target.value as CamMode)}>
              {CAMS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex justify-between">Quality
            <button className={btn} onClick={() => u.setQuality(u.quality === 'high' ? 'low' : 'high')}>{u.quality}</button>
          </label>
          <div className="grid grid-cols-2">
            {(Object.keys(u.overlays) as (keyof Overlays)[]).map((k) => (
              <label key={k}><input type="checkbox" checked={u.overlays[k]} onChange={() => u.toggleOverlay(k)} /> {k}</label>
            ))}
          </div>
          <label className="flex justify-between">Force play
            <select className={sel} value={u.forcedPlay ?? ''} onChange={(e) => u.setForcedPlay((e.target.value || null) as PlayType | null)}>
              {PLAYS.map((p) => <option key={p} value={p}>{p || 'none'}</option>)}
            </select>
          </label>
          {([0, 1] as const).map((i) => (
            <label key={i} className="flex justify-between">{u.hud.teams[i].abbr} scheme
              <select className={sel} value={u.scheme[i]} onChange={(e) => u.setScheme(i, e.target.value as Scheme)}>
                <option>drop</option><option>switch</option>
              </select>
            </label>
          ))}
          <div className="flex items-center justify-between gap-1">
            <select className={sel} value={u.quarterMinutes} onChange={(e) => u.setQuarterMinutes(+e.target.value)}>
              {[3, 6, 12].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
            <input className={`${sel} w-14 tabular-nums`} type="number" value={u.seed} onChange={(e) => u.setSeed(+e.target.value || 0)} />
            <button className={btn} onClick={u.newGame}>New game</button>
          </div>
          <a className="text-amber-400 underline" href="?lab">Animation lab</a>
          {player && (
            <div className="border-t border-white/20 pt-1">
              <b>#{player.info.number} {player.info.name}</b>
              {Object.entries(u.weights).map(([k, v]) => <div key={k} className="flex justify-between tabular-nums text-white/70"><span>{k}</span><span>{v.toFixed(2)}</span></div>)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
