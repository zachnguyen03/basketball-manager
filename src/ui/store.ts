import { create } from 'zustand'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import type { CamMode } from '../renderer/camera/BroadcastCamera'
import type { Quality } from '../renderer/Court'
import type { Phase, PlayType, Scheme, TeamIdx } from '../engine/types'
import { drainEvents, newMatch, runner } from '../loop'
import { fmtClock, PBP_HIDDEN } from './format'

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8] as const
export interface Overlays { targets: boolean; assignments: boolean; zones: boolean; skeleton: boolean }
export interface TeamHud { abbr: string; name: string; primary: string; secondary: string }
export interface Hud {
  teams: [TeamHud, TeamHud]; score: [number, number]; quarter: number; clock: number; shotClock: number
  possession: TeamIdx; teamFouls: [number, number]; phase: Phase; play: string | null
}
export interface PbpLine { id: number; quarter: number; clock: string; text: string; team: TeamIdx | null }

interface Ui {
  paused: boolean; speed: number; camera: CamMode; quality: Quality; overlays: Overlays
  selectedId: string | null; forcedPlay: PlayType | null; scheme: [Scheme, Scheme]
  quarterMinutes: number; seed: number
  hud: Hud; pbp: PbpLine[]; weights: Record<string, number>
  /** Incremented to request one tick while paused; the match loop consumes it. */
  stepRequest: number
  setPaused(v: boolean): void; setSpeed(v: number): void; setCamera(v: CamMode): void; setQuality(v: Quality): void
  toggleOverlay(k: keyof Overlays): void; select(id: string | null): void
  setForcedPlay(v: PlayType | null): void; setScheme(i: 0 | 1, v: Scheme): void
  setQuarterMinutes(v: number): void; setSeed(v: number): void
  setWeights(w: Record<string, number>): void; requestStep(): void
  newGame(): void
  /** 10 Hz: copy runner state into `hud` and flush buffered events into `pbp`. */
  sync(): void
}

const teamHud = (i: 0 | 1): TeamHud => {
  const t = SAMPLE_TEAMS[i]
  return { abbr: t.abbr, name: t.name, primary: t.primary, secondary: t.secondary }
}
const readHud = (): Hud => {
  const g = runner.game
  return {
    teams: [teamHud(0), teamHud(1)], score: [...g.score], quarter: g.quarter, clock: g.clock, shotClock: g.shotClock,
    possession: g.possession, teamFouls: [...g.teamFouls], phase: g.phase, play: g.play?.type ?? null,
  }
}

const DEFAULT = { seed: 1, quarterMinutes: 12, scheme: ['drop', 'drop'] as [Scheme, Scheme] }
newMatch({ ...DEFAULT, teams: SAMPLE_TEAMS })
let pbpId = 0

export const useUi = create<Ui>((set, get) => ({
  paused: false, speed: 1, camera: 'broadcast', quality: 'high',
  overlays: { targets: false, assignments: false, zones: false, skeleton: false },
  selectedId: null, forcedPlay: null, scheme: DEFAULT.scheme, quarterMinutes: DEFAULT.quarterMinutes, seed: DEFAULT.seed,
  hud: readHud(), pbp: [], weights: {}, stepRequest: 0,
  setPaused: (paused) => { runner.paused = paused; set({ paused }) },
  setSpeed: (speed) => { runner.speed = speed; set({ speed }) },
  setCamera: (camera) => set({ camera }),
  setQuality: (quality) => set({ quality }),
  toggleOverlay: (k) => set((s) => ({ overlays: { ...s.overlays, [k]: !s.overlays[k] } })),
  select: (selectedId) => set({ selectedId }),
  setForcedPlay: (forcedPlay) => { runner.game.forcedPlay = forcedPlay; set({ forcedPlay }) },
  setScheme: (i, v) => {
    const scheme: [Scheme, Scheme] = [...get().scheme]
    scheme[i] = v
    runner.game.cfg.scheme[i] = v
    set({ scheme })
  },
  setQuarterMinutes: (quarterMinutes) => set({ quarterMinutes }),
  setSeed: (seed) => set({ seed }),
  setWeights: (weights) => set({ weights }),
  requestStep: () => set((s) => ({ stepRequest: s.stepRequest + 1 })),
  newGame: () => {
    const s = get()
    newMatch({ seed: s.seed, quarterMinutes: s.quarterMinutes, teams: SAMPLE_TEAMS, scheme: [...s.scheme] })
    runner.game.forcedPlay = s.forcedPlay
    set({ pbp: [], hud: readHud() })
  },
  sync: () => {
    const lines = drainEvents().filter((e) => !PBP_HIDDEN.has(e.type)).map((e): PbpLine => ({
      id: pbpId++, quarter: e.q, clock: fmtClock(e.clock), text: e.text, team: e.team ?? null,
    }))
    set((s) => ({ hud: readHud(), ...(lines.length ? { pbp: [...s.pbp, ...lines].slice(-40) } : {}) }))
  },
}))
