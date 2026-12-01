// 한반도 전선 시뮬레이션. 렌더링과 분리된 순수 로직 (고정 틱, 시드 RNG).
import { isPlayable, Kind, type GameMap } from '../map/mapgen';
import type { Teacher } from '../../../data/teachers';
import {
  BONUS, OVEREXTEND, CAPTURE, CITY, COMBAT, DAMAGE_MULT, DIFFICULTY, ECONOMY, SEA_DAMAGE_TAKEN, SEA_SPEED, STATS, TICK, UnitType,
  type Difficulty,
} from './constants';
import { Pathfinder } from './nav';
import { MinHeap, Rng, josa } from './util';
import { ALLY_NO, ALLY_YES, BETRAY, quoteFor } from './flavor';

export const MAX_NATIONS = 8;
const CS = 8; // 공간 해시 칸 크기(타일)

export const NATION_COLORS: Array<[number, number, number]> = [
  [62, 139, 255], [229, 72, 77], [48, 164, 108], [245, 190, 40],
  [142, 78, 198], [247, 107, 21], [18, 165, 148], [214, 64, 159],
];

export interface Nation {
  id: number;
  name: string;
  /** 지휘관 (플레이어 나라는 null) */
  commander: Teacher | null;
  commanderName: string;
  isPlayer: boolean;
  color: [number, number, number];
  css: string;
  capital: number; // city id
  alive: boolean;
  money: number;
  manpower: number;
  moneyRate: number;
  manpowerRate: number;
  incomeMult: number;
  tiles: number;
  cities: number;
  queue: UnitType[];
  buildProgress: number;
  cx: number;
  cy: number;
  strength: number;
  typeCounts: [number, number, number];
  kills: number;
  losses: number;
  aiNext: number;
  diploNext: number;
  /** AI가 지금 노리는 나라 (생산 위치 결정용) */
  aiTarget: number;
  /** AI: 다음 상륙 작전 시각 */
  navalNext: number;
  /** 사람 플레이어: 신규 부대 배치 방식 */
  deployMode: 'front' | 'rally' | 'hold';
  rally: { x: number; y: number } | null;
  /** 사람 플레이어: 자동 생산 */
  autoProduce: boolean;
  /** 시작 보너스 단계 (이웃이 많거나 영토가 작을수록 큼, -1~3. -1은 너무 큰 나라의 페널티) */
  bonus: number;
  fallenAt: number;
}

/** 플레이어에게 온 동맹 제안 */
export interface Proposal { from: number; to: number; expires: number; }

export interface DiploResult { ok: boolean; text: string; quote?: string; }

export interface City {
  id: number;
  name: string;
  x: number;
  y: number;
  tile: number;
  owner: number;
  startCapital: boolean;
  garrison: number;
  maxGarrison: number;
  /** 포위 중인 세력 (-1 = 없음) */
  siegeBy: number;
  turretCd: number;
}

export interface Soldier {
  id: number;
  nation: number;
  div: Division;
  type: UnitType;
  x: number;
  y: number;
  hp: number;
  cd: number;
  target: Soldier | null;
  targetDist: number;
  retarget: number;
  slot: number;
  alive: boolean;
  stuck: number;
}

export interface Division {
  id: number;
  nation: number;
  type: UnitType;
  soldiers: Soldier[];
  /** 부대 기준점(앵커) */
  x: number;
  y: number;
  /** 병사 평균 위치 */
  cx: number;
  cy: number;
  path: Array<[number, number]> | null;
  pathI: number;
  goalX: number;
  goalY: number;
  fx: number;
  fy: number;
  front: Front | null;
  engaged: boolean;
  idle: number;
  reinforceT: number;
  alive: boolean;
  /** 플레이어가 직접 이동/정지 명령을 내린 부대 (자동 전선 배치에서 제외) */
  manual: boolean;
}

export interface Front {
  id: number;
  nation: number;
  enemy: number;
  divisions: Division[];
  offensive: boolean;
  /** 렌더링용: 부대별 담당 지점 */
  points: Array<[number, number]>;
  /** 공세 목표 도시 좌표 (공세 중일 때) */
  objective: [number, number] | null;
  /** 부대 순서 고정 (구간이 매초 바뀌며 빙빙 도는 것 방지) */
  order?: number[];
  orderKey?: string;
}

export interface Shot { x1: number; y1: number; x2: number; y2: number; type: UnitType; t: number; }
export type EventKind = 'info' | 'city' | 'capital' | 'player' | 'betray';
/** to가 있으면 그 나라(사람)에게만 보이는 알림 */
export interface GameEvent { t: number; text: string; kind: EventKind; quote?: string; to?: number; seq?: number; }

export interface SetupOptions {
  seed: number;
  playerSlot: number; // 시작 수도 인덱스(0..7)
  playerName: string;
  /** 미리 불러온 지도 (loadMap) */
  map: GameMap;
  /** 멀티플레이: 사람 플레이어 목록 (없으면 playerSlot/playerName 한 명) */
  humans?: Array<{ slot: number; name: string }>;
  difficulty: Difficulty;
  /** AI 나라 지휘관 (교과가 곧 나라 이름) — 수도 순서대로, 플레이어 칸은 건너뜀 */
  commanders: Teacher[];
}

interface BorderList { tiles: number[]; dx: number[]; dy: number[]; }

export class World {
  map: GameMap;
  W: number;
  H: number;
  owner: Int8Array;
  supplied: Uint8Array;
  cityAt: Int16Array;
  nations: Nation[] = [];
  cities: City[];
  divisions: Division[] = [];
  soldiers: Soldier[] = [];
  fronts: Front[] = [];
  shots: Shot[] = [];
  events: GameEvent[] = [];
  time = 0;
  over = false;
  winner = -1;
  rng: Rng;
  nav: Pathfinder;
  difficulty: Difficulty;
  playerId: number;

  // 렌더러용 변경 타일
  private dirtyFlag: Uint8Array;
  private dirty: number[] = [];

  // 공간 해시
  private GW: number;
  private GH: number;
  private head: Int32Array;
  private next = new Int32Array(1024);
  private cellCount: Uint16Array;

  borders = new Map<number, BorderList>();

  // ── 외교 ──
  allied: boolean[][] = [];
  allySince: number[][] = [];
  /** 이 시각 전까지 다시 동맹 불가 */
  allyCooldown: number[][] = [];
  /** [a][b] = a가 b에게 품은 원한 (배신당하면 증가, 시간이 지나면 감소) */
  grudge: number[][] = [];
  /** 같은 상대에게 다시 제안할 수 있는 시각 [a][b] */
  proposeAgain: number[][] = [];
  proposals: Proposal[] = [];

  /** 서버 동기화용: 소유가 바뀐 타일 (tile, owner) 기록 */
  tileLog: number[] = [];
  private navalNotified = new Set<number>();
  eventSeq = 0;
  logTiles = false;
  private soldierSeq = 1;
  borderLen: number[][] = [];

  private nextId = 1;
  private captureT = 0;
  private secondT = 0;
  private bfsQueue: Int32Array;

