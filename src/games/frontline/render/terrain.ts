// 고해상도 지형 레이어 (화면 표시 전용).
// 게임 계산 격자(420×780)의 K배 해상도로 해안선 · 고도 음영 · 얕은 바다 · 강을 그린다.
// 지도는 매 판 같으므로 한 번 만들어 캐시한다.
import { MASK_H, MASK_RLE_B64, MASK_W } from '../map/korea-mask-x3';
import { RIVERS, project } from '../map/geo';
import type { GameMap } from '../map/mapgen';
import { valueNoise } from '../sim/util';

export const K = 3;

export interface HiMap {
  W: number;
  H: number;
  /** 0 = 바다, 1 = 한반도, 2 = 외국 */
  mask: Uint8Array;
  base: HTMLCanvasElement;
}

let cache: HiMap | null = null;

function decodeMask(): Uint8Array {
  const bin = atob(MASK_RLE_B64);
  const out = new Uint8Array(MASK_W * MASK_H);
  let o = 0;
  for (let i = 0; i < bin.length; i += 2) {
    const n = bin.charCodeAt(i + 1);
    out.fill(bin.charCodeAt(i), o, o + n);
    o += n;
  }
  return out;
}

export function getHiMap(map: GameMap): HiMap {
  if (cache) return cache;
  const W = map.W * K, H = map.H * K;
  if (W !== MASK_W || H !== MASK_H) throw new Error('hi mask size mismatch');
  const mask = decodeMask();

  // 고도: 계산 격자 고도를 부드럽게 보간 + 잔무늬
  const ew = map.W, eh = map.H, elev = map.elev;
  const E = (u: number, v: number) => {
    u = Math.max(0, Math.min(ew - 1.001, u)); v = Math.max(0, Math.min(eh - 1.001, v));
    const x = u | 0, y = v | 0, fx = u - x, fy = v - y;
    const i = y * ew + x;
    const a = elev[i], b = elev[i + 1], c = elev[i + ew], d = elev[i + ew + 1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(W, H);
  const px = img.data;
  const lerp3 = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const LOW = [108, 142, 84], HILL = [138, 144, 94], MTN = [140, 122, 98], PEAK = [196, 188, 176];

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const m = mask[i];
      let c: number[];
      if (m === 0) {
        // 바다: 해안 가까울수록 밝게 (얕은 물)
        let near = 0;
        for (let dy = -3; dy <= 3 && near < 2; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -3; dx <= 3; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= W || mask[yy * W + xx] === 0) continue;
            near = Math.max(near, Math.abs(dx) + Math.abs(dy) <= 2 ? 2 : 1);
            if (near === 2) break;
          }
        }
        const n = valueNoise(x / 40, y / 40, 3) * 0.6 + valueNoise(x / 12, y / 12, 5) * 0.4;
        c = [14 + n * 8, 34 + n * 10, 60 + n * 12];
        if (near === 1) c = lerp3(c, [34, 74, 104], 0.55);
        if (near === 2) c = lerp3(c, [52, 104, 132], 0.7);
      } else {
        const u = (x + 0.5) / K - 0.5, v = (y + 0.5) / K - 0.5;
        const fine = (valueNoise(x / 5, y / 5, 17) - 0.5) * 14;
        const e = E(u, v) + fine;
        if (e < 105) c = lerp3(LOW, HILL, Math.max(0, e) / 105);
        else if (e < 150) c = lerp3(HILL, MTN, (e - 105) / 45);
        else c = lerp3(MTN, PEAK, Math.min(1, (e - 150) / 90));
        // 북서쪽 광원 음영
        const slope = (E(u - 0.6, v - 0.6) - E(u + 0.6, v + 0.6)) + fine * 0.15;
        const s = Math.max(0.68, Math.min(1.32, 1 + slope * 0.016));
        c = [c[0] * s, c[1] * s, c[2] * s];
        if (m === 2) { const gr = (c[0] + c[1] + c[2]) / 3; c = [gr * 0.42 + 20, gr * 0.42 + 22, gr * 0.42 + 28]; }
        // 해안선 테두리
        const coast = (x > 0 && mask[i - 1] === 0) || (x < W - 1 && mask[i + 1] === 0) ||
          (y > 0 && mask[i - W] === 0) || (y < H - 1 && mask[i + W] === 0);
        if (coast) c = [c[0] * 0.72, c[1] * 0.72, c[2] * 0.72];
      }
      px[i * 4] = c[0]; px[i * 4 + 1] = c[1]; px[i * 4 + 2] = c[2]; px[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // 강: 게임 계산과 같은 위치를 매끈한 선으로
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const river of RIVERS) {
    const pts = river.pts.map(([lon, lat]) => project(lon, lat));
    const line: Array<[number, number]> = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2);
      for (let s = 0; s <= steps; s += 2) {
        const t = s / steps;
        const wob = (valueNoise((ax + t * (bx - ax)) / 6, (ay + t * (by - ay)) / 6, 41) - 0.5) * 4;
        line.push([(ax + t * (bx - ax) + wob + 1) * K, (ay + t * (by - ay) - wob * 0.5 + 0.5) * K]);
      }
    }
    // 상류는 가늘게, 하류는 굵게
    for (let k = 0; k + 1 < line.length; k++) {
      const f = k / line.length;
      g.strokeStyle = 'rgb(66, 124, 176)';
      g.lineWidth = K * (0.6 + f * 1.1);
      g.beginPath(); g.moveTo(line[k][0], line[k][1]); g.lineTo(line[k + 1][0], line[k + 1][1]); g.stroke();
    }
  }

  cache = { W, H, mask, base: canvas };
  return cache;
}
