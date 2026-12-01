// 멀티플레이 통신 규약 (클라이언트 ↔ 서버, WebSocket JSON)
import type { Difficulty } from '../games/frontline/sim/constants';
import type { GameEvent } from '../games/frontline/sim/world';

export type DeployMode = 'front' | 'rally' | 'hold';

/** 플레이어 명령. 혼자 하기에서도 같은 형식을 쓴다 (sim/commands.ts). */
export type GameCommand =
  | { c: 'enqueue'; unit: number }
  | { c: 'move'; divs: number[]; x: number; y: number }
  | { c: 'hold'; divs: number[] }
  | { c: 'front'; divs: number[]; enemy: number }
  | { c: 'offense'; front: number; on: boolean }
  | { c: 'ally'; target: number }
  | { c: 'break'; target: number }
  | { c: 'answer'; from: number; accept: boolean }
  | { c: 'deploy'; mode: DeployMode }
  | { c: 'rally'; x: number; y: number }
  | { c: 'auto'; on: boolean };

export interface RoomSettings { difficulty: Difficulty; speed: number; map: string; }

export interface LobbyPlayer { id: string; name: string; slot: number; ready: boolean; host: boolean; }

export interface LobbyState {
  room: string;
  players: LobbyPlayer[];
  you: string;
  settings: RoomSettings;
  /** 시작까지 남은 초 */
  startsIn: number;
}

export interface GameInit {
  seed: number;
  mapId: string;
  humans: Array<{ slot: number; name: string }>;
  commanderIds: string[];
  difficulty: Difficulty;
  speed: number;
  you: number;
}

/** 서버 → 클라이언트 상태 스냅샷 (초당 10회) */
export interface Snap {
  t: number;
  over: boolean;
  winner: number;
  /** 나라별 숫자 묶음 (sim/netsync.ts NATION_FIELDS 순서) */
  nations: number[][];
  queues: number[][];
  rally: Array<[number, number] | null>;
  /** [owner, garrison, siegeBy] × 도시 */
  cities: number[];
  /** 부대 묶음 (DIV_FIELDS개씩) */
  divs: number[];
  /** 사람 플레이어 부대의 남은 경로 [divId, x, y, x, y, ...] */
  paths: number[][];
  /** base64: 병사 (10바이트씩) */
  soldiers: string;
  /** base64: 사격 (9바이트씩) */
  shots: string;
  /** base64: 바뀐 타일 Uint32 (tile << 4 | owner + 1) */
  tiles: string;
  /** base64 RLE: 첫 스냅샷의 전체 영토 */
  ownerRle?: string;
  /** [id, nation, enemy, offensive, divIds[], points(flat), objective [x,y] 또는 []] */
  fronts: Array<[number, number, number, number, number[], number[], number[]]>;
  /** 동맹 행렬 '0'/'1' 문자열 (n×n) */
  allied: string;
  allyCooldown: number[];
  /** 내 기준 proposeAgain[me][*] */
  again: number[];
  /** grudge[*][me] */
  grudge: number[];
  /** borderLen 행렬 (n×n) */
  borders: number[];
  proposals: Array<[number, number]>; // [from, expires]
  events: GameEvent[];
}

export type ClientMsg =
  | { t: 'queue'; name: string }
  | { t: 'leave' }
  | { t: 'pick'; slot: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; settings: Partial<RoomSettings> }
  | { t: 'cmd'; cmd: GameCommand };

export type ServerMsg =
  | { t: 'queued'; count: number }
  | { t: 'lobby'; lobby: LobbyState }
  | { t: 'start'; init: GameInit }
  | { t: 'snap'; snap: Snap }
  | { t: 'notice'; text: string }
  | { t: 'error'; text: string };
