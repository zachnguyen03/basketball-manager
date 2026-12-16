import type { Vec2, Vec3 } from './vec'; import type { Rng } from './rng'; import type { Side } from './court';
export type TeamIdx = 0 | 1; export type Hand = 'L' | 'R'; export type Pos = 'PG'|'SG'|'SF'|'PF'|'C';
export interface Ratings { speed:number; accel:number; vertical:number; strength:number; finishing:number; dunk:number; close:number; mid:number; three:number; ft:number; handle:number; pass:number; offIQ:number; perimD:number; interiorD:number; steal:number; block:number; helpIQ:number; rebound:number } // 25..99
export interface PlayerInfo { id:string; name:string; number:number; pos:Pos; heightIn:number; wingspanIn:number; weightLb:number; skin:number /*0..4*/; r:Ratings }
export interface TeamInfo { id:string; city:string; name:string; abbr:string; primary:string; secondary:string; players:PlayerInfo[] /*5*/ }
export type ActionKind = 'none'|'dribbleMove'|'shoot'|'layup'|'dunk'|'pass'|'catch'|'screen'|'boxOut'|'contest'|'rebound'|'stumble'|'closeout';
export type ShotVariant = 'set'|'pullup'|'fadeaway'|'floater'|'hook'|'stepback'|'ft';
export type LayupVariant = 'fingerRoll'|'euro'|'reverse'|'contact';
export type DunkVariant = 'tomahawk'|'twoHand'|'windmill'|'alleyOop';
export type MoveVariant = 'crossover'|'betweenLegs'|'behindBack'|'hesitation'|'stepback'|'speedBurst';
export type PassVariant = 'chest'|'bounce'|'lob'|'overhead';
export type KeyName = 'gather'|'jump'|'release'|'contact'|'land'|'handSwap'|'arrive';
export interface Action { kind:ActionKind; variant:string; hand:Hand; start:number; end:number; keys:Partial<Record<KeyName,number>> /*absolute sim times*/; jumpHeight:number }
export interface PlayerState { id:string; team:TeamIdx; slot:number; info:PlayerInfo; pos:Vec2; vel:Vec2; facing:number; z:number; target:Vec2; urgency:number /*0..1.1*/; faceTo:Vec2|null; action:Action; guarding:string|null; role:string; beatenUntil:number }
export type BallState =
  | { mode:'held'; holder:string; hand:Hand; since:number }
  | { mode:'dribble'; holder:string; hand:Hand; phase:number; period:number }
  | { mode:'flight'; kind:'shot'|'pass'|'loose'; vel:Vec3; from:string|null; to:string|null; touchedRim:boolean; points:0|1|2|3; arriveAt:number; side:Side }
  | { mode:'dead' };
export type Phase = 'jumpball'|'inbound'|'live'|'freethrow'|'dead'|'final';
export type PlayType = 'pnr'|'iso'|'post'|'motion'|'fastbreak';
export type Scheme = 'drop'|'switch';
export interface BoxLine { min:number; pts:number; fgm:number; fga:number; tpm:number; tpa:number; ftm:number; fta:number; oreb:number; dreb:number; ast:number; stl:number; blk:number; tov:number; pf:number }
export type EventType = 'jumpball'|'shot'|'make'|'miss'|'block'|'rebound'|'assist'|'steal'|'turnover'|'foul'|'ft'|'violation'|'quarterEnd'|'final'|'rim'|'board'|'pass'|'catch'|'move'|'swish'|'deflection';
export interface GameEvent { t:number; q:number; clock:number; type:EventType; team?:TeamIdx; player?:string; side?:Side; text:string }
export interface GameConfig { seed:number; quarterMinutes:number; teams:[TeamInfo,TeamInfo]; scheme:[Scheme,Scheme] }
export interface PendingShot { shooter:string; kind:'shoot'|'layup'|'dunk'; variant:string; make:boolean; points:2|3; blockedBy:string|null; fouledBy:string|null; contestDist:number }
export interface Game {
  cfg:GameConfig; rng:Rng; tick:number; t:number; quarter:number; clock:number; shotClock:number;
  phase:Phase; phaseUntil:number; afterDead:'inbound'|'freethrow'|'jumpball'|null;
  possession:TeamIdx; score:[number,number]; teamFouls:[number,number];
  players:PlayerState[] /*0-4 team0, 5-9 team1*/; ball:BallState; ballPos:Vec3;
  box:Record<string,BoxLine>; play:{ type:PlayType; startedAt:number; step:number; data:Record<string,unknown> } | null;
  forcedPlay:PlayType|null; lastPass:{ from:string; to:string; t:number }|null; pendingShot:PendingShot|null;
  ft:{ shooter:string; total:number; done:number; side:Side }|null;
  inbound:{ team:TeamIdx; spot:Vec2; inbounder:string; readyAt:number }|null;
  reboundSpot:Vec2|null; transitionUntil:number; lastTouch:TeamIdx; events:GameEvent[];
}
