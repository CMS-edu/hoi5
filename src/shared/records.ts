// 유저별 · 게임별 기록. 게스트 기록은 저장하지 않는다.
import type { User } from './auth';

export interface GameRecord {
  best: number;
  plays: number;
  lastPlayed: number;
}

const key = (u: User) => `cmstar.records.${u.username.toLowerCase()}`;

export function loadRecords(user: User): Record<string, GameRecord> {
  if (user.guest) return {};
  try { return JSON.parse(localStorage.getItem(key(user)) ?? '{}'); } catch { return {}; }
}

/** 한 판이 끝났을 때 호출. higherIsBetter=false면 낮을수록 좋은 기록(예: 클리어 시간). */
export function submitRecord(user: User, gameId: string, score: number, higherIsBetter = true): GameRecord | null {
  if (user.guest) return null;
  const all = loadRecords(user);
  const prev = all[gameId];
  const better = !prev || (higherIsBetter ? score > prev.best : score < prev.best);
  const rec: GameRecord = {
    best: better ? score : prev.best,
    plays: (prev?.plays ?? 0) + 1,
    lastPlayed: Date.now(),
  };
  all[gameId] = rec;
  try { localStorage.setItem(key(user), JSON.stringify(all)); } catch { /* ignore */ }
  return rec;
}
