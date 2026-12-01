// Canvas2D 렌더러: 영토(픽셀 단위) + 병사 + 사격 효과 + 라벨.
import { STATS, UnitType } from '../sim/constants';
import type { Division, World } from '../sim/world';
import { K, type HiMap } from './terrain';

export interface Camera { x: number; y: number; zoom: number; }

export interface DrawState {
  selected: Set<Division>;
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  frontMode: boolean;
  hoverNation: number;
  moveMarker: { x: number; y: number; t: number } | null;
}

const BS = 4; // 다시 그리기 블록 크기 (계산 격자 타일)
/** 병종별 도형 크기 (타일 단위, 화면에서는 최소·최대 픽셀로 제한) */
const UNIT_R = [0.6, 0.85, 0.85];
const UNIT_MIN = [1.8, 2.6, 2.8];
const UNIT_MAX = [6, 8, 8.5];
const UNIT_ICON = ['●', '■', '▲'];

export class Renderer {
  ctx: CanvasRenderingContext2D;
  cam: Camera = { x: 0, y: 0, zoom: 1 };
  private hi: HiMap;
  /** 영토 색 레이어 (고해상도, 반투명) */
  private ov: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private img: ImageData;
  private hiOwner: Int8Array;
  private blocks: Uint8Array;
  private blockList: number[] = [];
  private bw: number;
  private full = true;
  private dpr = 1;
  w = 0;
  h = 0;

  constructor(private world: World, public canvas: HTMLCanvasElement, hi: HiMap) {
    this.ctx = canvas.getContext('2d')!;
    this.hi = hi;
    this.ov = document.createElement('canvas');
    this.octx = this.ov.getContext('2d')!;
    this.img = this.octx.createImageData(1, 1);
    this.hiOwner = new Int8Array(1);
    this.bw = 1;
    this.blocks = new Uint8Array(1);
    this.setWorld(world, hi);
  }

  /** 새 판 시작. 지도가 바뀌면 고해상도 레이어도 새로 만든다 */
  setWorld(world: World, hi: HiMap = this.hi) {
    this.world = world;
    if (hi !== this.hi || this.ov.width !== hi.W) {
      this.hi = hi;
      this.ov.width = hi.W;
      this.ov.height = hi.H;
      this.img = this.octx.createImageData(hi.W, hi.H);
      this.hiOwner = new Int8Array(hi.W * hi.H).fill(-1);
      this.bw = Math.ceil(world.W / BS);
      this.blocks = new Uint8Array(this.bw * Math.ceil(world.H / BS));
      this.blockList.length = 0;
    }
    this.repaintAll();
  }

  // ── 영토 레이어 ──
  /** 고해상도 픽셀의 주인: 주변 4개 타일 중심의 가중 투표 → 국경이 계단 대신 매끈한 곡선 */
  private computeOwners(x0: number, y0: number, x1: number, y1: number) {
    const { W, H, owner } = this.world;
    const HW = this.hi.W, mask = this.hi.mask, out = this.hiOwner;
    const cand = [-1, -1, -1, -1], wt = [0, 0, 0, 0];
    for (let py = y0; py < y1; py++) {
      const v = (py + 0.5) / K - 0.5;
      let ty = Math.floor(v), fy = v - ty;
      if (ty < 0) { ty = 0; fy = 0; } else if (ty >= H - 1) { ty = H - 2; fy = 1; }
      for (let px = x0; px < x1; px++) {
        const i = py * HW + px;
        if (mask[i] !== 1) { out[i] = -1; continue; }
        const u = (px + 0.5) / K - 0.5;
        let tx = Math.floor(u), fx = u - tx;
        if (tx < 0) { tx = 0; fx = 0; } else if (tx >= W - 1) { tx = W - 2; fx = 1; }
        const t = ty * W + tx;
        cand[0] = owner[t]; wt[0] = (1 - fx) * (1 - fy);
        cand[1] = owner[t + 1]; wt[1] = fx * (1 - fy);
        cand[2] = owner[t + W]; wt[2] = (1 - fx) * fy;
        cand[3] = owner[t + W + 1]; wt[3] = fx * fy;
        let best = -1, bw = 0;
        for (let a = 0; a < 4; a++) {
          const o = cand[a];
          if (o < 0) continue;
          let sum = wt[a];
          for (let b = 0; b < 4; b++) if (b !== a && cand[b] === o) sum += wt[b];
          if (sum > bw) { bw = sum; best = o; }
        }
        out[i] = best;
      }
    }
  }

