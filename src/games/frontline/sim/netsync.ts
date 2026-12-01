// 멀티플레이 동기화: 서버는 World → Snap으로 압축하고, 클라이언트는 Snap을 "거울" World에 덮어쓴다.
// 클라이언트 거울 World는 step()을 돌리지 않고 화면 표시 전용이다.
import type { Snap } from '../../../net/protocol';
import { STATS, UnitType } from './constants';
import type { Division, Front, Soldier, World } from './world';

// ───────────── base64 · RLE ─────────────
export function toB64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(b: string): Uint8Array {
  const s = atob(b);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
function ownerToRle(owner: Int8Array): string {
  const out: number[] = [];
  for (let i = 0; i < owner.length;) {
    const v = owner[i];
    let n = 1;
    while (i + n < owner.length && owner[i + n] === v && n < 255) n++;
    out.push(v + 1, n);
    i += n;
  }
  return toB64(Uint8Array.from(out));
}
function rleToOwner(b64: string, owner: Int8Array) {
  const u = fromB64(b64);
  let o = 0;
  for (let i = 0; i < u.length; i += 2) { owner.fill(u[i] - 1, o, o + u[i + 1]); o += u[i + 1]; }
}

const DEPLOY = ['front', 'rally', 'hold'] as const;
const POS = 64; // 좌표 고정소수점 배율
const DIV_FIELDS = 12;

// ───────────── 서버: 인코딩 ─────────────
export interface SnapClient { me: number; needFull: boolean; }

/** 모든 클라이언트에 공통인 부분. prevT 이후의 사격·이벤트·타일 변경을 담는다. */
export function buildCommon(w: World, prevT: number, prevSeq: number) {
  const nations = w.nations.map((n) => [
    Math.round(n.money), Math.round(n.manpower), +n.moneyRate.toFixed(2), +n.manpowerRate.toFixed(2),
    n.tiles, n.cities, n.alive ? 1 : 0, +n.buildProgress.toFixed(2), Math.round(n.cx), Math.round(n.cy),
    Math.round(n.strength), n.typeCounts[0], n.typeCounts[1], n.typeCounts[2], n.kills, n.losses,
    +n.fallenAt.toFixed(1), n.isPlayer ? 1 : 0, DEPLOY.indexOf(n.deployMode), n.autoProduce ? 1 : 0,
  ]);
  const cities: number[] = [];
  for (const c of w.cities) cities.push(c.owner, Math.round(c.garrison), c.siegeBy);

  const divIndex = new Map<Division, number>();
  const divs: number[] = [];
  const paths: number[][] = [];
  w.divisions.forEach((d, i) => {
    divIndex.set(d, i);
    divs.push(d.id, d.nation, d.type, Math.round(d.x * 10), Math.round(d.y * 10), Math.round(d.cx * 10), Math.round(d.cy * 10),
      Math.round(d.fx * 100), Math.round(d.fy * 100), d.engaged ? 1 : 0, d.front ? d.front.id : 0, Math.round(d.idle * 10));
    if (d.path && w.nations[d.nation].isPlayer) {
      const p = [d.id];
      for (let k = d.pathI; k < d.path.length; k++) p.push(Math.round(d.path[k][0]), Math.round(d.path[k][1]));
      paths.push(p);
    }
  });

  const alive = w.soldiers.filter((s) => s.alive);
  const sb = new DataView(new ArrayBuffer(alive.length * 10));
  alive.forEach((s, i) => {
    const o = i * 10;
    sb.setUint16(o, s.id, true);
    sb.setUint16(o + 2, divIndex.get(s.div) ?? 0, true);
    sb.setUint16(o + 4, Math.max(0, Math.min(65535, Math.round(s.x * POS))), true);
    sb.setUint16(o + 6, Math.max(0, Math.min(65535, Math.round(s.y * POS))), true);
    sb.setUint8(o + 8, Math.max(0, Math.min(255, Math.round((s.hp / STATS[s.type].hp) * 255))));
    sb.setUint8(o + 9, s.type);
  });

  const shots = w.shots.filter((s) => s.t > prevT);
  const hb = new DataView(new ArrayBuffer(shots.length * 9));
  shots.forEach((s, i) => {
    const o = i * 9;
    const c = (v: number) => Math.max(0, Math.min(65535, Math.round(v * POS)));
    hb.setUint16(o, c(s.x1), true); hb.setUint16(o + 2, c(s.y1), true);
    hb.setUint16(o + 4, c(s.x2), true); hb.setUint16(o + 6, c(s.y2), true);
    hb.setUint8(o + 8, s.type);
  });

  const log = w.tileLog;
  const tb = new Uint32Array(log.length / 2);
  for (let i = 0; i < tb.length; i++) tb[i] = (log[i * 2] << 4) | (log[i * 2 + 1] + 1);
  w.tileLog = [];

  const n = w.nations.length;
  let allied = '';
  const allyCooldown: number[] = [];
  const borders: number[] = [];
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    allied += w.allied[a][b] ? '1' : '0';
    allyCooldown.push(+w.allyCooldown[a][b].toFixed(1));
    borders.push(w.borderLen[a][b]);
  }

  const fronts: Snap['fronts'] = w.fronts.map((f) => [
    f.id, f.nation, f.enemy, f.offensive ? 1 : 0, f.divisions.map((d) => d.id), f.points.flatMap(([x, y]) => [Math.round(x), Math.round(y)]),
    f.objective ? [Math.round(f.objective[0]), Math.round(f.objective[1])] : [],
  ]);

  return {
    t: +w.time.toFixed(3), over: w.over, winner: w.winner,
    nations, queues: w.nations.map((x) => [...x.queue]),
    rally: w.nations.map((x) => (x.rally ? [Math.round(x.rally.x), Math.round(x.rally.y)] as [number, number] : null)),
    cities, divs, paths,
    soldiers: toB64(new Uint8Array(sb.buffer)),
    shots: toB64(new Uint8Array(hb.buffer)),
    tiles: toB64(new Uint8Array(tb.buffer)),
    fronts, allied, allyCooldown, borders,
    eventsAll: w.events.filter((e) => (e.seq ?? 0) > prevSeq),
    seq: w.eventSeq,
  };
}

