// 내비게이션 격자 위 A* 길찾기 + 경로 단순화.
import type { GameMap, NavGrid } from '../map/mapgen';
import { MinHeap } from './util';

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
] as const;

export class Pathfinder {
  private g: Float64Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private cur = 0;
  private nav: NavGrid;

  constructor(private map: GameMap) {
    this.nav = map.nav;
    const n = this.nav.W * this.nav.H;
    this.g = new Float64Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
  }

  cellOf(x: number, y: number) {
    const s = this.nav.size;
    const cx = Math.max(0, Math.min(this.nav.W - 1, Math.floor(x / s)));
    const cy = Math.max(0, Math.min(this.nav.H - 1, Math.floor(y / s)));
    return cy * this.nav.W + cx;
  }

  /** 가장 가까운 통행 가능 칸 */
  nearestPassable(cell: number): number {
    const { W, H, speed } = this.nav;
    if (speed[cell] > 0) return cell;
    const cx = cell % W, cy = (cell / W) | 0;
    for (let r = 1; r < 40; r++) {
      let best = -1, bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const c = y * W + x;
        if (speed[c] > 0 && dx * dx + dy * dy < bestD) { bestD = dx * dx + dy * dy; best = c; }
      }
      if (best >= 0) return best;
    }
    return cell;
  }

  /** (sx,sy) → (tx,ty) 경로. 타일 좌표 웨이포인트 목록(마지막 = 목표) 또는 null */
  find(sx: number, sy: number, tx: number, ty: number, maxExpand = 20000): Array<[number, number]> | null {
    const { W, size, speed } = this.nav;
    const start = this.nearestPassable(this.cellOf(sx, sy));
    const goal = this.nearestPassable(this.cellOf(tx, ty));
    if (start === goal) return [[tx, ty]];
    const stamp = ++this.cur;
    const g = this.g, from = this.from, st = this.stamp;
    const gx = goal % W, gy = (goal / W) | 0;
    const h = (c: number) => {
      const dx = Math.abs((c % W) - gx), dy = Math.abs(((c / W) | 0) - gy);
      return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * 1.15;
    };
    const open = new MinHeap();
    g[start] = 0; from[start] = -1; st[start] = stamp;
    open.push(h(start), start);
    let expanded = 0, found = false;
    while (open.size) {
      const c = open.pop();
      if (c === goal) { found = true; break; }
      if (++expanded > maxExpand) break;
      const cx = c % W, cy = (c / W) | 0;
      const gc = g[c];
      for (const [dx, dy, len] of DIRS) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= this.nav.H) continue;
        const n = y * W + x;
        const sp = speed[n];
        if (sp <= 0) continue;
        // 대각선은 양옆이 막혀 있으면 금지 (해안 모서리 통과 방지)
        if (dx && dy && (speed[cy * W + x] <= 0 || speed[y * W + cx] <= 0)) continue;
        const ng = gc + len / sp;
        if (st[n] === stamp && g[n] <= ng) continue;
        st[n] = stamp; g[n] = ng; from[n] = c;
        open.push(ng + h(n), n);
      }
    }
    if (!found) return null;
    const cells: number[] = [];
    for (let c = goal; c !== -1; c = from[c]) cells.push(c);
    cells.reverse();
    // 시야가 통하는 칸은 건너뛰어 웨이포인트를 줄인다
    const pts: Array<[number, number]> = [];
    let anchor = 0;
    for (let i = 2; i < cells.length; i++) {
      if (!this.lineClear(cells[anchor], cells[i])) {
        anchor = i - 1;
        pts.push([(cells[anchor] % W + 0.5) * size, (((cells[anchor] / W) | 0) + 0.5) * size]);
      }
    }
    pts.push([tx, ty]);
    return pts;
  }

  /** 두 칸 사이 직선이 통행 가능한 칸만 지나는지 + 느린 지형을 길게 지나지 않는지 */
  private lineClear(a: number, b: number): boolean {
    const { W, speed } = this.nav;
    const ax = a % W, ay = (a / W) | 0, bx = b % W, by = (b / W) | 0;
    const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
    let slow = 0;
    for (let i = 1; i < n; i++) {
      const x = Math.round(ax + ((bx - ax) * i) / n), y = Math.round(ay + ((by - ay) * i) / n);
      const sp = speed[y * W + x];
      if (sp <= 0) return false;
      if (sp < 0.75) slow++;
    }
    return slow <= 2;
  }

  /** 육지(한반도) 통행 가능 여부 */
  passable(x: number, y: number): boolean {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= this.map.W || yi >= this.map.H) return false;
    return this.map.speed[yi * this.map.W + xi] > 0;
  }

  /** 바다 포함 이동 가능 여부 (상륙정). 외국 땅만 불가 */
  travelable(x: number, y: number): boolean {
    const xi = x | 0, yi = y | 0;
    if (xi < 1 || yi < 1 || xi >= this.map.W - 1 || yi >= this.map.H - 1) return false;
    const i = yi * this.map.W + xi;
    return this.map.speed[i] > 0 || this.map.kind[i] === 0;
  }

  isSea(x: number, y: number): boolean {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= this.map.W || yi >= this.map.H) return false;
    return this.map.kind[yi * this.map.W + xi] === 0;
  }
}