  constructor(opts: SetupOptions) {
    this.map = opts.map;
    this.W = this.map.W;
    this.H = this.map.H;
    const N = this.W * this.H;
    this.owner = new Int8Array(N).fill(-1);
    this.supplied = new Uint8Array(N);
    this.dirtyFlag = new Uint8Array(N);
    this.cityAt = new Int16Array(N).fill(-1);
    this.bfsQueue = new Int32Array(N);
    this.rng = new Rng(opts.seed);
    this.nav = new Pathfinder(this.map);
    this.difficulty = opts.difficulty;
    this.GW = Math.ceil(this.W / CS);
    this.GH = Math.ceil(this.H / CS);
    this.head = new Int32Array(this.GW * this.GH);
    this.cellCount = new Uint16Array(this.GW * this.GH * MAX_NATIONS);

    this.cities = this.map.cities.map((c) => {
      const max = c.startCapital ? CITY.capitalGarrison : CITY.cityGarrison;
      return { ...c, owner: -1, garrison: max, maxGarrison: max, siegeBy: -1, turretCd: 0 };
    });
    for (const c of this.cities) this.cityAt[c.tile] = c.id;

    // ── 세력 생성 ──
    const capitals = this.cities.filter((c) => c.startCapital);
    let leaderI = 0;
    const humans = opts.humans ?? [{ slot: opts.playerSlot, name: opts.playerName }];
    const multi = humans.length > 1;
    capitals.forEach((cap, id) => {
      const human = humans.find((h) => h.slot === id);
      const isPlayer = !!human;
      const commander = isPlayer ? null : opts.commanders[leaderI++ % opts.commanders.length];
      const color = NATION_COLORS[id];
      this.nations.push({
        id,
        name: isPlayer ? (multi ? `${human!.name} 학생회` : '학생회') : commander!.subject,
        commander,
        commanderName: isPlayer ? human!.name : commander!.name,
        isPlayer,
        color,
        css: `rgb(${color.join(',')})`,
        capital: cap.id,
        alive: true,
        money: ECONOMY.startMoney,
        manpower: ECONOMY.startManpower,
        moneyRate: 0,
        manpowerRate: 0,
        incomeMult: isPlayer ? 1 : DIFFICULTY[opts.difficulty].aiIncome,
        tiles: 0,
        cities: 0,
        queue: [],
        buildProgress: 0,
        cx: cap.x,
        cy: cap.y,
        strength: 0,
        typeCounts: [0, 0, 0],
        kills: 0,
        losses: 0,
        aiNext: 1 + id * 0.25,
        diploNext: 20 + id * 1.5,
        aiTarget: -1,
        navalNext: 30 + id * 3,
        deployMode: 'front',
        rally: null,
        autoProduce: true,
        bonus: 0,
        fallenAt: -1,
      });
    });
    this.playerId = humans[0].slot;
    const grid = (v: number) => this.nations.map(() => this.nations.map(() => v));
    this.borderLen = grid(0);
    this.allied = this.nations.map(() => this.nations.map(() => false));
    this.allySince = grid(0);
    this.allyCooldown = grid(0);
    this.grudge = grid(0);
    this.proposeAgain = grid(0);

    this.partitionTerritory(capitals);
    this.scanBorders();

    // ── 시작 위치 보정: 이웃이 많거나 영토가 작은 나라는 더 강하게 시작 ──
    for (const n of this.nations) {
      const neighbors = this.nations.filter((o) => o !== n && this.borderLen[n.id][o.id] > 4).length;
      const share = n.tiles / this.map.landCount;
      n.bonus = Math.max(-1, Math.min(3, neighbors - 2 + (share < 0.08 ? 1 : 0) - (share > 0.2 ? 3 : 0)));
      n.money += BONUS.money * n.bonus;
      n.manpower += BONUS.manpower * n.bonus;
      n.incomeMult *= 1 + BONUS.income * n.bonus;
      const cap = this.cities[n.capital];
      cap.maxGarrison = cap.garrison = Math.round(cap.maxGarrison * (1 + BONUS.garrison * n.bonus));
    }

    // ── 초기 부대 ──
    for (const n of this.nations) {
      const cap = this.cities[n.capital];
      const extra = [UnitType.Infantry, UnitType.Artillery, UnitType.Infantry, UnitType.Armor, UnitType.Infantry, UnitType.Infantry,
        UnitType.Artillery, UnitType.Infantry, UnitType.Armor];
      const start = [UnitType.Infantry, UnitType.Infantry, UnitType.Infantry, UnitType.Armor, UnitType.Artillery, ...extra.slice(0, Math.max(0, n.bonus) * BONUS.divisions)];
      start.forEach((t, k) => {
        const a = (k / start.length) * Math.PI * 2;
        this.spawnDivision(n.id, t, cap.x + Math.cos(a) * 6, cap.y + Math.sin(a) * 6);
      });
    }
    this.updateEconomy(0);
    this.scanBorders();
    this.updateSupply();
    // 사람 플레이어의 시작 부대도 국경에 자동 배치
    for (const n of this.nations) if (n.isPlayer) for (const d of this.divisionsOf(n.id)) this.autoFront(n, d);
  }