  private paintPixels(x0: number, y0: number, x1: number, y1: number) {
    const HW = this.hi.W, HH = this.hi.H, own = this.hiOwner, d = this.img.data;
    const cols = this.world.nations.map((n) => n.color);
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(HW, x1); y1 = Math.min(HH, y1);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const i = py * HW + px;
        const o = own[i];
        const j = i * 4;
        if (o < 0) { d[j + 3] = 0; continue; }
        const [r, g, b] = cols[o];
        const l = px > 0 ? own[i - 1] : -1, rr = px < HW - 1 ? own[i + 1] : -1;
        const u = py > 0 ? own[i - HW] : -1, dn = py < HH - 1 ? own[i + HW] : -1;
        const border = (l >= 0 && l !== o) || (rr >= 0 && rr !== o) || (u >= 0 && u !== o) || (dn >= 0 && dn !== o);
        if (border) { d[j] = r * 0.5; d[j + 1] = g * 0.5; d[j + 2] = b * 0.5; d[j + 3] = 235; }
        else { d[j] = r; d[j + 1] = g; d[j + 2] = b; d[j + 3] = 104; }
      }
    }
  }

  repaintAll() {
    this.computeOwners(0, 0, this.hi.W, this.hi.H);
    this.paintPixels(0, 0, this.hi.W, this.hi.H);
    this.world.takeDirty(() => {});
    this.full = true;
  }

  private flushTerritory() {
    const { W, H } = this.world;
    const bh = Math.ceil(H / BS);
    this.world.takeDirty((t) => {
      const tx = t % W, ty = (t / W) | 0;
      for (let by = Math.max(0, ((ty - 1) / BS) | 0); by <= Math.min(bh - 1, ((ty + 1) / BS) | 0); by++) {
        for (let bx = Math.max(0, ((tx - 1) / BS) | 0); bx <= Math.min(this.bw - 1, ((tx + 1) / BS) | 0); bx++) {
          const b = by * this.bw + bx;
          if (!this.blocks[b]) { this.blocks[b] = 1; this.blockList.push(b); }
        }
      }
    });
    if (!this.blockList.length && !this.full) return;
    const S = BS * K;
    for (const b of this.blockList) {
      const x0 = (b % this.bw) * S, y0 = ((b / this.bw) | 0) * S;
      this.computeOwners(x0, y0, Math.min(this.hi.W, x0 + S), Math.min(this.hi.H, y0 + S));
    }
    for (const b of this.blockList) {
      const x0 = (b % this.bw) * S, y0 = ((b / this.bw) | 0) * S;
      this.paintPixels(x0 - 1, y0 - 1, x0 + S + 1, y0 + S + 1);
    }
    if (this.full || this.blockList.length > 250) {
      this.octx.putImageData(this.img, 0, 0);
    } else {
      for (const b of this.blockList) {
        const x0 = (b % this.bw) * S, y0 = ((b / this.bw) | 0) * S;
        this.octx.putImageData(this.img, 0, 0, Math.max(0, x0 - 1), Math.max(0, y0 - 1), S + 2, S + 2);
      }
    }
    for (const b of this.blockList) this.blocks[b] = 0;
    this.blockList.length = 0;
    this.full = false;
  }

  // ── 카메라 ──
  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  fit() {
    const { W, H } = this.world;
    this.cam.zoom = Math.min(this.w / W, this.h / H) * 0.96;
    this.cam.x = W / 2 - this.w / 2 / this.cam.zoom;
    this.cam.y = H / 2 - this.h / 2 / this.cam.zoom;
  }

  focus(x: number, y: number, zoom?: number) {
    if (zoom) this.cam.zoom = zoom;
    this.cam.x = x - this.w / 2 / this.cam.zoom;
    this.cam.y = y - this.h / 2 / this.cam.zoom;
  }

  zoomAt(sx: number, sy: number, factor: number) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.cam.zoom = Math.max(0.6, Math.min(40, this.cam.zoom * factor));
    this.cam.x = wx - sx / this.cam.zoom;
    this.cam.y = wy - sy / this.cam.zoom;
  }

  toWorld(sx: number, sy: number): [number, number] {
    return [this.cam.x + sx / this.cam.zoom, this.cam.y + sy / this.cam.zoom];
  }
  toScreen(wx: number, wy: number): [number, number] {
    return [(wx - this.cam.x) * this.cam.zoom, (wy - this.cam.y) * this.cam.zoom];
  }

  // ── 그리기 ──
  draw(st: DrawState) {
    const { ctx, world, cam } = this;
    this.flushTerritory();

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#0e2038';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const ox = -cam.x * cam.zoom, oy = -cam.y * cam.zoom, mw = world.W * cam.zoom, mh = world.H * cam.zoom;
    ctx.drawImage(this.hi.base, ox, oy, mw, mh);
    ctx.drawImage(this.ov, ox, oy, mw, mh);

    const z = cam.zoom;
    const [vx0, vy0] = this.toWorld(-20, -20);
    const [vx1, vy1] = this.toWorld(this.w + 20, this.h + 20);
    const inView = (x: number, y: number) => x >= vx0 && x <= vx1 && y >= vy0 && y <= vy1;

    // 플레이어 전선
    for (const f of world.fronts) {
      if (f.nation !== world.playerId || !f.points.length) continue;
      ctx.strokeStyle = f.offensive ? 'rgba(255,90,70,.9)' : 'rgba(120,220,255,.9)';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      f.points.forEach(([x, y], i) => {
        const [sx, sy] = this.toScreen(x, y);
        if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [x, y] of f.points) {
        const [sx, sy] = this.toScreen(x, y);
        ctx.beginPath(); ctx.arc(sx, sy, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 내 공세 목표 (과녁)
    for (const f of world.fronts) {
      if (f.nation !== world.playerId || !f.offensive || !f.objective) continue;
      const [sx, sy] = this.toScreen(f.objective[0], f.objective[1]);
      const pulse = 12 + Math.sin(world.time * 5) * 2;
      ctx.strokeStyle = 'rgba(255,80,60,.95)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx - pulse - 5, sy); ctx.lineTo(sx - pulse + 4, sy);
      ctx.moveTo(sx + pulse - 4, sy); ctx.lineTo(sx + pulse + 5, sy);
      ctx.moveTo(sx, sy - pulse - 5); ctx.lineTo(sx, sy - pulse + 4);
      ctx.moveTo(sx, sy + pulse - 4); ctx.lineTo(sx, sy + pulse + 5);
      ctx.stroke();
    }

    // 선택된 부대 이동 경로
    ctx.lineWidth = 1.5;
    for (const d of st.selected) {
      if (!d.path) continue;
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      let [sx, sy] = this.toScreen(d.x, d.y);
      ctx.moveTo(sx, sy);
      for (let i = d.pathI; i < d.path.length; i++) { [sx, sy] = this.toScreen(d.path[i][0], d.path[i][1]); ctx.lineTo(sx, sy); }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 사격 효과
    const now = world.time;
    for (const s of world.shots) {
      const age = now - s.t;
      if (s.type === UnitType.Artillery) {
        if (age > 0.45 || !inView(s.x2, s.y2)) continue;
        const [x2, y2] = this.toScreen(s.x2, s.y2);
        const r = Math.max(2, STATS[UnitType.Artillery].splash * z * (0.4 + age * 1.6));
        ctx.fillStyle = `rgba(255,170,60,${0.55 * (1 - age / 0.45)})`;
        ctx.beginPath(); ctx.arc(x2, y2, r, 0, Math.PI * 2); ctx.fill();
        if (age < 0.12) {
          const [x1, y1] = this.toScreen(s.x1, s.y1);
          ctx.strokeStyle = 'rgba(255,220,160,.35)';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo((x1 + x2) / 2, (y1 + y2) / 2 - Math.hypot(x2 - x1, y2 - y1) * 0.35, x2, y2);
          ctx.stroke();
        }
      } else {
        if (age > 0.12 || !inView(s.x1, s.y1)) continue;
        const [x1, y1] = this.toScreen(s.x1, s.y1);
        const [x2, y2] = this.toScreen(s.x2, s.y2);
        ctx.strokeStyle = s.type === UnitType.Armor ? `rgba(255,150,60,${1 - age / 0.12})` : `rgba(255,240,150,${0.9 - age / 0.14})`;
        ctx.lineWidth = s.type === UnitType.Armor ? 1.8 : 1;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
    }

    // 병사: ● 보병 · ■ 기갑 · ▲ 포병 (나라 색 + 어두운 테두리)
    const hpBars: Array<[number, number, number, number]> = [];
    const outline = z > 1.4;
    for (const s of world.soldiers) {
      if (!s.alive || !inView(s.x, s.y)) continue;
      const [sx, sy] = this.toScreen(s.x, s.y);
      const n = world.nations[s.nation];
      const sel = st.selected.has(s.div);
      const r = Math.min(UNIT_MAX[s.type], Math.max(UNIT_MIN[s.type], UNIT_R[s.type] * z));
      if (world.map.kind[(s.y | 0) * world.W + (s.x | 0)] === 0) {
        // 상륙정
        ctx.fillStyle = '#6b5a44';
        ctx.beginPath();
        ctx.moveTo(sx - r * 1.5, sy - r * 0.3); ctx.lineTo(sx + r * 1.5, sy - r * 0.3);
        ctx.lineTo(sx + r * 1.1, sy + r * 0.9); ctx.lineTo(sx - r * 1.1, sy + r * 0.9);
        ctx.closePath(); ctx.fill();
      }
      ctx.beginPath();
      if (s.type === UnitType.Infantry) ctx.arc(sx, sy, r, 0, Math.PI * 2);
      else if (s.type === UnitType.Armor) ctx.rect(sx - r, sy - r * 0.72, r * 2, r * 1.44);
      else { ctx.moveTo(sx, sy - r * 1.05); ctx.lineTo(sx + r, sy + r * 0.75); ctx.lineTo(sx - r, sy + r * 0.75); ctx.closePath(); }
      ctx.fillStyle = n.css;
      ctx.fill();
      if (sel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, r * 0.32); ctx.stroke(); }
      else if (outline) { ctx.strokeStyle = 'rgba(10,12,20,.85)'; ctx.lineWidth = Math.max(1, r * 0.22); ctx.stroke(); }
      // 하이라이트 (살짝 입체감)
      if (r >= 3.5) {
        ctx.fillStyle = 'rgba(255,255,255,.28)';
        ctx.beginPath(); ctx.arc(sx - r * 0.25, sy - r * 0.3, r * 0.32, 0, Math.PI * 2); ctx.fill();
      }
      const hpR = s.hp / STATS[s.type].hp;
      if (z >= 4 && hpR < 0.99) hpBars.push([sx, sy - r - 4, Math.max(8, r * 2), hpR]);
    }
    for (const [x, y, w, hpR] of hpBars) {
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(x - w / 2 - 0.5, y - 0.5, w + 1, 3);
      ctx.fillStyle = hpR > 0.5 ? '#4ade80' : hpR > 0.25 ? '#facc15' : '#f87171';
      ctx.fillRect(x - w / 2, y, w * hpR, 2);
    }

    // 플레이어 부대 배지
    if (z >= 2.2) {
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const myCol = world.player.css;
      for (const d of world.divisions) {
        if (d.nation !== world.playerId || !inView(d.cx, d.cy)) continue;
        const [sx, sy] = this.toScreen(d.cx, d.cy);
        const by = sy - Math.max(16, z * 4.5);
        const ratio = d.soldiers.length / STATS[d.type].divisionSize;
        const sel = st.selected.has(d);
        const bw = 40, bh = 15;
        ctx.fillStyle = sel ? 'rgba(255,255,255,.95)' : 'rgba(10,14,28,.82)';
        this.pill(sx - bw / 2, by - bh / 2, bw, bh, 4);
        ctx.fill();
        ctx.fillStyle = myCol;
        ctx.fillRect(sx - bw / 2 + 2, by - bh / 2 + 2, 3, bh - 4);
        ctx.fillStyle = sel ? '#111' : '#fff';
        ctx.fillText(`${UNIT_ICON[d.type]} ${d.soldiers.length}`, sx + 2, by);
        ctx.fillStyle = 'rgba(0,0,0,.5)';
        ctx.fillRect(sx - bw / 2 + 2, by + bh / 2 + 1, bw - 4, 2.5);
        ctx.fillStyle = d.engaged ? '#f87171' : '#4ade80';
        ctx.fillRect(sx - bw / 2 + 2, by + bh / 2 + 1, (bw - 4) * Math.min(1, ratio), 2.5);
      }
    }

    // 도시
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const c of world.cities) {
      if (!inView(c.x, c.y)) continue;
      const [sx, sy] = this.toScreen(c.x, c.y);
      const owner = c.owner >= 0 ? world.nations[c.owner] : null;
      const isCap = owner && owner.capital === c.id;
      ctx.fillStyle = owner?.css ?? '#999';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      if (isCap) {
        this.star(sx, sy, Math.min(13, Math.max(6, z * 2.2)));
      } else {
        ctx.beginPath(); ctx.arc(sx, sy, Math.min(7, Math.max(3, z * 1.1)), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (z >= 1.4 || isCap) {
        ctx.font = `${isCap ? 800 : 600} ${isCap ? 12 : 11}px system-ui, sans-serif`;
        this.label(c.name, sx, sy + Math.min(20, Math.max(10, z * 3.2)), '#fff');
      }
      // 포위 게이지
      if (c.siegeBy >= 0 || c.garrison < c.maxGarrison - 1) {
        const bw = 30, by = sy - Math.max(12, z * 3.5);
        const r = Math.max(0, c.garrison / c.maxGarrison);
        ctx.fillStyle = 'rgba(0,0,0,.7)';
        ctx.fillRect(sx - bw / 2 - 1, by - 1, bw + 2, 6);
        ctx.fillStyle = c.siegeBy >= 0 ? (Math.floor(now * 4) % 2 ? '#ff5a46' : '#ffb347') : '#9ad0ff';
        ctx.fillRect(sx - bw / 2, by, bw * r, 4);
        if (c.siegeBy >= 0) {
          ctx.fillStyle = world.nations[c.siegeBy].css;
          ctx.fillRect(sx + bw / 2 + 3, by - 1, 6, 6);
        }
      }
    }

    // 세력 이름
    for (const n of world.nations) {
      if (!n.alive || n.tiles < 300) continue;
      const [sx, sy] = this.toScreen(n.cx, n.cy);
      const size = Math.max(10, Math.min(34, Math.sqrt(n.tiles) * 0.075 * z));
      ctx.font = `900 ${size}px system-ui, sans-serif`;
      const ally = world.allied[world.playerId][n.id];
      const mine = n.id === world.playerId;
      this.label(`${ally ? '🤝 ' : ''}${n.name}`, sx, sy, mine ? '#ffe16b' : ally ? '#9effc4' : '#fff', 0.92);
      if (size > 11) {
        ctx.font = `700 ${Math.max(9, size * 0.5)}px system-ui, sans-serif`;
        const sub = mine ? `👑 지휘관 ${n.commanderName} (나)` : n.isPlayer ? `👤 지휘관 ${n.commanderName} (플레이어)` : `지휘관 ${n.commanderName}`;
        this.label(sub, sx, sy + size * 0.85, 'rgba(255,255,255,.85)', 0.85);
      }
    }

    // 집결지
    const me = world.player;
    if (me.rally && me.deployMode === 'rally') {
      const [sx, sy] = this.toScreen(me.rally.x, me.rally.y);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - 18); ctx.stroke();
      ctx.fillStyle = world.player.css;
      ctx.beginPath(); ctx.moveTo(sx, sy - 18); ctx.lineTo(sx + 12, sy - 14); ctx.lineTo(sx, sy - 10); ctx.closePath(); ctx.fill();
    }

    // 이동 명령 마커
    if (st.moveMarker && now - st.moveMarker.t < 0.6) {
      const [sx, sy] = this.toScreen(st.moveMarker.x, st.moveMarker.y);
      const a = 1 - (now - st.moveMarker.t) / 0.6;
      ctx.strokeStyle = `rgba(120,255,160,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, 6 + (1 - a) * 10, 0, Math.PI * 2); ctx.stroke();
    }

    // 선택 박스
    if (st.box) {
      const { x0, y0, x1, y1 } = st.box;
      ctx.fillStyle = 'rgba(120,180,255,.12)';
      ctx.strokeStyle = 'rgba(160,200,255,.9)';
      ctx.lineWidth = 1;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
  }

  private label(text: string, x: number, y: number, color: string, alpha = 1) {
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,.7)';
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }

  private pill(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private star(x: number, y: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
