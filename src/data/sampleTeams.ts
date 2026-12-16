import type { Pos, PlayerInfo, Ratings, TeamInfo } from '../engine/types'

type R19 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number]
const KEYS: (keyof Ratings)[] = ['speed', 'accel', 'vertical', 'strength', 'finishing', 'dunk', 'close', 'mid', 'three', 'ft',
  'handle', 'pass', 'offIQ', 'perimD', 'interiorD', 'steal', 'block', 'helpIQ', 'rebound']
const BODY: Record<Pos, [number, number, number]> = { PG: [75, 79, 190], SG: [77, 81, 205], SF: [80, 85, 220], PF: [81, 86, 240], C: [84, 89, 255] }

const player = (id: string, name: string, number: number, pos: Pos, skin: number, r: R19): PlayerInfo => {
  const [heightIn, wingspanIn, weightLb] = BODY[pos]
  return { id, name, number, pos, heightIn, wingspanIn, weightLb, skin, r: Object.fromEntries(KEYS.map((k, i) => [k, r[i]])) as unknown as Ratings }
}

export const METRO_COMETS: TeamInfo = {
  id: 'met', city: 'Metro', name: 'Comets', abbr: 'MET', primary: '#1d4ed8', secondary: '#f59e0b',
  players: [
    player('met-pg', 'Dante Vale', 1, 'PG', 1, [88, 86, 78, 55, 80, 62, 74, 68, 70, 76, 85, 78, 74, 66, 40, 70, 35, 62, 42]),
    player('met-sg', 'Marcus Reyes', 7, 'SG', 3, [80, 78, 74, 58, 70, 60, 72, 76, 78, 80, 74, 68, 70, 72, 45, 64, 40, 60, 45]),
    player('met-sf', 'Tyrell Okafor', 23, 'SF', 4, [74, 72, 72, 66, 68, 64, 70, 80, 88, 84, 62, 62, 72, 68, 52, 58, 45, 64, 58]),
    player('met-pf', 'Jonas Brandt', 34, 'PF', 0, [66, 64, 70, 80, 74, 72, 78, 66, 55, 66, 48, 56, 64, 58, 74, 44, 62, 70, 74]),
    player('met-c', 'Luka Petrov', 50, 'C', 2, [58, 55, 68, 88, 78, 76, 82, 50, 35, 58, 40, 52, 60, 45, 78, 42, 72, 72, 82]),
  ],
}

export const HARBOR_KINGS: TeamInfo = {
  id: 'hbk', city: 'Harbor', name: 'Kings', abbr: 'HBK', primary: '#b91c1c', secondary: '#111827',
  players: [
    player('hbk-pg', 'Andre Whitfield', 3, 'PG', 4, [82, 80, 70, 52, 68, 50, 66, 70, 76, 78, 82, 84, 76, 74, 38, 72, 30, 64, 40]),
    player('hbk-sg', 'Cole Maddox', 11, 'SG', 0, [78, 76, 72, 56, 72, 58, 74, 85, 80, 82, 70, 60, 72, 70, 44, 62, 38, 58, 44]),
    player('hbk-sf', 'Isaiah Greer', 21, 'SF', 3, [74, 70, 74, 68, 70, 68, 72, 68, 66, 72, 60, 60, 66, 72, 56, 60, 48, 62, 60]),
    player('hbk-pf', 'Ruben Salazar', 32, 'PF', 2, [64, 60, 68, 82, 72, 70, 76, 60, 48, 62, 46, 54, 62, 56, 76, 40, 64, 72, 76]),
    player('hbk-c', 'Gideon Marsh', 55, 'C', 1, [56, 52, 70, 90, 74, 72, 80, 45, 30, 55, 38, 50, 58, 40, 85, 40, 88, 74, 86]),
  ],
}

export const SAMPLE_TEAMS: [TeamInfo, TeamInfo] = [METRO_COMETS, HARBOR_KINGS]
