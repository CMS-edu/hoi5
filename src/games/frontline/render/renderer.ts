// Canvas2D 렌더러: 영토(픽셀 단위) + 병사 + 사격 효과 + 라벨.
import { HILL_ELEV, Kind, MOUNTAIN_ELEV } from '../map/mapgen';
import { STATS, UnitType } from '../sim/constants';
import type { Division, World } from '../sim/world';

export interface Camera { x: number; y: number; zoom: number; }

export interface DrawState {
  selected: Set<Division>;
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  frontMode: boolean;
  hoverNation: number;
  moveMarker: { x: number; y: number; t: number } | null;
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  cam: Camera = { x: 0, y: 0, zoom: 1 };
  private terr: HTMLCanvasElement;
  private tctx: CanvasRenderingContext2D;
  private img: ImageData;
  private base: Uint8ClampedArray;
  private dpr = 1;
  private terrDirty = true;
  w = 0;
  h = 0;

  constructor(private world: World, public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    const { W, H } = world;
    this.terr = document.createElement('canvas');
    this.terr.width = W;
    this.terr.height = H;
    this.tctx = this.terr.getContext('2d')!;
    this.img = this.tctx.createImageData(W, H);
    this.base = new Uint8ClampedArray(W * H * 3);
    this.computeBase();
    this.repaintAll();
  }

  setWorld(world: World) {
    this.world = world;
    this.computeBase();
    this.repaintAll();
  }