/** 공통 부분 + 그 클라이언트 전용 부분 */
export function snapFor(w: World, common: ReturnType<typeof buildCommon>, c: SnapClient): Snap {
  const { eventsAll, seq: _seq, ...rest } = common;
  const me = c.me;
  const snap: Snap = {
    ...rest,
    again: w.nations.map((o) => +(w.proposeAgain[me][o.id] ?? 0).toFixed(1)),
    grudge: w.nations.map((o) => +(w.grudge[o.id][me] ?? 0).toFixed(2)),
    proposals: w.proposals.filter((p) => p.to === me).map((p) => [p.from, +p.expires.toFixed(1)]),
    events: eventsAll.filter((e) => e.to === undefined || e.to === me),
  };
  if (c.needFull) { snap.ownerRle = ownerToRle(w.owner); c.needFull = false; }
  return snap;
}

// ───────────── 클라이언트: 적용 + 보간 ─────────────
interface Interp { x0: number; y0: number; x1: number; y1: number; }

export class Mirror {
  private divs = new Map<number, Division>();
  private sols = new Map<number, Soldier>();
  private sInterp = new WeakMap<object, Interp>();
  private t0 = 0;
  private t1 = 0;
  private recvAt = 0;
  private gap = 100;
  received = false;

  apply(w: World, s: Snap, now: number) {
    // 이전 스냅샷 위치를 보간 시작점으로 확정
    this.interpolate(w, now, true);
    this.gap = this.received ? Math.max(50, Math.min(250, now - this.recvAt)) : 100;
    this.t0 = this.received ? this.t1 : s.t;
    this.t1 = s.t;
    this.recvAt = now;
    this.received = true;
    w.over = s.over;
    w.winner = s.winner;

    s.nations.forEach((v, i) => {
      const n = w.nations[i];
      [n.money, n.manpower, n.moneyRate, n.manpowerRate, n.tiles, n.cities] = v;
      n.alive = v[6] === 1;
      n.buildProgress = v[7]; n.cx = v[8]; n.cy = v[9]; n.strength = v[10];
      n.typeCounts = [v[11], v[12], v[13]];
      n.kills = v[14]; n.losses = v[15]; n.fallenAt = v[16];
      n.isPlayer = v[17] === 1 || i === w.playerId;
      n.deployMode = DEPLOY[v[18]] ?? 'front';
      n.autoProduce = v[19] === 1;
      n.queue = (s.queues[i] ?? []) as UnitType[];
      const r = s.rally[i];
      n.rally = r ? { x: r[0], y: r[1] } : null;
    });
    w.cities.forEach((c, i) => {
      c.owner = s.cities[i * 3]; c.garrison = s.cities[i * 3 + 1]; c.siegeBy = s.cities[i * 3 + 2];
    });

    // 영토
    if (s.ownerRle) {
      const before = w.owner.slice();
      rleToOwner(s.ownerRle, w.owner);
      for (let i = 0; i < w.owner.length; i++) if (before[i] !== w.owner[i]) w.markDirty(i);
    }
    const tb = new Uint32Array(fromB64(s.tiles).buffer);
    for (const v of tb) { const t = v >>> 4, o = (v & 15) - 1; w.owner[t] = o; w.markDirty(t); }

    // 부대
    const list: Division[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < s.divs.length; i += DIV_FIELDS) {
      const id = s.divs[i];
      let d = this.divs.get(id);
      const cx = s.divs[i + 5] / 10, cy = s.divs[i + 6] / 10;
      if (!d) {
        d = {
          id, nation: s.divs[i + 1], type: s.divs[i + 2], soldiers: [], x: 0, y: 0, cx, cy, path: null, pathI: 0,
          goalX: 0, goalY: 0, fx: 0, fy: -1, front: null, engaged: false, idle: 0, reinforceT: 0, alive: true, manual: false,
        };
        this.divs.set(id, d);
        this.sInterp.set(d, { x0: cx, y0: cy, x1: cx, y1: cy });
      }
      const ip = this.sInterp.get(d)!;
      ip.x0 = d.cx; ip.y0 = d.cy; ip.x1 = cx; ip.y1 = cy;
      d.nation = s.divs[i + 1];
      d.x = s.divs[i + 3] / 10; d.y = s.divs[i + 4] / 10;
      d.fx = s.divs[i + 7] / 100; d.fy = s.divs[i + 8] / 100;
      d.engaged = s.divs[i + 9] === 1;
      d.idle = s.divs[i + 11] / 10;
      d.front = null; d.path = null; d.pathI = 0;
      d.soldiers = [];
      d.alive = true;
      seen.add(id);
      list.push(d);
    }
    for (const [id, d] of this.divs) if (!seen.has(id)) { d.alive = false; this.divs.delete(id); }
    w.divisions = list;
    for (const p of s.paths) {
      const d = this.divs.get(p[0]);
      if (!d) continue;
      d.path = [];
      for (let k = 1; k + 1 < p.length; k += 2) d.path.push([p[k], p[k + 1]]);
    }

    // 전선
    w.fronts = s.fronts.map(([id, nation, enemy, off, divIds, pts, obj]) => {
      const f: Front = { id, nation, enemy, offensive: off === 1, divisions: [], points: [], objective: obj && obj.length ? [obj[0], obj[1]] : null };
      for (const di of divIds) { const d = this.divs.get(di); if (d) { d.front = f; f.divisions.push(d); } }
      for (let k = 0; k + 1 < pts.length; k += 2) f.points.push([pts[k], pts[k + 1]]);
      return f;
    });

    // 병사
    const sb = new DataView(fromB64(s.soldiers).buffer);
    const sols: Soldier[] = [];
    const seenS = new Set<number>();
    for (let o = 0; o + 10 <= sb.byteLength; o += 10) {
      const id = sb.getUint16(o, true);
      const d = list[sb.getUint16(o + 2, true)];
      if (!d) continue;
      const x = sb.getUint16(o + 4, true) / POS, y = sb.getUint16(o + 6, true) / POS;
      const type = sb.getUint8(o + 9) as UnitType;
      let so = this.sols.get(id);
      if (!so || seenS.has(id)) {
        so = {
          id, nation: d.nation, div: d, type, x, y, hp: 0, cd: 0, target: null, targetDist: 0,
          retarget: 0, slot: 0, alive: true, stuck: 0,
        };
        this.sols.set(id, so);
        this.sInterp.set(so, { x0: x, y0: y, x1: x, y1: y });
      }
      const ip = this.sInterp.get(so)!;
      ip.x0 = so.x; ip.y0 = so.y; ip.x1 = x; ip.y1 = y;
      // 순간이동(재배치 등)은 보간하지 않는다
      if (Math.abs(x - so.x) + Math.abs(y - so.y) > 12) { ip.x0 = x; ip.y0 = y; }
      so.div = d; so.nation = d.nation; so.type = type; so.alive = true;
      so.hp = (sb.getUint8(o + 8) / 255) * STATS[type].hp;
      seenS.add(id);
      d.soldiers.push(so);
      sols.push(so);
    }
    for (const [id, so] of this.sols) if (!seenS.has(id)) { so.alive = false; this.sols.delete(id); }
    w.soldiers = sols;

    // 사격 효과 (다음 보간 구간에 고르게 퍼뜨린다)
    const hb = new DataView(fromB64(s.shots).buffer);
    const nShots = hb.byteLength / 9;
    for (let k = 0; k < nShots; k++) {
      const o = k * 9;
      w.shots.push({
        x1: hb.getUint16(o, true) / POS, y1: hb.getUint16(o + 2, true) / POS,
        x2: hb.getUint16(o + 4, true) / POS, y2: hb.getUint16(o + 6, true) / POS,
        type: hb.getUint8(o + 8) as UnitType, t: this.t0 + ((this.t1 - this.t0) * (k + 0.5)) / nShots,
      });
    }
    const cutoff = this.t0 - 0.6;
    w.shots = w.shots.filter((x) => x.t >= cutoff).slice(-2000);

    // 외교
    const n = w.nations.length;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      w.allied[a][b] = s.allied[a * n + b] === '1';
      w.allyCooldown[a][b] = s.allyCooldown[a * n + b];
      w.borderLen[a][b] = s.borders[a * n + b];
    }
    const me = w.playerId;
    s.again.forEach((v, i) => (w.proposeAgain[me][i] = v));
    s.grudge.forEach((v, i) => (w.grudge[i][me] = v));
    w.proposals = s.proposals.map(([from, expires]) => ({ from, to: me, expires }));
    for (const e of s.events) w.events.push(e);
    if (w.events.length > 400) w.events.splice(0, w.events.length - 300);
  }

  /** 스냅샷 사이를 부드럽게 보간 (매 프레임) */
  interpolate(w: World, now: number, settle = false) {
    if (!this.received) return;
    const a = settle ? Math.min(1, (now - this.recvAt) / this.gap) : Math.min(1, (now - this.recvAt) / this.gap);
    w.time = this.t0 + (this.t1 - this.t0) * a;
    for (const so of w.soldiers) {
      const ip = this.sInterp.get(so);
      if (ip) { so.x = ip.x0 + (ip.x1 - ip.x0) * a; so.y = ip.y0 + (ip.y1 - ip.y0) * a; }
    }
    for (const d of w.divisions) {
      const ip = this.sInterp.get(d);
      if (ip) { d.cx = ip.x0 + (ip.x1 - ip.x0) * a; d.cy = ip.y0 + (ip.y1 - ip.y0) * a; }
    }
  }
}
