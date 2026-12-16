import { createGame, DT, step } from './engine/game'
import type { Game, GameConfig, GameEvent } from './engine/types'
import type { Vec2, Vec3 } from './engine/vec'

export interface Snap { pos: Vec2[]; vel: Vec2[]; facing: number[]; z: number[]; ball: Vec3 }

export const snapshot = (g: Game): Snap => ({
  pos: g.players.map((p) => ({ ...p.pos })), vel: g.players.map((p) => ({ ...p.vel })),
  facing: g.players.map((p) => p.facing), z: g.players.map((p) => p.z), ball: { ...g.ballPos },
})

/** Shortest-angle lerp (handles the ±π wrap). */
export const lerpAngle = (a: number, b: number, k: number): number => {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a))
  return a + d * k
}

/** Render state between `prev` (previous tick) and the current game state. */
export function interp(prev: Snap, g: Game, alpha: number): Snap {
  const k = Math.max(0, Math.min(1, alpha)), l = (a: number, b: number) => a + (b - a) * k
  return {
    pos: g.players.map((p, i) => ({ x: l(prev.pos[i].x, p.pos.x), y: l(prev.pos[i].y, p.pos.y) })),
    vel: g.players.map((p, i) => ({ x: l(prev.vel[i].x, p.vel.x), y: l(prev.vel[i].y, p.vel.y) })),
    facing: g.players.map((p, i) => lerpAngle(prev.facing[i], p.facing, k)),
    z: g.players.map((p, i) => l(prev.z[i], p.z)),
    ball: { x: l(prev.ball.x, g.ballPos.x), y: l(prev.ball.y, g.ballPos.y), z: l(prev.ball.z, g.ballPos.z) },
  }
}

export class MatchRunner {
  game: Game
  prev: Snap
  acc = 0
  speed = 1
  paused = false
  constructor(cfg: GameConfig) { this.game = createGame(cfg); this.prev = snapshot(this.game) }

  /** Advance by real seconds; returns interpolation alpha and engine events from the steps taken. */
  advance(realDt: number): { alpha: number; events: GameEvent[] } {
    const events: GameEvent[] = []
    if (this.paused) return { alpha: 1, events }
    this.acc += Math.min(realDt, 0.25) * this.speed
    while (this.acc >= DT) {
      this.acc -= DT
      if (this.acc < DT) this.prev = snapshot(this.game) // only the last step's pre-state is ever interpolated from
      events.push(...step(this.game))
    }
    return { alpha: this.acc / DT, events }
  }

  /** Single tick (for paused stepping). */
  stepOnce(): GameEvent[] { this.prev = snapshot(this.game); return step(this.game) }

  /** Fast-forward simulated seconds without rendering; returns all events. */
  warp(simSeconds: number): GameEvent[] {
    const events: GameEvent[] = []
    for (let n = Math.round(simSeconds / DT); n > 0 && this.game.phase !== 'final'; n--) events.push(...step(this.game))
    this.prev = snapshot(this.game); this.acc = 0
    return events
  }
}

export let runner: MatchRunner
export function newMatch(cfg: GameConfig): MatchRunner {
  const old = runner
  runner = new MatchRunner(cfg)
  if (old) { runner.speed = old.speed; runner.paused = old.paused }
  eventBuf.length = 0
  return runner
}

/** Events waiting for the 10 Hz HUD sync to flush into the play-by-play. */
export const eventBuf: GameEvent[] = []
export const pushEvents = (ev: GameEvent[]): void => { eventBuf.push(...ev) }
export const drainEvents = (): GameEvent[] => eventBuf.splice(0)