  // ── 지형 기본색 (고도 음영) ──
  private computeBase() {
    const { W, H, map } = this.world;
    const { kind, elev } = map;
    const lerp = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const k = kind[i];
        let c: number[];
        if (k === Kind.Sea) {
          c = [15, 32, 54];
        } else if (k === Kind.River) {
          c = [62, 118, 168];
        } else {
          const e = elev[i];
          if (e < HILL_ELEV) c = lerp([96, 128, 76], [122, 130, 82], e / HILL_ELEV);
          else if (e < MOUNTAIN_ELEV) c = lerp([122, 130, 82], [128, 114, 88], (e - HILL_ELEV) / (MOUNTAIN_ELEV - HILL_ELEV));
          else c = lerp([128, 114, 88], [170, 160, 150], Math.min(1, (e - MOUNTAIN_ELEV) / 90));
          if (k === Kind.Foreign) { const g = (c[0] + c[1] + c[2]) / 3; c = [g * 0.45 + 18, g * 0.45 + 20, g * 0.45 + 26]; }
          // 북서쪽 광원 음영
          const a = elev[Math.max(0, i - W - 1)], b = elev[Math.min(W * H - 1, i + W + 1)];
          const s = Math.max(0.72, Math.min(1.3, 1 + (a - b) * 0.012));
          c = c.map((v) => v * s);
        }
        this.base[i * 3] = c[0]; this.base[i * 3 + 1] = c[1]; this.base[i * 3 + 2] = c[2];
      }
    }
  }

  private paintTile(i: number) {
    const { W, owner, nations } = this.world;
    const d = this.img.data;
    const o = owner[i];
    let r = this.base[i * 3], g = this.base[i * 3 + 1], b = this.base[i * 3 + 2];
    if (o >= 0) {
      const [nr, ng, nb] = nations[o].color;
      const x = i % W;
      const isBorder =
        (x > 0 && owner[i - 1] >= 0 && owner[i - 1] !== o) ||
        (x < W - 1 && owner[i + 1] >= 0 && owner[i + 1] !== o) ||
        (owner[i - W] >= 0 && owner[i - W] !== o) ||
        (owner[i + W] >= 0 && owner[i + W] !== o);
      if (isBorder) { r = nr * 0.55; g = ng * 0.55; b = nb * 0.55; }
      else { const k = 0.5; r = r * (1 - k) + nr * k; g = g * (1 - k) + ng * k; b = b * (1 - k) + nb * k; }
    }
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
  }

  repaintAll() {
    const n = this.world.W * this.world.H;
    for (let i = 0; i < n; i++) this.paintTile(i);
    this.world.takeDirty(() => {});
    this.terrDirty = true;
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
    let changed = false;
    world.takeDirty((t) => { this.paintTile(t); changed = true; });
    if (changed || this.terrDirty) {
      this.tctx.putImageData(this.img, 0, 0);
      this.terrDirty = false;
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#0c1a2c';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terr, -cam.x * cam.zoom, -cam.y * cam.zoom, world.W * cam.zoom, world.H * cam.zoom);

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

    // 병사
    const unit = Math.max(1, z);
    for (const s of world.soldiers) {
      if (!s.alive || !inView(s.x, s.y)) continue;
      const [sx, sy] = this.toScreen(s.x, s.y);
      const n = world.nations[s.nation];
      const sel = st.selected.has(s.div);
      if (world.map.kind[(s.y | 0) * world.W + (s.x | 0)] === 0) {
        // 상륙정
        const r = Math.max(3.5, unit * 1.3);
        ctx.fillStyle = '#5b4632';
        ctx.beginPath();
        ctx.moveTo(sx - r, sy); ctx.lineTo(sx + r, sy); ctx.lineTo(sx + r * 0.6, sy + r * 0.6); ctx.lineTo(sx - r * 0.6, sy + r * 0.6);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = n.css;
      ctx.strokeStyle = sel ? '#fff' : 'rgba(0,0,0,.75)';
      ctx.lineWidth = sel ? 1.5 : 1;
      ctx.beginPath();
      if (s.type === UnitType.Infantry) {
        const r = Math.max(1.8, unit * 0.55);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      } else if (s.type === UnitType.Armor) {
        const r = Math.max(2.6, unit * 0.85);
        ctx.rect(sx - r, sy - r * 0.75, r * 2, r * 1.5);
      } else {
        const r = Math.max(2.6, unit * 0.8);
        ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy + r * 0.8); ctx.lineTo(sx - r, sy + r * 0.8); ctx.closePath();
      }
      ctx.fill();
      if (z > 1.6 || sel) ctx.stroke();
      // 체력 낮으면 표시
      const hpR = s.hp / STATS[s.type].hp;
      if (z >= 4 && hpR < 0.99) {
        ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(sx - 4, sy - unit * 1.4 - 3, 8, 2);
        ctx.fillStyle = hpR > 0.5 ? '#4ade80' : hpR > 0.25 ? '#facc15' : '#f87171';
        ctx.fillRect(sx - 4, sy - unit * 1.4 - 3, 8 * hpR, 2);
      }
    }

    // 플레이어 부대 배지
    if (z >= 2.2) {
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const d of world.divisions) {
        if (d.nation !== world.playerId || !inView(d.cx, d.cy)) continue;
        const [sx, sy] = this.toScreen(d.cx, d.cy);
        const by = sy - Math.max(14, z * 5);
        const ratio = d.soldiers.length / STATS[d.type].divisionSize;
        const sel = st.selected.has(d);
        ctx.fillStyle = sel ? 'rgba(255,255,255,.92)' : 'rgba(8,12,24,.78)';
        ctx.fillRect(sx - 17, by - 7, 34, 14);
        ctx.fillStyle = sel ? '#111' : '#fff';
        ctx.fillText(STATS[d.type].short, sx, by - 0.5);
        ctx.fillStyle = d.engaged ? '#f87171' : '#4ade80';
        ctx.fillRect(sx - 17, by + 7, 34 * ratio, 2.5);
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
        this.star(sx, sy, Math.max(6, z * 2.2));
      } else {
        ctx.beginPath(); ctx.arc(sx, sy, Math.max(3, z * 1.1), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (z >= 1.4 || isCap) {
        ctx.font = `${isCap ? 800 : 600} ${isCap ? 12 : 11}px system-ui, sans-serif`;
        this.label(c.name, sx, sy + Math.max(10, z * 3.2), '#fff');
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
