// 매칭 대기열 · 방(로비) · 게임 진행
import type { WebSocket } from 'ws';
import { TEACHERS } from '../src/data/teachers';
import { MAPS, mapById } from '../src/games/frontline/map/maps';
import { loadMap } from '../src/games/frontline/map/mapgen';
import { DIFFICULTY, type Difficulty } from '../src/games/frontline/sim/constants';
import { applyCommand } from '../src/games/frontline/sim/commands';
import { pickCommanders } from '../src/games/frontline/sim/flavor';
import { buildCommon, snapFor, type SnapClient } from '../src/games/frontline/sim/netsync';
import { World } from '../src/games/frontline/sim/world';
import type { ClientMsg, GameInit, LobbyState, RoomSettings, ServerMsg } from '../src/net/protocol';

const SLOTS = 8; // 지도마다 수도 8곳
const LOBBY_SECONDS = 45;
const MAX_ROOMS = 20;

let nextId = 1;
const uid = (p: string) => `${p}${(nextId++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

class Conn {
  id = uid('p');
  name = '플레이어';
  room: Room | null = null;
  slot = -1;
  ready = false;
  snap: SnapClient = { me: -1, needFull: true };
  private budget = 40;
  private budgetAt = Date.now();
  constructor(public ws: WebSocket) {}

  send(msg: ServerMsg) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(msg));
  }
  /** 초당 40개 이상 메시지는 무시 */
  allow() {
    const now = Date.now();
    if (now - this.budgetAt > 1000) { this.budget = 40; this.budgetAt = now; }
    return this.budget-- > 0;
  }
}

class Room {
  id = uid('r');
  phase: 'lobby' | 'game' | 'ended' = 'lobby';
  players: Conn[] = [];
  settings: RoomSettings = { difficulty: 'normal', speed: 2, map: 'korea' };
  deadline = Date.now() + LOBBY_SECONDS * 1000;
  world: World | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tick = 0;
  private prevT = 0;
  private prevSeq = 0;

  constructor(private lobby: Lobby, players: Conn[]) {
    for (const p of players) this.add(p);
    this.timer = setInterval(() => this.lobbyTick(), 500);
  }

  get host() { return this.players[0]; }

  add(c: Conn) {
    c.room = this;
    c.slot = -1;
    c.ready = false;
    this.players.push(c);
    // 늦게 들어온 사람에게 시간을 조금 더 준다
    this.deadline = Math.max(this.deadline, Date.now() + 15000);
    this.sendLobby();
  }

  remove(c: Conn) {
    this.players = this.players.filter((p) => p !== c);
    c.room = null;
    if (this.phase === 'game' && this.world) {
      const n = this.world.nations[c.slot];
      if (n && n.alive) {
        n.isPlayer = false; // AI가 대신 지휘
        n.aiNext = this.world.time;
        this.world.pushEvent(`📴 ${n.commanderName} 님의 연결이 끊겨 AI가 ${n.name}을(를) 대신 지휘합니다`, 'info');
      }
      if (!this.players.length) this.close();
    } else if (this.phase === 'lobby') {
      this.sendLobby();
    }
  }

  handle(c: Conn, msg: ClientMsg) {
    if (this.phase === 'lobby') {
      if (msg.t === 'pick') {
        const slot = Number(msg.slot);
        if (slot === -1 || (Number.isInteger(slot) && slot >= 0 && slot < SLOTS && !this.players.some((p) => p !== c && p.slot === slot))) {
          c.slot = slot;
        }
      } else if (msg.t === 'ready') {
        c.ready = !!msg.ready;
      } else if (msg.t === 'settings' && c === this.host) {
        const d = msg.settings?.difficulty;
        if (d && d in DIFFICULTY) this.settings.difficulty = d as Difficulty;
        const sp = Number(msg.settings?.speed);
        if ([1, 2, 3].includes(sp)) this.settings.speed = sp;
        const m = msg.settings?.map;
        if (typeof m === 'string' && MAPS.some((x) => x.id === m)) this.settings.map = m;
      }
      this.sendLobby();
    } else if (this.phase === 'game' && this.world && msg.t === 'cmd' && msg.cmd && typeof msg.cmd === 'object') {
      const notice = applyCommand(this.world, c.slot, msg.cmd);
      if (notice) c.send({ t: 'notice', text: notice });
    }
  }

  private lobbyState(c: Conn): LobbyState {
    return {
      room: this.id,
      you: c.id,
      settings: this.settings,
      startsIn: Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)),
      players: this.players.map((p) => ({ id: p.id, name: p.name, slot: p.slot, ready: p.ready, host: p === this.host })),
    };
  }

  private sendLobby() {
    for (const p of this.players) p.send({ t: 'lobby', lobby: this.lobbyState(p) });
  }

  private lobbyTick() {
    if (this.phase !== 'lobby') return;
    if (this.players.length < 2) {
      // 혼자 남으면 다시 대기열로
      const rest = this.players;
      this.close();
      for (const p of rest) { p.room = null; this.lobby.enqueue(p); }
      return;
    }
    const allReady = this.players.every((p) => p.ready);
    if (allReady || Date.now() >= this.deadline) { this.start().catch((e) => { console.error(e); this.close(); }); return; }
    this.sendLobby();
  }

  private async start() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.phase = 'game';
    const map = await loadMap(mapById(this.settings.map).id);
    if (!this.players.length) { this.close(); return; }
    // 고르지 않은 사람은 남은 자리 중 무작위
    const free = Array.from({ length: SLOTS }, (_, i) => i).filter((i) => !this.players.some((p) => p.slot === i));
    for (const p of this.players) {
      if (p.slot >= 0) continue;
      p.slot = free.splice(Math.floor(Math.random() * free.length), 1)[0];
    }
    const commanders = pickCommanders(TEACHERS);
    const seed = (Math.random() * 2 ** 31) | 0;
    const humans = this.players.map((p) => ({ slot: p.slot, name: p.name }));
    this.world = new World({
      seed, map, playerSlot: humans[0].slot, playerName: humans[0].name, humans,
      difficulty: this.settings.difficulty, commanders,
    });
    this.world.logTiles = true;
    this.world.pushEvent(`🎺 멀티플레이 전쟁 시작! 참가자 ${humans.map((h) => h.name).join(', ')}`, 'player');
    for (const p of this.players) {
      const init: GameInit = {
        seed, mapId: map.def.id, humans, commanderIds: commanders.map((t) => t.id), difficulty: this.settings.difficulty,
        speed: this.settings.speed, you: p.slot,
      };
      p.snap = { me: p.slot, needFull: true };
      p.send({ t: 'start', init });
    }
    this.prevT = -1;
    this.timer = setInterval(() => this.gameTick(), 50);
  }

  private gameTick() {
    const w = this.world!;
    for (let i = 0; i < this.settings.speed && !w.over; i++) w.step();
    if (++this.tick % 2 === 0 || w.over) {
      const common = buildCommon(w, this.prevT, this.prevSeq);
      this.prevT = w.time;
      this.prevSeq = common.seq;
      for (const p of this.players) p.send({ t: 'snap', snap: snapFor(w, common, p.snap) });
    }
    if (w.over) {
      this.phase = 'ended';
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      setTimeout(() => this.close(), 120000);
    }
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.phase = 'ended';
    this.lobby.rooms.delete(this.id);
  }
}

export class Lobby {
  queue: Conn[] = [];
  rooms = new Map<string, Room>();

  stats() {
    let playing = 0;
    for (const r of this.rooms.values()) if (r.phase === 'game') playing += r.players.length;
    return { queued: this.queue.length, rooms: this.rooms.size, playing };
  }

  connect(ws: WebSocket) {
    const c = new Conn(ws);
    ws.on('message', (data) => {
      if (!c.allow()) return;
      let msg: ClientMsg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      this.handle(c, msg);
    });
    ws.on('close', () => this.leave(c));
    ws.on('error', () => this.leave(c));
  }

  private handle(c: Conn, msg: ClientMsg) {
    if (msg.t === 'queue') {
      c.name = String(msg.name ?? '').trim().slice(0, 16) || '플레이어';
      if (c.room && c.room.phase !== 'ended') return;
      if (c.room) c.room.remove(c);
      this.enqueue(c);
    } else if (msg.t === 'leave') {
      this.leave(c);
      this.broadcastQueue();
    } else if (c.room) {
      c.room.handle(c, msg);
    }
  }

  enqueue(c: Conn) {
    const open = [...this.rooms.values()].find((r) => r.phase === 'lobby' && r.players.length < SLOTS);
    if (open) { open.add(c); return; }
    if (!this.queue.includes(c)) this.queue.push(c);
    this.match();
    this.broadcastQueue();
  }

  private match() {
    while (this.queue.length >= 2 && this.rooms.size < MAX_ROOMS) {
      const room = new Room(this, this.queue.splice(0, SLOTS));
      this.rooms.set(room.id, room);
    }
  }

  private broadcastQueue() {
    for (const c of this.queue) c.send({ t: 'queued', count: this.queue.length });
  }

  leave(c: Conn) {
    this.queue = this.queue.filter((x) => x !== c);
    c.room?.remove(c);
    this.broadcastQueue();
  }
}