  // ───────────────────────── 초기 영토: 지형 가중 보로노이 ─────────────────────────
  private partitionTerritory(capitals: City[]) {
    const { W, H } = this;
    const dist = new Float64Array(W * H).fill(Infinity);
    // 바다도 비싼 비용으로 건너가며 퍼뜨린다 → 섬과 다른 대륙도 가장 가까운 나라 땅이 된다
    const src = new Int8Array(W * H).fill(-1);
    const heap = new MinHeap();
    capitals.forEach((c, id) => {
      dist[c.tile] = 0;
      src[c.tile] = id;
      heap.push(0, c.tile);
    });
    const kind = this.map.kind;
    while (heap.size) {
      const i = heap.pop();
      const d = heap.lastPri;
      if (d > dist[i]) continue;
      const x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        const k = kind[j];
        let step: number;
        if (isPlayable(k)) step = 1 / this.map.speed[j] + (this.map.defense[j] > 0.2 ? 1.5 : 0);
        else if (k === Kind.Sea) step = 6;
        else continue;
        const nd = d + step;
        if (nd < dist[j]) {
          dist[j] = nd;
          src[j] = src[i];
          heap.push(nd, j);
        }
      }
    }
    for (let i = 0; i < W * H; i++) if (isPlayable(kind[i])) this.owner[i] = src[i];
    for (let i = 0; i < this.owner.length; i++) {
      const o = this.owner[i];
      if (o >= 0) this.nations[o].tiles++;
    }
    for (const c of this.cities) {
      c.owner = this.owner[c.tile];
      if (c.owner >= 0) this.nations[c.owner].cities++;
    }
  }

  // ───────────────────────── 공개 API ─────────────────────────
  get player() { return this.nations[this.playerId]; }

  takeDirty(cb: (tile: number) => void) {
    for (const t of this.dirty) { this.dirtyFlag[t] = 0; cb(t); }
    this.dirty.length = 0;
  }

  canAfford(n: Nation, type: UnitType) {
    const s = STATS[type];
    return n.money >= s.cost && n.manpower >= s.manpower;
  }

  enqueue(nationId: number, type: UnitType): boolean {
    const n = this.nations[nationId];
    if (!n.alive || !this.canAfford(n, type) || n.queue.length >= 5) return false;
    n.money -= STATS[type].cost;
    n.manpower -= STATS[type].manpower;
    n.queue.push(type);
    return true;
  }

  /** 지점으로 이동(공격 이동). 전선 배치에서 해제된다. */
  orderMove(divs: Division[], tx: number, ty: number) {
    // 여러 부대면 목표 주변으로 퍼뜨린다
    const k = divs.length;
    divs.forEach((d, i) => {
      this.leaveFront(d);
      d.manual = true;
      const off = k > 1 ? (i - (k - 1) / 2) * 7 : 0;
      // 부대 진행 방향의 수직으로 펼침
      const dx = tx - d.x, dy = ty - d.y;
      const len = Math.hypot(dx, dy) || 1;
      let gx = tx + (-dy / len) * off, gy = ty + (dx / len) * off;
      if (!this.nav.travelable(gx, gy)) { gx = tx; gy = ty; }
      this.setGoal(d, gx, gy, true);
    });
  }

  orderHold(divs: Division[]) {
    for (const d of divs) {
      this.leaveFront(d);
      d.manual = true;
      d.path = null;
      d.goalX = d.x; d.goalY = d.y;
    }
  }

  assignFront(divs: Division[], enemy: number): Front | null {
    if (!divs.length) return null;
    const nation = divs[0].nation;
    if (enemy === nation || !this.nations[enemy]?.alive || this.allied[nation][enemy]) return null;
    let f = this.fronts.find((fr) => fr.nation === nation && fr.enemy === enemy);
    if (!f) {
      f = { id: this.nextId++, nation, enemy, divisions: [], offensive: false, points: [], objective: null };
      this.fronts.push(f);
    }
    for (const d of divs) {
      d.manual = false;
      if (d.front === f) continue;
      this.leaveFront(d);
      d.front = f;
      f.divisions.push(d);
    }
    this.updateFront(f);
    return f;
  }

  leaveFront(d: Division) {
    const f = d.front;
    if (!f) return;
    f.divisions = f.divisions.filter((x) => x !== d);
    d.front = null;
    if (!f.divisions.length) this.fronts = this.fronts.filter((x) => x !== f);
  }

  setOffensive(f: Front, on: boolean) {
    f.offensive = on;
    this.updateFront(f);
  }

  divisionsOf(nation: number) { return this.divisions.filter((d) => d.nation === nation); }

  score(n: Nation) {
    const conquered = n.alive && this.nations.every((o) => o === n || !o.alive);
    const speedBonus = conquered ? Math.max(0, Math.round(3000 - this.time * 2)) : 0;
    return Math.round((n.tiles / this.map.landCount) * 1000 + n.cities * 25 + (n.alive ? 150 : 0) + speedBonus);
  }

  ranking() {
    return [...this.nations].sort((a, b) =>
      (b.alive ? 1 : 0) - (a.alive ? 1 : 0) || this.score(b) - this.score(a) || b.fallenAt - a.fallenAt);
  }

  // ───────────────────────── 부대 ─────────────────────────
  spawnDivision(nation: number, type: UnitType, x: number, y: number): Division {
    const d: Division = {
      id: this.nextId++, nation, type, soldiers: [], x, y, cx: x, cy: y,
      path: null, pathI: 0, goalX: x, goalY: y, fx: 0, fy: -1, front: null,
      engaged: false, idle: 0, reinforceT: ECONOMY.reinforceInterval, alive: true, manual: false,
    };
    if (!this.nav.passable(x, y)) {
      const c = this.cities[this.nations[nation].capital];
      d.x = d.goalX = c.x; d.y = d.goalY = c.y;
    }
    const n = STATS[type].divisionSize;
    for (let i = 0; i < n; i++) this.addSoldier(d, d.x + this.rng.range(-3, 3), d.y + this.rng.range(-3, 3));
    this.divisions.push(d);
    return d;
  }

  private addSoldier(d: Division, x: number, y: number) {
    if (!this.nav.passable(x, y)) { x = d.x; y = d.y; }
    const s: Soldier = {
      id: this.soldierSeq++ & 0xffff, nation: d.nation, div: d, type: d.type, x, y, hp: STATS[d.type].hp, cd: this.rng.range(0, 1),
      target: null, targetDist: 0, retarget: this.rng.range(0, 0.3), slot: d.soldiers.length, alive: true, stuck: 0,
    };
    d.soldiers.push(s);
    this.soldiers.push(s);
  }

  private setGoal(d: Division, gx: number, gy: number, force = false) {
    // 목표가 조금만 바뀌면 경로 재계산 없이 끝점만 갱신
    if (!force && d.path && Math.hypot(gx - d.goalX, gy - d.goalY) < 6) {
      d.path[d.path.length - 1] = [gx, gy];
      d.goalX = gx; d.goalY = gy;
      return;
    }
    if (!force && !d.path && Math.hypot(gx - d.x, gy - d.y) < 2.5) return;
    const path = this.nav.find(d.x, d.y, gx, gy);
    if (!path) return;
    d.path = path;
    d.pathI = 0;
    d.goalX = gx; d.goalY = gy;
    d.idle = 0;
  }

  private slotPos(d: Division, slot: number): [number, number] {
    const n = STATS[d.type].divisionSize;
    const ranks = n > 6 ? 2 : 1;
    const cols = Math.ceil(n / ranks);
    const sp = d.type === UnitType.Armor ? 3 : 2.4;
    const col = slot % cols, rank = Math.floor(slot / cols);
    const lat = (col - (cols - 1) / 2) * sp;
    const back = rank * sp + (d.type === UnitType.Artillery ? 5 : 0);
    let x = d.x + -d.fy * lat - d.fx * back;
    let y = d.y + d.fx * lat - d.fy * back;
    const onSea = this.nav.isSea(d.x, d.y);
    if (onSea ? !this.nav.travelable(x, y) : !this.nav.passable(x, y)) { x = d.x; y = d.y; }
    return [x, y];
  }

  // ───────────────────────── 메인 틱 ─────────────────────────
  step() {
    if (this.over) return;
    const dt = TICK;
    this.time += dt;

    this.buildSpatial();
    this.updateSoldiers(dt);
    this.updateDivisions(dt);

    this.captureT += dt;
    if (this.captureT >= CAPTURE.interval) {
      this.captureT -= CAPTURE.interval;
      this.capture();
      this.updateCities(CAPTURE.interval);
    }

    for (const n of this.nations) if (n.alive) this.updateProduction(n, dt);

    this.secondT += dt;
    if (this.secondT >= 1) {
      this.secondT -= 1;
      this.updateEconomy(1);
      this.updateSupply();
      this.scanBorders();
      for (const f of [...this.fronts]) this.updateFront(f);
      for (const n of this.nations) if (n.alive && n.isPlayer) this.humanAssist(n);
      this.proposals = this.proposals.filter((p) => p.expires > this.time && this.nations[p.from].alive);
    }

    this.thinkAI();
    this.cleanup();
    this.checkEnd();
  }

  private buildSpatial() {
    const { GW } = this;
    this.head.fill(-1);
    this.cellCount.fill(0);
    if (this.next.length < this.soldiers.length) this.next = new Int32Array(this.soldiers.length * 2);
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive) continue;
      const c = ((s.y / CS) | 0) * GW + ((s.x / CS) | 0);
      this.next[i] = this.head[c];
      this.head[c] = i;
      this.cellCount[c * MAX_NATIONS + s.nation]++;
    }
  }

  /** 반경 안의 병사들을 순회 */
  private forNear(x: number, y: number, r: number, cb: (s: Soldier) => void) {
    const { GW, GH } = this;
    const x0 = Math.max(0, ((x - r) / CS) | 0), x1 = Math.min(GW - 1, ((x + r) / CS) | 0);
    const y0 = Math.max(0, ((y - r) / CS) | 0), y1 = Math.min(GH - 1, ((y + r) / CS) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let i = this.head[cy * GW + cx]; i !== -1; i = this.next[i]) cb(this.soldiers[i]);
      }
    }
  }

  private presence(tileX: number, tileY: number, nation: number): number {
    const { GW, GH } = this;
    const cx = (tileX / CS) | 0, cy = (tileY / CS) | 0;
    let sum = 0;
    for (let y = Math.max(0, cy - 1); y <= Math.min(GH - 1, cy + 1); y++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(GW - 1, cx + 1); x++) {
        sum += this.cellCount[(y * GW + x) * MAX_NATIONS + nation];
      }
    }
    return sum;
  }

  private findTarget(s: Soldier): Soldier | null {
    const st = STATS[s.type];
    const r = st.range + COMBAT.aggroExtra;
    let best: Soldier | null = null, bestScore = Infinity, bestD = 0;
    const mult = DAMAGE_MULT[s.type];
    this.forNear(s.x, s.y, r, (o) => {
      if (!o.alive || !this.hostile(o.nation, s.nation)) return;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      if (d > r || d < st.minRange) return;
      const score = d / mult[o.type] + (d > st.range ? 6 : 0);
      if (score < bestScore) { bestScore = score; best = o; bestD = d; }
    });
    s.targetDist = bestD;
    return best;
  }

  private updateSoldiers(dt: number) {
    const W = this.W;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const st = STATS[s.type];
      const d = s.div;
      s.cd -= dt;
      s.retarget -= dt;
      if (s.target && !s.target.alive) s.target = null;
      if (s.retarget <= 0 || (!s.target && s.retarget < 0.15)) {
        s.retarget = 0.3 + this.rng.next() * 0.15;
        s.target = this.findTarget(s);
      }

      let mx = 0, my = 0, want = false;
      const t = s.target;
      if (t) {
        const dist = Math.hypot(t.x - s.x, t.y - s.y);
        s.targetDist = dist;
        if (dist <= st.range && dist >= st.minRange) {
          if (s.cd <= 0 && !this.nav.isSea(s.x, s.y)) this.fire(s, t);
        } else if (dist < st.minRange) {
          // 포병: 너무 가까우면 물러난다
          mx = s.x - t.x; my = s.y - t.y; want = true;
        } else if (d.engaged || !d.path) {
          mx = t.x - s.x; my = t.y - s.y; want = true;
        }
      }
      if (!want && !(t && s.targetDist <= st.range)) {
        const [px, py] = this.slotPos(d, s.slot);
        mx = px - s.x; my = py - s.y;
        want = mx * mx + my * my > 0.25;
      }

      // 분리(겹침 방지)
      let sx = 0, sy = 0;
      this.forNear(s.x, s.y, 1.4, (o) => {
        if (o === s || !o.alive) return;
        const dx = s.x - o.x, dy = s.y - o.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 1.6 && d2 > 1e-6) { const k = (1.6 - d2) / 1.6; sx += dx * k; sy += dy * k; }
      });

      const tile = (s.y | 0) * W + (s.x | 0);
      const tsp = this.map.speed[tile];
      const speed = tsp > 0 ? st.speed * (tsp < 1 ? tsp ** st.mountainPenalty : 1) : SEA_SPEED;
      let vx = sx * 1.5, vy = sy * 1.5;
      if (want) {
        const len = Math.hypot(mx, my);
        const v = Math.min(speed, len / dt);
        vx += (mx / len) * v; vy += (my / len) * v;
      }
      if (vx === 0 && vy === 0) { s.stuck = 0; continue; }
      const nx = s.x + vx * dt, ny = s.y + vy * dt;
      if (this.nav.travelable(nx, ny)) { s.x = nx; s.y = ny; s.stuck = 0; }
      else if (this.nav.travelable(nx, s.y)) { s.x = nx; }
      else if (this.nav.travelable(s.x, ny)) { s.y = ny; }
      else if (want) {
        s.stuck += dt;
        if (s.stuck > 1.5) { s.x = d.x + this.rng.range(-1, 1); s.y = d.y + this.rng.range(-1, 1); s.stuck = 0; }
      }
    }
  }

  private fire(s: Soldier, t: Soldier) {
    const st = STATS[s.type];
    s.cd = st.cooldown * this.rng.range(0.9, 1.15);
    this.shots.push({ x1: s.x, y1: s.y, x2: t.x, y2: t.y, type: s.type, t: this.time });
    if (this.rng.next() > COMBAT.hitChance) return;
    const W = this.W;
    const myTile = (s.y | 0) * W + (s.x | 0);
    let atk = st.atk * this.rng.range(0.85, 1.15);
    if (!this.supplied[myTile] || this.owner[myTile] !== s.nation) {
      // 적지 깊숙이 들어가도 바로 아군 영토와 이어져 있으면 괜찮다
      if (!this.nearSupplied(s.x, s.y, s.nation)) atk *= COMBAT.unsuppliedAtk;
    }
    if (this.map.kind[myTile] === 3) atk *= 0.75; // 강을 건너며 공격
    const apply = (o: Soldier, k: number) => {
      const tt = (o.y | 0) * W + (o.x | 0);
      let def = Math.max(-0.2, this.map.defense[tt]);
      if (o.div.idle > COMBAT.entrenchTime) def += COMBAT.entrenchDef;
      const ci = this.cityAt[tt];
      if (ci >= 0 && this.nations[o.nation].capital === ci) def += COMBAT.capitalDef;
      const seaMult = this.map.kind[tt] === 0 ? SEA_DAMAGE_TAKEN : 1;
      o.hp -= (atk * k * seaMult * DAMAGE_MULT[s.type][o.type]) / (1 + def);
      if (o.hp <= 0 && o.alive) {
        o.alive = false;
        this.nations[s.nation].kills++;
        this.nations[o.nation].losses++;
      }
    };
    apply(t, 1);
    if (st.splash > 0) {
      this.forNear(t.x, t.y, st.splash, (o) => {
        if (o !== t && o.alive && this.hostile(o.nation, s.nation) && Math.hypot(o.x - t.x, o.y - t.y) <= st.splash) apply(o, 0.5);
      });
    }
  }

  private nearSupplied(x: number, y: number, nation: number) {
    const W = this.W;
    for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
      const xx = (x + dx) | 0, yy = (y + dy) | 0;
      if (xx < 0 || yy < 0 || xx >= W || yy >= this.H) continue;
      const i = yy * W + xx;
      if (this.owner[i] === nation && this.supplied[i]) return true;
    }
    return false;
  }

  private updateDivisions(dt: number) {
    for (const d of this.divisions) {
      d.soldiers = d.soldiers.filter((s) => s.alive);
      if (!d.soldiers.length) { d.alive = false; continue; }
      d.soldiers.forEach((s, i) => (s.slot = i));
      let cx = 0, cy = 0, engagedN = 0, lag = 0;
      const st = STATS[d.type];
      for (const s of d.soldiers) {
        cx += s.x; cy += s.y;
        if (s.target && s.targetDist <= st.range + 1) engagedN++;
        const [px, py] = this.slotPos(d, s.slot);
        if (Math.hypot(px - s.x, py - s.y) > 7) lag++;
      }
      const n = d.soldiers.length;
      d.cx = cx / n; d.cy = cy / n;
      d.engaged = engagedN >= Math.max(1, n * 0.25);

      if (d.path && !d.engaged) {
        const [wx, wy] = d.path[d.pathI];
        const dx = wx - d.x, dy = wy - d.y;
        const len = Math.hypot(dx, dy);
        const tile = (d.y | 0) * this.W + (d.x | 0);
        const tsp = this.map.speed[tile];
        let speed = (tsp > 0 ? st.speed * (tsp < 1 ? tsp ** st.mountainPenalty : 1) : SEA_SPEED) * 0.92;
        if (lag > n / 2) speed *= 0.25; // 낙오병을 기다린다
        if (len < 0.5) {
          if (++d.pathI >= d.path.length) { d.path = null; }
        } else {
          const step = Math.min(len, speed * dt);
          d.x += (dx / len) * step; d.y += (dy / len) * step;
          // 방향은 부드럽게 회전
          d.fx += ((dx / len) - d.fx) * 0.08; d.fy += ((dy / len) - d.fy) * 0.08;
          const fl = Math.hypot(d.fx, d.fy) || 1;
          d.fx /= fl; d.fy /= fl;
        }
        d.idle = 0;
      } else if (!d.engaged) {
        d.idle += dt;
      }

      // 보충
      d.reinforceT -= dt;
      if (d.reinforceT <= 0) {
        d.reinforceT = ECONOMY.reinforceInterval;
        const nation = this.nations[d.nation];
        const tile = (d.y | 0) * this.W + (d.x | 0);
        const perMoney = st.cost / st.divisionSize * 0.6;
        if (n < st.divisionSize && !d.engaged && this.owner[tile] === d.nation && this.supplied[tile] &&
            nation.manpower >= 1 && nation.money >= perMoney) {
          nation.manpower -= 1;
          nation.money -= perMoney;
          // 후방(앵커 뒤쪽)에서 합류
          this.addSoldier(d, d.x - d.fx * 4 + this.rng.range(-2, 2), d.y - d.fy * 4 + this.rng.range(-2, 2));
        }
      }
    }
  }

  private cleanup() {
    if (this.soldiers.some((s) => !s.alive)) this.soldiers = this.soldiers.filter((s) => s.alive);
    if (this.divisions.some((d) => !d.alive)) {
      for (const d of this.divisions) {
        if (d.alive || !d.front) continue;
        const f = d.front;
        this.leaveFront(d);
        if (!f.divisions.length && this.nations[f.nation].isPlayer && this.nations[f.nation].alive && this.nations[f.enemy].alive) {
          this.pushEvent(`⚠️ ${this.nations[f.enemy].name} 방면 전선이 붕괴했습니다! 부대가 모두 전멸했어요`, 'player', undefined, f.nation);
        }
      }
      this.divisions = this.divisions.filter((d) => d.alive);
    }
    // 시각 효과 정리
    const cutoff = this.time - 0.5;
    if (this.shots.length && this.shots[0].t < cutoff) this.shots = this.shots.filter((s) => s.t >= cutoff);
    if (this.shots.length > 1500) this.shots = this.shots.slice(-1500);
  }

  // ───────────────────────── 점령 ─────────────────────────
  private capture() {
    const { W, H } = this;
    const owner = this.owner;
    const rng = this.rng;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const st = STATS[s.type];
      const me = s.nation;
      for (let k = 0; k < CAPTURE.samples; k++) {
        const a = rng.next() * Math.PI * 2, r = Math.sqrt(rng.next()) * st.captureRadius;
        const x = (s.x + Math.cos(a) * r) | 0, y = (s.y + Math.sin(a) * r) | 0;
        if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
        const t = y * W + x;
        const o = owner[t];
        if (o === me || o < 0 || this.allied[me][o]) continue;
        if (this.cityAt[t] >= 0) continue; // 도시는 포위(updateCities)로만 점령
        // 내 땅과 맞닿은 타일만 (전선이 한 칸씩 밀린다)
        const adj = (owner[t - 1] === me ? 1 : 0) + (owner[t + 1] === me ? 1 : 0) +
          (owner[t - W] === me ? 1 : 0) + (owner[t + W] === me ? 1 : 0);
        if (!adj) {
          // 상륙: 바다와 맞닿은 해안 타일은 내 땅과 붙어 있지 않아도 점령 가능 (교두보)
          const kind = this.map.kind;
          const coastal = kind[t - 1] === 0 || kind[t + 1] === 0 || kind[t - W] === 0 || kind[t + W] === 0;
          if (!coastal || Math.hypot(x + 0.5 - s.x, y + 0.5 - s.y) > 3) continue;
        }
        if (adj === 4) { this.setOwner(t, me); continue; } // 고립된 한 칸은 바로 흡수
        const sn = this.presence(x, y, me);
        const so = this.presence(x, y, o);
        const def = Math.max(0, this.map.defense[t]);
        const p = (CAPTURE.baseRate * st.capture * sn * (adj >= 3 ? 2 : 1)) / (sn + 2.2 * so) / (1 + def);
        if (rng.next() < p) this.setOwner(t, me);
      }
    }
  }

  private siegeCount = new Float64Array(MAX_NATIONS);

  /** 도시 수비대: 포위 · 함락 · 방어 사격 */
  private updateCities(dt: number) {
    const cnt = this.siegeCount;
    for (const c of this.cities) {
      const o = c.owner;
      if (o < 0) continue;
      cnt.fill(0);
      const r = CITY.siegeRadius;
      this.forNear(c.x, c.y, r, (s) => {
        if (s.alive && Math.hypot(s.x - c.x, s.y - c.y) <= r) cnt[s.nation] += STATS[s.type].capture + 0.3;
      });
      let att = -1, best = 0, def = 0;
      for (let n = 0; n < this.nations.length; n++) {
        if (n === o || this.allied[o][n]) def += cnt[n];
        else if (cnt[n] > best) { best = cnt[n]; att = n; }
      }
      if (att >= 0 && def === 0) {
        c.siegeBy = att;
        c.garrison -= best * CITY.siegePerSoldier * dt;
        if (c.garrison <= 0) {
          c.garrison = c.maxGarrison * 0.4;
          c.siegeBy = -1;
          // 도시 주변도 함께 넘어온다
          const cx = c.x | 0, cy = c.y | 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const t = (cy + dy) * this.W + cx + dx;
            if (t !== c.tile && this.owner[t] === o) this.setOwner(t, att);
          }
          this.setOwner(c.tile, att);
          continue;
        }
      } else {
        c.siegeBy = -1;
        c.garrison = Math.min(c.maxGarrison, c.garrison + c.maxGarrison * CITY.regen * dt);
      }
      // 방어 사격
      c.turretCd -= dt;
      if (c.turretCd <= 0 && att >= 0) {
        c.turretCd = CITY.turretCooldown;
        const isCap = this.nations[o].capital === c.id;
        const dmg = isCap ? CITY.capitalDmg : CITY.cityDmg;
        let shots = 0;
        this.forNear(c.x, c.y, CITY.turretRange, (s) => {
          if (shots >= 2 || !s.alive || !this.hostile(s.nation, o) || Math.hypot(s.x - c.x, s.y - c.y) > CITY.turretRange) return;
          shots++;
          this.shots.push({ x1: c.x, y1: c.y, x2: s.x, y2: s.y, type: UnitType.Armor, t: this.time });
          s.hp -= dmg;
          if (s.hp <= 0) { s.alive = false; this.nations[o].kills++; this.nations[s.nation].losses++; }
        });
      }
    }
  }

  private setOwner(t: number, n: number) {
    const prev = this.owner[t];
    if (prev === n) return;
    this.owner[t] = n;
    if (this.logTiles) this.tileLog.push(t, n);
    if (prev >= 0) this.nations[prev].tiles--;
    if (n >= 0) this.nations[n].tiles++;
    this.markDirty(t);
    const ci = this.cityAt[t];
    if (ci >= 0) this.captureCity(this.cities[ci], n, prev);
  }

  markDirty(t: number) {
    const W = this.W;
    for (const j of [t, t - 1, t + 1, t - W, t + W]) {
      if (j >= 0 && j < this.dirtyFlag.length && !this.dirtyFlag[j]) { this.dirtyFlag[j] = 1; this.dirty.push(j); }
    }
  }

  private captureCity(c: City, n: number, prev: number) {
    c.owner = n;
    const winner = this.nations[n];
    if (prev >= 0) this.nations[prev].cities--;
    winner.cities++;
    const loser = prev >= 0 ? this.nations[prev] : null;
    if (loser && loser.capital === c.id) {
      this.collapse(loser, winner, c);
    } else if (loser) {
      winner.money += ECONOMY.cityPlunder;
      this.pushEvent(`📍 ${josa(winner.name, '이', '가')} ${loser.name}의 ${josa(c.name, '을', '를')} 점령했습니다 (약탈 💰${ECONOMY.cityPlunder})`,
        winner.isPlayer || loser.isPlayer ? 'player' : 'city');
    }
  }

  private collapse(loser: Nation, winner: Nation, c: City) {
    loser.alive = false;
    loser.fallenAt = this.time;
    for (const n of this.nations) { this.allied[loser.id][n.id] = this.allied[n.id][loser.id] = false; }
    this.proposals = this.proposals.filter((p) => p.from !== loser.id && p.to !== loser.id);
    // 남은 영토·도시 합병
    for (let i = 0; i < this.owner.length; i++) {
      if (this.owner[i] === loser.id) {
        this.owner[i] = winner.id;
        this.markDirty(i);
        if (this.logTiles) this.tileLog.push(i, winner.id);
      }
    }
    winner.tiles += loser.tiles;
    loser.tiles = 0;
    for (const city of this.cities) if (city.owner === loser.id) { city.owner = winner.id; winner.cities++; }
    loser.cities = 0;
    winner.money += loser.money * 0.5;
    loser.money = 0;
    loser.queue = [];
    for (const d of this.divisions) if (d.nation === loser.id) { d.alive = false; for (const s of d.soldiers) s.alive = false; }
    this.fronts = this.fronts.filter((f) => {
      if (f.nation === loser.id) return false;
      if (f.enemy === loser.id) { for (const d of f.divisions) d.front = null; return false; }
      return true;
    });
    this.pushEvent(
      `💥 ${josa(winner.name, '이', '가')} ${loser.name}의 수도 ${josa(c.name, '을', '를')} 함락! ${loser.name} 멸망`,
      'capital',
      winner.commander ? `${winner.commander.name} 지휘관: “${quoteFor(winner.commander, this.rng)}”` : undefined,
    );
  }

  pushEvent(text: string, kind: EventKind, quote?: string, to?: number) {
    this.events.push({ t: this.time, text, kind, quote, to, seq: ++this.eventSeq });
    if (this.events.length > 400) this.events.splice(0, this.events.length - 300);
  }

  // ───────────────────────── 경제 · 보급 · 생산 ─────────────────────────
  /** 수입 내역 (HUD 표시용, 수입 배율 적용 전) */
  income(n: Nation) {
    const capOwned = this.cities[n.capital]?.owner === n.id;
    return {
      tiles: n.tiles,
      cities: n.cities,
      capital: capOwned,
      moneyTiles: n.tiles * ECONOMY.moneyPerTile * this.overextend(n),
      overextend: this.overextend(n),
      moneyCities: n.cities * ECONOMY.moneyPerCity,
      moneyCapital: capOwned ? ECONOMY.moneyCapital : 0,
      mpTiles: n.tiles * ECONOMY.manpowerPerTile * this.overextend(n),
      mpCities: n.cities * ECONOMY.manpowerPerCity,
      mpCapital: capOwned ? ECONOMY.manpowerCapital : 0,
      mult: n.incomeMult,
    };
  }

  /** 큰 나라일수록 영토 수입 배율이 줄어든다 */
  overextend(n: Nation) {
    const share = n.tiles / this.map.landCount;
    return share <= OVEREXTEND.start ? 1 : Math.max(OVEREXTEND.floor, 1 - (share - OVEREXTEND.start) * OVEREXTEND.slope);
  }

  private updateEconomy(dt: number) {
    for (const n of this.nations) {
      if (!n.alive) { n.moneyRate = n.manpowerRate = 0; continue; }
      const capOwned = this.cities[n.capital].owner === n.id;
      const ox = this.overextend(n);
      n.moneyRate = (n.tiles * ECONOMY.moneyPerTile * ox + n.cities * ECONOMY.moneyPerCity + (capOwned ? ECONOMY.moneyCapital : 0)) * n.incomeMult;
      n.manpowerRate = (n.tiles * ECONOMY.manpowerPerTile * ox + n.cities * ECONOMY.manpowerPerCity + (capOwned ? ECONOMY.manpowerCapital : 0)) * n.incomeMult;
      n.money += n.moneyRate * dt;
      n.manpower += n.manpowerRate * dt;
      // 전력 집계
      n.strength = 0;
      n.typeCounts = [0, 0, 0];
    }
    const value = [1, 2.4, 1.6];
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      const n = this.nations[s.nation];
      n.strength += (value[s.type] * s.hp) / STATS[s.type].hp;
      n.typeCounts[s.type]++;
    }
  }

  private updateSupply() {
    const { W, H, owner, supplied } = this;
    supplied.fill(0);
    const q = this.bfsQueue;
    let qh = 0, qt = 0;
    for (const c of this.cities) {
      if (c.owner >= 0 && owner[c.tile] === c.owner) { supplied[c.tile] = 1; q[qt++] = c.tile; }
    }
    while (qh < qt) {
      const i = q[qh++];
      const o = owner[i];
      const x = i % W;
      if (x > 0 && owner[i - 1] === o && !supplied[i - 1]) { supplied[i - 1] = 1; q[qt++] = i - 1; }
      if (x < W - 1 && owner[i + 1] === o && !supplied[i + 1]) { supplied[i + 1] = 1; q[qt++] = i + 1; }
      if (i >= W && owner[i - W] === o && !supplied[i - W]) { supplied[i - W] = 1; q[qt++] = i - W; }
      if (i < (H - 1) * W && owner[i + W] === o && !supplied[i + W]) { supplied[i + W] = 1; q[qt++] = i + W; }
    }
  }

  private updateProduction(n: Nation, dt: number) {
    if (!n.queue.length) { n.buildProgress = 0; return; }
    n.buildProgress += dt * this.productionLines(n);
    const type = n.queue[0];
    if (n.buildProgress >= STATS[type].buildTime) {
      n.buildProgress = 0;
      n.queue.shift();
      this.deployNew(n, type);
    }
  }

  /** 도시가 많을수록 생산 속도가 빨라진다 */
  productionLines(n: Nation) { return 1 + Math.floor(n.cities / 3); }

  /** 보급이 닿는 내 도시 중 (tx,ty)에 가장 가까운 곳. 목표가 없으면 수도 */
  spawnCity(n: Nation, tx?: number, ty?: number): City {
    const mine = this.cities.filter((c) => c.owner === n.id && this.supplied[c.tile]);
    const cap = this.cities[n.capital];
    if (tx === undefined || ty === undefined || !mine.length) {
      return cap.owner === n.id ? cap : (mine[0] ?? this.cities.find((c) => c.owner === n.id) ?? cap);
    }
    return mine.reduce((b, c) => (Math.hypot(c.x - tx, c.y - ty) < Math.hypot(b.x - tx, b.y - ty) ? c : b));
  }

  /** 가장 부대가 부족한 내 전선 (국경 길이 대비) */
  private thinnestFront(nation: number): Front | null {
    let best: Front | null = null, bestR = Infinity;
    for (const f of this.fronts) {
      if (f.nation !== nation || !f.points.length) continue;
      const r = f.divisions.length / Math.max(1, Math.sqrt(this.borderLen[nation][f.enemy]));
      if (r < bestR) { bestR = r; best = f; }
    }
    return best;
  }

  /** 새 부대 생산 위치 결정 + 자동 배치 */
  private deployNew(n: Nation, type: UnitType) {
    let tx: number | undefined, ty: number | undefined;
    let front: Front | null = null;
    if (n.isPlayer) {
      if (n.deployMode === 'rally' && n.rally) { tx = n.rally.x; ty = n.rally.y; }
      else if (n.deployMode === 'front') {
        front = this.thinnestFront(n.id);
        if (front) {
          const pts = front.points;
          tx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
          ty = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        } else {
          const e = this.mainEnemy(n);
          if (e) { tx = e.cx; ty = e.cy; }
        }
      }
    } else if (n.aiTarget >= 0 && this.nations[n.aiTarget].alive) {
      tx = this.nations[n.aiTarget].cx; ty = this.nations[n.aiTarget].cy;
    }
    const c = this.spawnCity(n, tx, ty);
    const a = this.rng.next() * Math.PI * 2;
    const d = this.spawnDivision(n.id, type, c.x + Math.cos(a) * 4, c.y + Math.sin(a) * 4);
    if (!n.isPlayer) return;
    let where = `${c.name}에서 대기`;
    if (n.deployMode === 'front') {
      const f = this.autoFront(n, d);
      if (f) where = `${this.nations[f.enemy].name} 방면 전선으로 이동`;
    }
    else if (n.deployMode === 'rally' && n.rally) { this.setGoal(d, n.rally.x, n.rally.y, true); where = '🚩 집결지로 이동'; }
    this.pushEvent(`🏭 ${c.name}에서 ${STATS[type].name} 생산 → ${where}`, 'info', undefined, n.id);
  }

  /** 적대적인 이웃 중 국경이 가장 긴 나라 */
  private mainEnemy(n: Nation): Nation | null {
    let best: Nation | null = null, bl = 4;
    for (const o of this.nations) {
      if (!o.alive || !this.hostile(n.id, o.id)) continue;
      if (this.borderLen[n.id][o.id] > bl) { bl = this.borderLen[n.id][o.id]; best = o; }
    }
    return best;
  }

  /** 부대 하나를 가장 부대가 부족한 적대 국경에 배치 (국경 길이 대비) */
  private autoFront(n: Nation, d: Division): Front | null {
    let best: Nation | null = null, bestR = Infinity;
    for (const o of this.nations) {
      if (!o.alive || !this.hostile(n.id, o.id)) continue;
      const bl = this.borderLen[n.id][o.id];
      if (bl <= 4) continue;
      const f = this.fronts.find((x) => x.nation === n.id && x.enemy === o.id);
      const r = (f ? f.divisions.length : 0) / Math.sqrt(bl);
      if (r < bestR) { bestR = r; best = o; }
    }
    return best ? this.assignFront([d], best.id) : null;
  }

  /** 사람 플레이어 보조: 자동 생산 + 전선을 잃은 부대 재배치 (1초마다) */
  private humanAssist(n: Nation) {
    if (n.autoProduce) {
      const enemy = this.thinnestFront(n.id) ? this.nations[this.thinnestFront(n.id)!.enemy] : this.mainEnemy(n);
      while (n.queue.length < 1 + this.productionLines(n)) {
        const type = this.chooseUnit(enemy);
        // 병사 보충용 돈은 조금 남겨 둔다
        if (n.money < STATS[type].cost + 40 || !this.enqueue(n.id, type)) break;
      }
    }
    if (n.deployMode === 'front') {
      for (const d of this.divisions) {
        if (d.nation === n.id && !d.front && !d.manual && !d.path && !d.engaged && d.idle > 3) this.autoFront(n, d);
      }
      // 육지로 맞닿은 적이 없으면 (섬·다른 대륙) 자동 상륙 작전
      if (!this.mainEnemy(n)) {
        const auto = this.divisions.filter((d) => d.nation === n.id && !d.manual);
        if (auto.length && this.time >= n.navalNext && !this.navalNotified.has(n.id)) {
          this.navalNotified.add(n.id);
          this.pushEvent('⛵ 육지로 맞닿은 적이 없어 바다 건너 상륙 작전을 시작합니다', 'player', undefined, n.id);
        }
        this.aiNaval(n, auto);
      }
    }
  }

  /** 생산할 병종: 보병 위주 + 상대 주력의 카운터 */
  chooseUnit(enemy: Nation | null): UnitType {
    const r = this.rng.next();
    if (!enemy) return r < 0.7 ? UnitType.Infantry : this.rng.pick([UnitType.Armor, UnitType.Artillery]);
    const tc = enemy.typeCounts;
    const dom = tc[1] >= tc[0] * 0.6 && tc[1] >= tc[2] ? UnitType.Armor : tc[2] > tc[0] * 0.6 ? UnitType.Artillery : UnitType.Infantry;
    const counter = [UnitType.Armor, UnitType.Artillery, UnitType.Infantry][dom];
    return r < 0.45 ? counter : r < 0.8 ? UnitType.Infantry : this.rng.pick([UnitType.Armor, UnitType.Artillery]);
  }

  // ───────────────────────── 국경 · 전선 ─────────────────────────
  scanBorders() {
    const { W, H, owner } = this;
    this.borders.clear();
    const sumX = new Float64Array(MAX_NATIONS), sumY = new Float64Array(MAX_NATIONS), cnt = new Float64Array(MAX_NATIONS);
    const len = this.borderLen;
    for (const row of len) row.fill(0);
    const nb = [-1, 1, -W, W];
    const ndx = [-1, 1, 0, 0], ndy = [0, 0, -1, 1];
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const a = owner[i];
        if (a < 0) continue;
        if ((x & 3) === 0 && (y & 3) === 0) { sumX[a] += x; sumY[a] += y; cnt[a]++; }
        for (let k = 0; k < 4; k++) {
          const b = owner[i + nb[k]];
          if (b < 0 || b === a) continue;
          const key = a * MAX_NATIONS + b;
          let list = this.borders.get(key);
          if (!list) { list = { tiles: [], dx: [], dy: [] }; this.borders.set(key, list); }
          if (list.tiles[list.tiles.length - 1] !== i) {
            list.tiles.push(i); list.dx.push(ndx[k]); list.dy.push(ndy[k]);
            len[a][b]++;
          } else {
            list.dx[list.dx.length - 1] += ndx[k]; list.dy[list.dy.length - 1] += ndy[k];
          }
        }
      }
    }
    for (const n of this.nations) {
      if (cnt[n.id] > 0) { n.cx = sumX[n.id] / cnt[n.id] + 0.5; n.cy = sumY[n.id] / cnt[n.id] + 0.5; }
    }
  }

  updateFront(f: Front) {
    const list = this.borders.get(f.nation * MAX_NATIONS + f.enemy);
    f.divisions = f.divisions.filter((d) => d.alive);
    if (!list || !list.tiles.length || !this.nations[f.enemy].alive || !f.divisions.length) {
      for (const d of f.divisions) d.front = null;
      this.fronts = this.fronts.filter((x) => x !== f);
      f.points = [];
      return;
    }
    const W = this.W;
    const L = list.tiles.length;
    // 주성분 축으로 국경 타일 정렬
    let mx = 0, my = 0;
    for (const t of list.tiles) { mx += t % W; my += (t / W) | 0; }
    mx /= L; my /= L;
    let sxx = 0, syy = 0, sxy = 0;
    for (const t of list.tiles) {
      const dx = (t % W) - mx, dy = ((t / W) | 0) - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ax = Math.cos(ang), ay = Math.sin(ang);
    const order = list.tiles.map((_, i) => i);
    const proj = list.tiles.map((t) => (t % W) * ax + ((t / W) | 0) * ay);
    order.sort((a, b) => proj[a] - proj[b]);
    // 부대 구성이 바뀔 때만 순서를 다시 정한다 (매초 바꾸면 부대끼리 자리를 바꾸며 빙빙 돈다)
    const key = f.divisions.map((d) => d.id).sort((a, b) => a - b).join(',');
    if (f.orderKey !== key || !f.order) {
      f.order = [...f.divisions].sort((a, b) => (a.x * ax + a.y * ay) - (b.x * ax + b.y * ay)).map((d) => d.id);
      f.orderKey = key;
    }
    const byId = new Map(f.divisions.map((d) => [d.id, d]));
    const divs = f.order.map((id) => byId.get(id)!).filter(Boolean);
    const k = divs.length;
    f.points = [];
    // 공세 목표: 전선에서 가까운 적 도시 (수도는 더 우선)
    let obj: City | null = null;
    if (f.offensive) {
      let bestScore = Infinity;
      for (const c of this.cities) {
        if (c.owner !== f.enemy) continue;
        const isCap = this.nations[f.enemy].capital === c.id;
        const sc = Math.hypot(c.x - mx, c.y - my) - (isCap ? 70 : 0);
        if (sc < bestScore) { bestScore = sc; obj = c; }
      }
    }
    f.objective = obj ? [obj.x, obj.y] : null;
    const goals: Array<[Division, number, number, number, number]> = [];
    divs.forEach((d, i) => {
      const from = Math.floor((i * L) / k), to = Math.max(from + 1, Math.floor(((i + 1) * L) / k));
      let cx = 0, cy = 0, dx = 0, dy = 0;
      for (let j = from; j < to; j++) {
        const idx = order[j];
        const t = list.tiles[idx];
        cx += t % W; cy += (t / W) | 0; dx += list.dx[idx]; dy += list.dy[idx];
      }
      const m = to - from;
      cx /= m; cy /= m;
      // 구간 평균에 가장 가까운 실제 국경 타일
      let best = list.tiles[order[from]], bd = Infinity;
      for (let j = from; j < to; j += Math.max(1, (m / 40) | 0)) {
        const t = list.tiles[order[j]];
        const dd = ((t % W) - cx) ** 2 + (((t / W) | 0) - cy) ** 2;
        if (dd < bd) { bd = dd; best = t; }
      }
      const px = (best % W) + 0.5, py = ((best / W) | 0) + 0.5;
      const dl = Math.hypot(dx, dy) || 1;
      const nx = dx / dl, ny = dy / dl;
      let gx = f.offensive ? px + nx * 14 : px - nx * 2.5;
      let gy = f.offensive ? py + ny * 14 : py - ny * 2.5;
      if (!this.nav.passable(gx, gy)) { gx = px; gy = py; }
      f.points.push([px, py]);
      goals.push([d, gx, gy, px, py]);
    });
    if (obj) {
      // 목표 도시에 가까운 부대 절반은 도시로 곧장 (포위), 나머지는 전선을 계속 민다
      const siege = new Set(
        [...goals].sort((a, b) => Math.hypot(a[3] - obj!.x, a[4] - obj!.y) - Math.hypot(b[3] - obj!.x, b[4] - obj!.y))
          .slice(0, Math.max(1, Math.ceil(k / 2))).map((g) => g[0]),
      );
      for (const g of goals) if (siege.has(g[0])) { g[1] = obj.x; g[2] = obj.y; }
    }
    for (const [d, gx, gy] of goals) this.setGoal(d, gx, gy);
  }

  // ───────────────────────── 외교 ─────────────────────────
  hostile(a: number, b: number) { return a !== b && !this.allied[a][b]; }

  alliesOf(n: number) { return this.nations.filter((o) => o.alive && this.allied[n][o.id]); }

  /** AI(ai)가 other와 동맹을 원하는 정도와 이유 */
  allianceWish(ai: Nation, other: Nation): { score: number; reason: string } {
    let score = 0.15;
    let reason = '';
    const threats = this.nations.filter((o) => o.alive && o.id !== ai.id && o.id !== other.id &&
      this.hostile(ai.id, o.id) && this.borderLen[ai.id][o.id] > 4);
    const maxThreat = threats.reduce((m, o) => Math.max(m, o.strength), 0);
    if (maxThreat > ai.strength * 1.05) { score += 0.35; reason = '더 강한 적이 있으니 손을 잡는 게 좋겠어.'; }
    if (other.strength > ai.strength * 1.25) { score += 0.2; reason ||= '너희와 싸우는 건 손해야.'; }
    if (ai.strength > other.strength * 1.8) { score -= 0.45; reason = '너희는 우리에게 필요 없어.'; }
    const allies = this.alliesOf(ai.id).length;
    if (allies >= 2) { score -= 0.3; reason = '이미 동맹이 충분해.'; }
    if (this.grudge[ai.id][other.id] > 0.05) { score -= this.grudge[ai.id][other.id]; reason = '배신한 걸 잊지 않았어.'; }
    if (this.time < this.allyCooldown[ai.id][other.id]) { score -= 1; reason = '동맹이 깨진 지 얼마 안 됐어.'; }
    return { score, reason: reason || (score >= 0.45 ? '좋아.' : '지금은 생각 없어.') };
  }

  /** 동맹 제안. 상대가 AI면 즉시 판단, 플레이어면 제안 대기 목록에 */
  proposeAlliance(from: number, to: number): DiploResult {
    const a = this.nations[from], b = this.nations[to];
    if (!a.alive || !b.alive || from === to) return { ok: false, text: '제안할 수 없어요' };
    if (this.allied[from][to]) return { ok: false, text: `이미 ${josa(b.name, '과', '와')} 동맹이에요` };
    if (this.time < this.allyCooldown[from][to]) {
      return { ok: false, text: `동맹이 깨진 지 얼마 안 됐어요 (${Math.ceil(this.allyCooldown[from][to] - this.time)}초 후 가능)` };
    }
    if (!b.isPlayer && this.time < this.proposeAgain[from][to]) {
      return { ok: false, text: `방금 거절당했어요 (${Math.ceil(this.proposeAgain[from][to] - this.time)}초 후 다시 제안 가능)` };
    }
    if (b.isPlayer) {
      if (!this.proposals.some((p) => p.from === from && p.to === to)) this.proposals.push({ from, to, expires: this.time + 25 });
      return { ok: true, text: '제안 전송' };
    }
    const wish = this.allianceWish(b, a);
    const quoteBy = b.commander ? `${b.commander.name} 지휘관` : b.name;
    if (wish.score >= 0.45) {
      this.makeAlliance(from, to);
      return { ok: true, text: `🤝 ${josa(b.name, '과', '와')} 동맹을 맺었습니다`, quote: `${quoteBy}: “${this.rng.pick(ALLY_YES)}”` };
    }
    this.proposeAgain[from][to] = this.time + 20;
    return { ok: false, text: `❌ ${josa(b.name, '이', '가')} 동맹을 거절했습니다`, quote: `${quoteBy}: “${wish.reason} ${this.rng.pick(ALLY_NO)}”` };
  }

  /** 사람(to)이 from의 제안에 답한다 */
  answerProposal(to: number, from: number, accept: boolean) {
    const had = this.proposals.some((p) => p.from === from && p.to === to);
    this.proposals = this.proposals.filter((p) => !(p.from === from && p.to === to));
    const n = this.nations[from];
    if (!had || !n.alive || !this.nations[to].alive) return;
    if (accept) this.makeAlliance(from, to);
    else {
      this.grudge[from][to] += 0.1;
      this.pushEvent(`${n.name}의 동맹 제안을 거절했습니다`, 'info', undefined, to);
      if (n.isPlayer) this.pushEvent(`❌ ${josa(this.nations[to].name, '이', '가')} 동맹을 거절했습니다`, 'info', undefined, from);
    }
  }

  makeAlliance(a: number, b: number) {
    this.allied[a][b] = this.allied[b][a] = true;
    this.allySince[a][b] = this.allySince[b][a] = this.time;
    this.proposals = this.proposals.filter((p) => !((p.from === a && p.to === b) || (p.from === b && p.to === a)));
    // 서로를 향한 전선 해제
    for (const f of [...this.fronts]) {
      if ((f.nation === a && f.enemy === b) || (f.nation === b && f.enemy === a)) {
        for (const d of f.divisions) { d.front = null; d.path = null; }
        this.fronts = this.fronts.filter((x) => x !== f);
      }
    }
    const A = this.nations[a], B = this.nations[b];
    this.pushEvent(`🤝 ${A.name} ↔ ${B.name} 동맹 체결`, A.isPlayer || B.isPlayer ? 'player' : 'info');
  }

  breakAlliance(by: number, other: number, quote?: string) {
    if (!this.allied[by][other]) return;
    this.allied[by][other] = this.allied[other][by] = false;
    this.allyCooldown[by][other] = this.allyCooldown[other][by] = this.time + 45;
    this.grudge[other][by] = Math.min(1, this.grudge[other][by] + 0.6);
    const A = this.nations[by], B = this.nations[other];
    this.pushEvent(`💔 ${josa(A.name, '이', '가')} ${josa(B.name, '과', '와')}의 동맹을 파기했습니다! 전쟁 재개`,
      A.isPlayer || B.isPlayer ? 'betray' : 'info', quote);
  }

  private aiDiplomacy(n: Nation) {
    // 원한은 서서히 풀린다
    for (const o of this.nations) this.grudge[n.id][o.id] = Math.max(0, this.grudge[n.id][o.id] - 0.08);

    const hostileNb = this.nations.filter((o) => o.alive && this.hostile(n.id, o.id) && this.borderLen[n.id][o.id] > 4);
    const quote = n.commander ? `${n.commander.name} 지휘관: “${this.rng.pick(BETRAY)}”` : undefined;

    // ── 배신 ──
    for (const ally of this.alliesOf(n.id)) {
      const age = this.time - this.allySince[n.id][ally.id];
      if (age < 60 || this.borderLen[n.id][ally.id] < 5) continue;
      const noEnemies = hostileNb.length === 0;
      const greedy = n.strength > ally.strength * 2.2 && this.rng.next() < 0.12;
      if (noEnemies || greedy) { this.breakAlliance(n.id, ally.id, quote); return; }
    }

    // ── 동맹 제안 ──
    if (this.alliesOf(n.id).length >= 2) return;
    if (this.time < 25) return;
    const primary = this.aiPrimaryTarget(n, hostileNb);
    // 가장 위협적인 적: 그 적과 맞닿은 나라끼리 손을 잡는다
    const threat = hostileNb.reduce<Nation | null>((m, o) => (!m || o.strength > m.strength ? o : m), null);
    const candidates = this.rng.shuffle(this.nations.filter((o) =>
      o.alive && o.id !== n.id && !this.allied[n.id][o.id] && o !== primary && o !== threat &&
      this.borderLen[n.id][o.id] > 4 && (!threat || this.borderLen[o.id][threat.id] > 4) &&
      this.time >= this.proposeAgain[n.id][o.id] && this.time >= this.allyCooldown[n.id][o.id]));
    for (const c of candidates) {
      if (this.allianceWish(n, c).score < 0.6) continue;
      if (c.isPlayer && this.proposals.some((p) => p.to === c.id)) continue;
      this.proposeAgain[n.id][c.id] = this.time + 90;
      if (c.isPlayer) { this.proposeAlliance(n.id, c.id); return; }
      if (this.allianceWish(c, n).score >= 0.45) { this.makeAlliance(n.id, c.id); return; }
    }
  }

  // ───────────────────────── AI ─────────────────────────
  private thinkAI() {
    const think = DIFFICULTY[this.difficulty].aiThink;
    for (const n of this.nations) {
      if (!n.alive || n.isPlayer || this.time < n.aiNext) continue;
      n.aiNext = this.time + think * this.rng.range(0.8, 1.2);
      this.aiTurn(n);
    }
  }

  private aiTurn(n: Nation) {
    if (this.time >= n.diploNext) {
      n.diploNext = this.time + 8 + this.rng.next() * 6;
      this.aiDiplomacy(n);
    }
    const neighbors = this.nations.filter((o) => o.alive && this.hostile(n.id, o.id) && this.borderLen[n.id][o.id] > 4);
    const myDivs = this.divisions.filter((d) => d.nation === n.id);

    // ── 생산 ──
    const primary = this.aiPrimaryTarget(n, neighbors);
    n.aiTarget = primary ? primary.id : -1;
    while (n.queue.length < 1 + this.productionLines(n) && myDivs.length + n.queue.length < 45) {
      if (!this.enqueue(n.id, this.chooseUnit(primary))) break;
    }
    if (!neighbors.length) { this.aiNaval(n, myDivs); return; }

    // ── 전선 배분 ──
    const weights = neighbors.map((o) => Math.pow(this.borderLen[n.id][o.id], 0.6) * (o === primary ? 2.2 : 1) * (1 + o.strength / (n.strength + 1) * 0.3));
    const wsum = weights.reduce((a, b) => a + b, 0);
    const desired = new Map<number, number>();
    neighbors.forEach((o, i) => desired.set(o.id, Math.max(1, Math.round((myDivs.length * weights[i]) / wsum))));
    const current = new Map<number, Division[]>();
    for (const d of myDivs) {
      const e = d.front?.enemy ?? -1;
      if (!current.has(e)) current.set(e, []);
      current.get(e)!.push(d);
    }
    // 남는 부대를 풀에 모은다
    const pool: Division[] = [...(current.get(-1) ?? [])];
    for (const [e, divs] of current) {
      if (e < 0) continue;
      const want = desired.get(e) ?? 0;
      if (divs.length > want + 1) pool.push(...divs.slice(want));
    }
    for (const o of neighbors) {
      const have = (current.get(o.id) ?? []).filter((d) => !pool.includes(d)).length;
      let need = (desired.get(o.id) ?? 0) - have;
      const give: Division[] = [];
      while (need-- > 0 && pool.length) {
        // 가장 가까운 부대 우선
        pool.sort((a, b) => Math.hypot(a.x - o.cx, a.y - o.cy) - Math.hypot(b.x - o.cx, b.y - o.cy));
        give.push(pool.shift()!);
      }
      if (give.length) this.assignFront(give, o.id);
    }
    if (pool.length && primary) this.assignFront(pool, primary.id);

    // ── 공세 판단 ──
    for (const f of this.fronts) {
      if (f.nation !== n.id) continue;
      const enemy = this.nations[f.enemy];
      let mine = 0;
      for (const d of f.divisions) for (const s of d.soldiers) mine += [1, 2.4, 1.6][s.type] * s.hp / STATS[s.type].hp;
      const enemyTotalBorder = this.borderLen[enemy.id].reduce((a, b) => a + b, 0) || 1;
      const theirs = enemy.strength * (this.borderLen[enemy.id][n.id] / enemyTotalBorder);
      const ratio = mine / (theirs + 1);
      const grace = this.time < DIFFICULTY[this.difficulty].aiGrace;
      const want = !grace && (enemy === primary ? ratio > 1.1 : ratio > 1.7);
      if (f.offensive !== want && (want || ratio < 0.9)) this.setOffensive(f, want);
    }
  }

  /** 육지로 맞닿은 적이 없으면 바다 건너 가장 가까운 적에게 상륙 */
  private aiNaval(n: Nation, myDivs: Division[]) {
    if (this.time < n.navalNext || !myDivs.length) return;
    n.navalNext = this.time + 20;
    const cap = this.cities[n.capital];
    const fromX = cap.owner === n.id ? cap.x : n.cx, fromY = cap.owner === n.id ? cap.y : n.cy;
    let target: Nation | null = null, td = Infinity;
    for (const o of this.nations) {
      if (!o.alive || !this.hostile(n.id, o.id)) continue;
      const d = Math.hypot(o.cx - fromX, o.cy - fromY);
      if (d < td) { td = d; target = o; }
    }
    if (!target) return;
    // 상대 해안 타일 중 내 쪽에서 가장 가까운 곳
    const { W, H, owner } = this;
    const kind = this.map.kind;
    let best = -1, bd = Infinity;
    for (let y = 1; y < H - 1; y += 2) {
      for (let x = 1 + (y & 2 ? 1 : 0); x < W - 1; x += 2) {
        const i = y * W + x;
        if (owner[i] !== target.id) continue;
        if (kind[i - 1] !== 0 && kind[i + 1] !== 0 && kind[i - W] !== 0 && kind[i + W] !== 0) continue;
        const d = Math.hypot(x - fromX, y - fromY);
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best < 0) return;
    const lx = (best % W) + 0.5, ly = ((best / W) | 0) + 0.5;
    const idle = myDivs.filter((d) => !d.front && !d.path && !d.engaged);
    // 본토 방어용으로 1개는 남긴다
    idle.slice(myDivs.length > 2 ? 1 : 0).forEach((d, i) => {
      this.setGoal(d, lx + ((i % 3) - 1) * 4, ly + (Math.floor(i / 3) - 1) * 4, true);
    });
    n.aiTarget = target.id;
  }

  private aiPrimaryTarget(n: Nation, neighbors: Nation[]): Nation | null {
    let best: Nation | null = null, bestScore = -Infinity;
    for (const o of neighbors) {
      // 이미 다른 나라들이 노리는 상대는 덜 노린다 (한 나라 몰매 방지)
      const piling = this.nations.filter((x) => x.alive && x !== n && x.aiTarget === o.id).length;
      const score = ((n.strength + 5) / (o.strength + 5)) / (1 + 0.6 * piling) + this.rng.next() * 0.15;
      if (score > bestScore) { bestScore = score; best = o; }
    }
    return best;
  }

  // ───────────────────────── 종료 ─────────────────────────
  private checkEnd() {
    const alive = this.nations.filter((n) => n.alive);
    const humansAlive = this.nations.some((n) => n.isPlayer && n.alive);
    if (!humansAlive || alive.length <= 1) {
      this.over = true;
      this.winner = this.ranking()[0].id;
    }
  }
}
