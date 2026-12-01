// 지도 생성: 해안선 마스크 → 고도 · 강 · 이동속도 · 방어 보너스 · 도시 · 내비게이션 격자.
import { MASK_RLE_B64, MASK_H, MASK_W } from './korea-mask';
import { CITY_DEFS, MAP_H, MAP_W, RIDGES, RIVERS, project } from './geo';
import { valueNoise } from '../sim/util';

export const enum Kind { Sea = 0, Land = 1, Foreign = 2, River = 3 }

export interface MapCity {
  id: number;
  name: string;
  x: number;
  y: number;
  tile: number;
  startCapital: boolean;
}

export interface GameMap {
  W: number;
  H: number;
  kind: Uint8Array;
  elev: Uint8Array;
  /** 이동 속도 배율 (0 = 통행 불가) */
  speed: Float32Array;
  /** 방어 보너스 (0.3 = +30%) */
  defense: Float32Array;
  cities: MapCity[];
  landCount: number;
  nav: NavGrid;
}

export interface NavGrid {
  size: number; // 한 칸 = size×size 타일
  W: number;
  H: number;
  /** 칸 평균 이동 속도 (0 = 통행 불가) */
  speed: Float32Array;
}

export const isPlayable = (k: number) => k === Kind.Land || k === Kind.River;

function decodeMask(): Uint8Array {
  if (MASK_W !== MAP_W || MASK_H !== MAP_H) throw new Error('mask size mismatch');
  const bin = atob(MASK_RLE_B64);
  const out = new Uint8Array(MAP_W * MAP_H);
  let o = 0;
  for (let i = 0; i < bin.length; i += 2) {
    const v = bin.charCodeAt(i), n = bin.charCodeAt(i + 1);
    out.fill(v, o, o + n);
    o += n;
  }
  return out;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

/** 내비 격자에서 바다 칸의 속도 (작을수록 바다를 피함) */
export const NAV_SEA = 0.28;

export const MOUNTAIN_ELEV = 150;
export const HILL_ELEV = 105;

export function generateMap(): GameMap {
  const W = MAP_W, H = MAP_H, N = W * H;
  const kind = decodeMask();
  const elev = new Uint8Array(N);

  // ── 고도: 산맥 능선 + 노이즈 ──
  const ridges = RIDGES.map((r) => ({ ...r, tp: r.pts.map(([lon, lat]) => project(lon, lat)) }));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (kind[i] === Kind.Sea) continue;
      let e = 0;
      for (const r of ridges) {
        let d = Infinity;
        for (let k = 0; k + 1 < r.tp.length; k++) {
          d = Math.min(d, distToSegment(x, y, r.tp[k][0], r.tp[k][1], r.tp[k + 1][0], r.tp[k + 1][1]));
        }
        if (d < r.width * 3) e = Math.max(e, r.height * Math.exp(-((d / r.width) ** 2)));
      }
      const n =
        valueNoise(x / 22, y / 22, 7) * 0.55 +
        valueNoise(x / 9, y / 9, 13) * 0.3 +
        valueNoise(x / 4, y / 4, 29) * 0.15;
      // 노이즈가 능선을 끊어 고개(통로)를 만든다
      e = e * (0.55 + 0.75 * n) + n * 55;
      elev[i] = Math.max(0, Math.min(255, e));
    }
  }

  // ── 강 ──
  for (const river of RIVERS) {
    const pts = river.pts.map(([lon, lat]) => project(lon, lat));
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
      for (let s = 0; s <= steps; s++) {
        // 살짝 구불구불하게
        const t = s / steps;
        const wob = (valueNoise((ax + t * (bx - ax)) / 6, (ay + t * (by - ay)) / 6, 41) - 0.5) * 4;
        const x = Math.round(ax + t * (bx - ax) + wob), y = Math.round(ay + t * (by - ay) - wob * 0.5);
        for (const [ox, oy] of [[0, 0], [1, 0]]) {
          const xx = x + ox, yy = y + oy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const i = yy * W + xx;
          if (kind[i] === Kind.Land) { kind[i] = Kind.River; elev[i] = Math.min(elev[i], 60); }
        }
      }
    }
  }

  // ── 이동 속도 / 방어 ──
  const speed = new Float32Array(N);
  const defense = new Float32Array(N);
  let landCount = 0;
  for (let i = 0; i < N; i++) {
    const k = kind[i];
    if (!isPlayable(k)) continue;
    landCount++;
    if (k === Kind.River) { speed[i] = 0.5; defense[i] = -0.15; continue; }
    const e = elev[i];
    if (e >= MOUNTAIN_ELEV) { speed[i] = 0.55; defense[i] = 0.3; }
    else if (e >= HILL_ELEV) { speed[i] = 0.8; defense[i] = 0.12; }
    else { speed[i] = 1; defense[i] = 0; }
  }

  // ── 도시 (가장 가까운 육지 타일로 스냅) ──
  const cities: MapCity[] = CITY_DEFS.map((c, id) => {
    const [px, py] = project(c.lon, c.lat);
    let best = -1, bestD = Infinity;
    for (let dy = -12; dy <= 12; dy++) {
      for (let dx = -12; dx <= 12; dx++) {
        const x = Math.round(px) + dx, y = Math.round(py) + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (kind[i] !== Kind.Land) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    if (best < 0) throw new Error(`city off map: ${c.name}`);
    // 도시 주변은 평지로
    const bx = best % W, by = (best / W) | 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const i = (by + dy) * W + bx + dx;
      if (kind[i] === Kind.Land && elev[i] > 80) { elev[i] = 80; speed[i] = 1; defense[i] = 0; }
    }
    return { id, name: c.name, x: bx + 0.5, y: by + 0.5, tile: best, startCapital: !!c.capital };
  });

  // ── 내비게이션 격자 ──
  const S = 3;
  const NW = Math.ceil(W / S), NH = Math.ceil(H / S);
  const navSpeed = new Float32Array(NW * NH);
  for (let cy = 0; cy < NH; cy++) {
    for (let cx = 0; cx < NW; cx++) {
      let sum = 0, cnt = 0, sea = 0;
      for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
        const x = cx * S + dx, y = cy * S + dy;
        if (x >= W || y >= H) continue;
        const sp = speed[y * W + x];
        if (sp > 0) { sum += sp; cnt++; }
        else if (kind[y * W + x] === Kind.Sea) sea++;
      }
      // 바다 칸은 상륙정으로 지나갈 수 있지만 비용이 크다 (육로를 우선)
      navSpeed[cy * NW + cx] = cnt >= 4 ? sum / cnt : sea >= 5 ? NAV_SEA : 0;
    }
  }

  return { W, H, kind, elev, speed, defense, cities, landCount, nav: { size: S, W: NW, H: NH, speed: navSpeed } };
}
