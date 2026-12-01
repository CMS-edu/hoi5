// 한반도 전선 — 게임 진입점: 시작 화면, 입력, HUD, 결과 화면.
import './frontline.css';
import type { GameContext, GameModule } from '../../shared/games';
import { TEACHERS, type Teacher } from '../../data/teachers';
import { DIFFICULTY, ECONOMY, STATS, TICK, UNIT_TYPES, UnitType, type Difficulty } from './sim/constants';
import { NATION_COLORS, World, type Division, type Nation } from './sim/world';
import { applyCommand } from './sim/commands';
import { pickCommanders } from './sim/flavor';
import { Mirror } from './sim/netsync';
import { MAPS, mapById } from './map/maps';
import { loadMap, type GameMap } from './map/mapgen';
import { loadHiMap, type HiMap } from './render/terrain';
import { NetClient } from '../../net/client';
import type { GameCommand, GameInit, LobbyState, ServerMsg, Snap } from '../../net/protocol';
import { Renderer, type DrawState } from './render/renderer';

/** 내용이 바뀔 때만 다시 그린다 (누르는 도중 버튼이 바뀌어 탭이 무시되는 것 방지) */
function setHTML(el: HTMLElement, html: string) {
  if ((el as HTMLElement & { _html?: string })._html === html) return;
  (el as HTMLElement & { _html?: string })._html = html;
  el.innerHTML = html;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const UNIT_ICON = ['●', '■', '▲'];

const HTML = `
<div class="fl">
  <canvas class="fl-canvas"></canvas>

  <div class="fl-top hidden">
    <div class="fl-nation"><span class="sw"></span><b class="nm"></b></div>
    <div class="fl-stat fl-econ">💰 <b data-k="money"></b> <small data-k="moneyRate"></small>
      👥 <b data-k="mp"></b> <small data-k="mpRate"></small> <span class="fl-econ-q">ⓘ</span>
      <div class="fl-econ-pop"></div>
    </div>
    <div class="fl-stat" title="영토 비율">🗺️ <b data-k="land"></b></div>
    <div class="fl-stat" title="도시 수 (도시 3개마다 생산 속도 증가)">🏙️ <b data-k="cities"></b></div>
    <div class="fl-stat fl-timer" title="경과 시간 (제한 없음: 모두 정복할 때까지)">⏱ <b data-k="time"></b></div>
    <div class="fl-speed">
      <button data-speed="0" title="일시정지 (Space)">⏸</button>
      <button data-speed="1">1×</button>
      <button data-speed="2">2×</button>
      <button data-speed="3">3×</button>
      <button data-speed="5">5×</button>
      <span class="fl-speed-label"></span>
    </div>
    <button class="fl-tog" data-toggle="side" title="순위 · 전선">📊</button>
    <button class="fl-tog" data-toggle="log" title="소식">📜</button>
    <button class="fl-help-btn" title="조작법">?</button>
  </div>

  <aside class="fl-side hidden">
    <div class="fl-nation-panel hidden"></div>
    <h4>세력 순위 <small>클릭: 외교</small></h4>
    <ol class="fl-rank"></ol>
    <h4>내 전선</h4>
    <div class="fl-fronts"></div>
  </aside>

  <div class="fl-log"></div>
  <div class="fl-banner hidden"></div>
  <div class="fl-spectate">💀 내 나라가 멸망했어요 — 관전 중 (게임이 끝나면 결과가 나와요)</div>
  <div class="fl-toast hidden"></div>
  <div class="fl-tip hidden"></div>
  <div class="fl-proposals"></div>

  <div class="fl-bottom hidden">
    <div class="fl-prod">
      ${UNIT_TYPES.map((t) => `
        <button class="fl-unit" data-unit="${t}">
          <span class="ic">${UNIT_ICON[t]}</span>
          <span class="nm">${STATS[t].name} <kbd>${t + 1}</kbd></span>
          <span class="cost">💰${STATS[t].cost} · 👥${STATS[t].manpower} · ${STATS[t].buildTime}초</span>
        </button>`).join('')}
      <div class="fl-queue"></div>
    </div>
    <div class="fl-sel">
      <div class="fl-sel-info">부대를 선택하세요 (클릭 / 드래그)</div>
      <div class="fl-cmds">
        <button data-cmd="front" title="선택한 부대를 적 세력과의 국경에 배치">🛡️ 전선 배치 <kbd>F</kbd></button>
        <button data-cmd="offense" title="선택한 부대의 전선을 공세/방어로 전환">⚔️ 공세 전환 <kbd>G</kbd></button>
        <button data-cmd="hold" title="제자리 정지 (5초 후 참호 +15%)">✋ 정지 <kbd>H</kbd></button>
        <button data-cmd="all" title="모든 부대 선택">전체 선택 <kbd>Q</kbd></button>
        <button data-cmd="deploy" class="fl-deploy" title="새로 생산된 부대를 어디로 보낼지"><span class="lbl">신규 부대: </span><b></b></button>
        <button data-cmd="rally" title="집결지를 찍으면 그 근처 도시에서 생산되고 집결지로 이동">🚩 집결지 <kbd>R</kbd></button>
        <button data-cmd="auto" class="fl-auto" title="돈이 모이는 대로 자동으로 부대 생산 (보병 위주 + 적 주력의 카운터)">🏭 자동 생산: <b></b></button>
      </div>
    </div>
  </div>

  <div class="fl-overlay fl-start">
    <div class="fl-panel">
      <div class="fl-kicker">실시간 국가 운영 전략</div>
      <h1>🗺️ 한반도 전선</h1>
      <p class="fl-desc">당신은 <b>학생회</b>! 8곳 중 시작 지역을 골라 <b>모든 나라를 정복</b>하세요 (시간 제한 없음). 나머지 7개 나라는 <b>교과</b>이고, 각 교과 선생님이 지휘관입니다.</p>
      <h3>지도</h3>
      <div class="fl-maps"></div>
      <h3>시작 지역</h3>
      <div class="fl-slots"><p class="fl-empty">지도를 불러오는 중…</p></div>
      <h3>난이도</h3>
      <div class="fl-diff">
        ${(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => `<button data-diff="${d}">${DIFFICULTY[d].label}</button>`).join('')}
      </div>
      <div class="fl-rps">
        <b>상성</b> <span>■ 기갑</span> → <span>● 보병</span> → <span>▲ 포병</span> → <span>■ 기갑</span>
        <small>화살표 방향이 유리 (피해 1.75~2배)</small>
      </div>
      <button class="primary fl-go">⚔️ 혼자 하기 (AI 7개국)</button>
      <button class="fl-online">👥 온라인 멀티플레이</button>
      <button class="ghost fl-reroll">🎲 교과 · 지휘관 다시 뽑기</button>
    </div>
  </div>

  <div class="fl-overlay fl-result hidden"><div class="fl-panel"></div></div>


  <div class="fl-overlay fl-multi hidden"><div class="fl-panel"></div></div>

  <div class="fl-overlay fl-help hidden"><div class="fl-panel">
    <h2>조작법</h2>
    <table>
      <tr><td>좌클릭 / 드래그</td><td>부대 선택 (Shift: 추가 선택)</td></tr>
      <tr><td>우클릭</td><td>선택한 부대 이동 (가는 길에 적을 만나면 교전)</td></tr>
      <tr><td>F → 적 영토 클릭</td><td>그 세력과의 국경에 선택 부대를 <b>전선</b>으로 고르게 배치</td></tr>
      <tr><td>G</td><td>전선 공세 ↔ 방어 전환 (공세: 국경 너머로 진격)</td></tr>
      <tr><td>H</td><td>정지 · 참호 (5초 뒤 방어 +15%)</td></tr>
      <tr><td>Q</td><td>모든 부대 선택</td></tr>
      <tr><td>마우스 올리기</td><td>나라 · 지휘관 · 도시 · 부대 정보</td></tr>
      <tr><td>순위표 클릭 / 빈 땅 클릭</td><td>외교 창: 동맹 제안 · 파기</td></tr>
      <tr><td>1 · 2 · 3</td><td>보병 · 기갑 · 포병 생산</td></tr>
      <tr><td>휠 / WASD · 방향키 / 가운데 버튼 드래그</td><td>확대·축소 / 화면 이동</td></tr>
      <tr><td>📱 탭</td><td>부대 선택(여러 개 탭하면 추가) · 선택한 상태로 지도를 탭하면 이동 · 빈 곳 탭은 정보</td></tr>
      <tr><td>📱 드래그 / 핀치</td><td>화면 이동 / 확대·축소</td></tr>
      <tr><td>📱 길게 누른 뒤 드래그</td><td>박스로 여러 부대 선택</td></tr>
      <tr><td>R → 지도 클릭</td><td>🚩 집결지 설정 (신규 부대가 그곳으로)</td></tr>
      <tr><td>바다 우클릭</td><td>상륙 작전</td></tr>
      <tr><td>Space</td><td>일시정지</td></tr>
    </table>
    <h3>규칙</h3>
    <ul>
      <li>병사가 있는 곳 주변의 적 땅이 조금씩 내 땅이 됩니다. 적 병사가 버티고 있으면 잘 밀리지 않아요.</li>
      <li>도시는 <b>포위</b>해야 점령됩니다: 아군 수비 병력 없이 적만 주변에 있으면 수비대 게이지가 줄고, 0이 되면 함락. 도시는 주변 적에게 방어 사격을 합니다.</li>
      <li><b>수도를 함락하면 그 세력은 멸망</b>하고 영토를 흡수합니다.</li>
      <li>도시와 연결이 끊긴 땅(포위)의 부대는 공격력 −30%, 보충 불가.</li>
      <li>산지: 이동 느림, 방어 +30% · 강: 이동 느림, 강 위에서 공격 −25%.</li>
      <li><b>동맹</b>: 동맹끼리는 싸우지 않고 땅도 빼앗지 않습니다. 언제든 파기할 수 있지만, 파기하면 45초간 재동맹 불가 + 상대가 원한을 품어요. AI도 강해지면 배신합니다!</li>
      <li><b>상륙</b>: 바다를 우클릭하면 상륙정으로 바다를 건너요. 바다 위에서는 사격 불가 · 받는 피해 1.5배. 적 해안에 닿으면 내 땅과 떨어져 있어도 교두보를 점령합니다.</li>
      <li><b>자동 생산</b>(기본 켜짐): 돈이 모이는 대로 보병 위주로, 적 주력 병종의 카운터를 섞어 생산해요. 직접 고르고 싶으면 "🏭 자동 생산" 버튼으로 끄세요.</li>
      <li><b>자동 전선 배치</b>: 시작 부대와 새 부대는 적과 맞닿은 국경 중 가장 얇은 곳으로 갑니다. 직접 이동·정지 명령을 내린 부대는 자동 배치에서 빠져요 (F로 다시 전선 배치).</li>
      <li><b>생산</b>: 새 부대는 보급이 닿는 내 도시 중 목적지(가장 얇은 전선 또는 🚩집결지)에서 가장 가까운 도시에서 나옵니다. 하단의 "신규 부대" 버튼으로 전선 보강 / 집결지 / 대기를 고르세요.</li>
      <li><b>지도</b>: 한반도 · 동아시아 · 유럽 · 세계. 큰 지도에서는 섬이나 다른 대륙으로 가려면 상륙해야 해요 (자동 배치 중이면 알아서 상륙 작전을 해요).</li>
      <li>시간 제한 없음 — <b>마지막 한 나라</b>가 남으면 끝. 빨리 통일할수록 보너스 점수.</li>
      <li><b>시작 보너스 ★</b>: 이웃이 많거나 영토가 작은 나라는 ★마다 부대 3개 · 💰200 · 인력 25 · 수입 +15% · 수도 수비대 +40%를 더 받고 시작해요. 처음부터 너무 큰 나라(▼)는 반대로 수입·수비대가 줄어요.</li>
      <li><b>대국 페널티</b>: 영토가 한반도의 20%를 넘으면 영토 수입이 점점 줄어요 (최저 50%). 혼자 독주하기 어려워요.</li>
      <li><b>공세</b>를 켜면 전선 근처 적 도시(수도 우선)를 목표로 잡아 절반은 도시를 포위하고 절반은 전선을 밀어요. 목표는 지도에 🎯 과녁으로 보여요.</li>
    </ul>
    <h3>💰 돈 버는 법</h3>
    <ul>
      <li>영토 <b>1,000칸당 초당 💰${ECONOMY.moneyPerTile * 1000}</b> · 도시 <b>1곳당 초당 💰${ECONOMY.moneyPerCity}</b> · 수도 보유 <b>초당 💰${ECONOMY.moneyCapital}</b></li>
      <li>도시를 점령하면 한 번에 <b>💰${ECONOMY.cityPlunder} 약탈</b>, 나라를 멸망시키면 그 나라 돈의 절반을 가져와요.</li>
      <li>인력: 영토 1,000칸당 ${ECONOMY.manpowerPerTile * 1000} · 도시당 ${ECONOMY.manpowerPerCity} · 수도 ${ECONOMY.manpowerCapital} (초당)</li>
      <li>돈은 부대 생산과 병사 보충(병사 1명당 비용의 60%)에 쓰여요. 상단 💰 위에 마우스를 올리면 내역이 보여요.</li>
    </ul>
    <button class="primary fl-help-close">닫기</button>
  </div></div>
</div>`;

class Game {
  private el: HTMLElement;
  private world!: World;
  private renderer!: Renderer;
  private commanders: Teacher[] = [];
  private focusNation = -1;
  private rallyMode = false;
  /** 'local' = 혼자 하기(브라우저에서 시뮬레이션), 'remote' = 멀티(서버 시뮬레이션) */
  private mode: 'local' | 'remote' = 'local';
  private net: NetClient | null = null;
  private mirror: Mirror | null = null;
  private lobby: LobbyState | null = null;
  private mapId = 'korea';
  private map!: GameMap;
  private hi!: HiMap;
  private loading = false;
  private pendingSnaps: Snap[] = [];
  private slot = 1; // 기본: 대전 (우리 학교!)
  private diff: Difficulty = 'normal';
  private started = false;
  private speed = 1;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private hudT = 0;
  private eventsSeen = 0;
  private submitted = false;
  private draw: DrawState = { selected: new Set(), box: null, frontMode: false, hoverNation: -1, moveMarker: null };
  private keys = new Set<string>();
  private drag: { x: number; y: number; mode: 'box' | 'pan'; cx: number; cy: number } | null = null;
  private cleanups: Array<() => void> = [];

  constructor(private ctx: GameContext) {
    ctx.root.innerHTML = HTML;
    this.el = ctx.root.querySelector('.fl')!;
    this.shuffleLeaders();
    this.bindUI();
    this.renderMaps();
    this.init().catch((e) => {
      console.error(e);
      this.$('.fl-slots').innerHTML = '<p class="fl-empty">지도를 불러오지 못했어요. 새로고침해 주세요.</p>';
    });
  }

  private async init() {
    await this.useMap(this.mapId);
    this.newWorld();
    this.renderer = new Renderer(this.world, this.$('.fl-canvas'), this.hi);
    this.renderer.resize();
    this.renderer.fit();
    this.bindInput();
    this.renderStart();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** 지도 데이터 + 고해상도 레이어를 불러온다 (한 번 불러온 지도는 캐시) */
  private async useMap(id: string) {
    const map = await loadMap(id);
    const hi = await loadHiMap(map);
    this.map = map;
    this.hi = hi;
    this.mapId = map.def.id;
  }

  private renderMaps() {
    this.$('.fl-maps').innerHTML = MAPS.map((m) => `
      <button class="fl-map ${m.id === this.mapId ? 'on' : ''}" data-map="${m.id}" title="${esc(m.desc)}">
        <span class="em">${m.emoji}</span><span>${esc(m.name)}</span>
      </button>`).join('');
  }

  private async selectMap(id: string) {
    if (this.started || this.loading || id === this.mapId || !this.renderer) return;
    this.loading = true;
    this.mapId = id;
    this.renderMaps();
    this.$('.fl-slots').innerHTML = '<p class="fl-empty">지도를 불러오는 중…</p>';
    try {
      await this.useMap(id);
      this.newWorld();
      this.renderer.fit();
      this.renderStart();
    } finally {
      this.loading = false;
    }
  }

  private $<T extends HTMLElement>(sel: string) { return this.el.querySelector(sel) as T; }

  private shuffleLeaders() {
    this.commanders = pickCommanders(TEACHERS);
  }

  private newWorld() {
    this.world = new World({
      seed: (Math.random() * 2 ** 31) | 0,
      map: this.map,
      playerSlot: this.slot,
      playerName: this.ctx.user.nickname,
      difficulty: this.diff,
      commanders: this.commanders,
    });
    this.renderer?.setWorld(this.world, this.hi);
    this.eventsSeen = 0;
    this.focusNation = -1;
    this.draw.selected.clear();
    if (this.el) { this.$('.fl-proposals').innerHTML = ''; this.$('.fl-proposals').dataset.key = ''; this.$('.fl-nation-panel').classList.add('hidden'); }
  }

  // ───────────── 시작 화면 ─────────────
  private renderStart() {
    const w = this.world;
    this.$('.fl-slots').innerHTML = w.nations.map((n) => `
      <button class="fl-slot ${n.id === this.slot ? 'on' : ''}" data-slot="${n.id}">
        <span class="sw" style="background:${n.css}"></span>
        <span class="cap">${esc(w.cities[n.capital].name)}</span>
        <span class="who">${n.isPlayer ? '👉 학생회 (나)' : `${esc(n.name)} · ${esc(n.commanderName)}`}</span>
        <span class="size">${((n.tiles / w.map.landCount) * 100).toFixed(0)}% · ${this.neighborTag(n.id)}${n.bonus > 0 ? ` · <b class="ok">보너스 ${'★'.repeat(n.bonus)}</b>` : n.bonus < 0 ? ' · <b class="warn">대국 ▼</b>' : ''}</span>
      </button>`).join('');
    this.el.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((b) => b.classList.toggle('on', b.dataset.diff === this.diff));
  }

  /** 맞닿은 나라 수 → 난이도 힌트 */
  private neighborTag(id: number) {
    const k = this.world.nations.filter((o) => o.id !== id && this.world.borderLen[id][o.id] > 4).length;
    return `이웃 ${k}`;
  }

  private chooseSlot(slot: number) {
    if (this.started || slot === this.slot) return;
    this.slot = slot;
    this.newWorld();
    this.renderStart();
  }

  private startGame() {
    this.started = true;
    this.el.classList.add('fl-started');
    this.$('.fl-start').classList.add('hidden');
    for (const s of ['.fl-top', '.fl-side', '.fl-bottom']) this.$(s).classList.remove('hidden');
    const cap = this.world.cities[this.world.player.capital];
    this.renderer.focus(cap.x, cap.y, Math.max(this.renderer.cam.zoom * 2.2, 2.4));
    this.world.pushEvent(`🎺 전쟁 시작! ${this.world.player.name}의 수도는 ${cap.name}입니다.`, 'player');
    this.setSpeed(1);
  }

  // ───────────── UI 바인딩 ─────────────
  private bindUI() {
    const side = this.$('.fl-side');
    side.addEventListener('pointerdown', () => { this.pressing = true; });
    window.addEventListener('pointerup', () => { this.pressing = false; });
    window.addEventListener('pointercancel', () => { this.pressing = false; });
    this.el.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-nation]');
      if (li && this.started) { this.openNation(Number(li.dataset.nation)); return; }
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.dataset.diplo) { this.diplomacy(t.dataset.diplo, Number(t.dataset.target)); return; }
      if (t.dataset.answer) { this.exec({ c: 'answer', from: Number(t.dataset.from), accept: t.dataset.answer === 'yes' }); return; }
      if (t.dataset.mp) { this.multiAction(t.dataset.mp, t.dataset); return; }
      if (t.dataset.toggle) { this.el.classList.toggle(`${t.dataset.toggle}-open`); return; }
      if (t.dataset.slot) this.chooseSlot(Number(t.dataset.slot));
      else if (t.dataset.diff) { this.diff = t.dataset.diff as Difficulty; this.newWorld(); this.renderStart(); }
      else if (t.dataset.map) this.selectMap(t.dataset.map);
      else if (t.classList.contains('fl-go')) { if (this.renderer && !this.loading) this.startGame(); }
      else if (t.classList.contains('fl-online')) this.openMulti();
      else if (t.classList.contains('fl-reroll')) { this.shuffleLeaders(); this.newWorld(); this.renderStart(); }
      else if (t.dataset.speed) this.setSpeed(Number(t.dataset.speed));
      else if (t.dataset.unit) this.produce(Number(t.dataset.unit) as UnitType);
      else if (t.dataset.cmd) this.command(t.dataset.cmd);
      else if (t.dataset.frontToggle) this.toggleFrontById(Number(t.dataset.frontToggle));
      else if (t.dataset.frontSelect) this.selectFront(Number(t.dataset.frontSelect));
      else if (t.classList.contains('fl-help-btn')) this.$('.fl-help').classList.remove('hidden');
      else if (t.classList.contains('fl-help-close')) this.$('.fl-help').classList.add('hidden');
      else if (t.dataset.result === 'again') this.restart();
      else if (t.dataset.result === 'hub') this.ctx.exit();
    });
  }

  /** 명령 실행: 혼자 하기는 바로 적용, 멀티는 서버로 전송 */
  private exec(cmd: GameCommand) {
    if (!this.started || this.world.over) return;
    if (this.mode === 'remote') { this.net?.send({ t: 'cmd', cmd }); return; }
    const notice = applyCommand(this.world, this.world.playerId, cmd);
    if (notice) this.flashBanner(notice, 2500);
    this.updateHud();
  }

  private ids(divs: Division[]) { return divs.map((d) => d.id); }

  private setSpeed(s: number) {
    if (this.mode === 'remote') return;
    this.speed = s;
    this.el.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === s));
  }

  private produce(t: UnitType) {
    this.exec({ c: 'enqueue', unit: t });
  }

  private selectedList() { return [...this.draw.selected].filter((d) => d.alive); }

  private command(cmd: string) {
    if (!this.started || this.world.over) return;
    const sel = this.selectedList();
    if (cmd === 'deploy') {
      const order = ['front', 'rally', 'hold'] as const;
      const p = this.world.player;
      const next = order[(order.indexOf(p.deployMode) + 1) % 3];
      if (next === 'rally' && !p.rally) { this.rallyMode = true; this.flashBanner('🚩 집결지를 지도에서 클릭하세요'); }
      if (this.mode === 'remote') p.deployMode = next; // 화면에 바로 반영
      this.exec({ c: 'deploy', mode: next });
      return;
    }
    if (cmd === 'auto') {
      const p = this.world.player;
      if (this.mode === 'remote') p.autoProduce = !p.autoProduce; // 화면에 바로 반영
      this.exec({ c: 'auto', on: this.mode === 'remote' ? p.autoProduce : !p.autoProduce });
      this.updateHud();
      return;
    }
    if (cmd === 'rally') {
      this.rallyMode = true;
      this.draw.frontMode = false;
      this.flashBanner('🚩 집결지를 지도에서 클릭하세요 (Esc 취소)', 4000);
      return;
    }
    if (cmd === 'clear') {
      this.draw.frontMode = false; this.rallyMode = false; this.draw.selected.clear();
      this.$('.fl-help').classList.add('hidden'); this.$('.fl-banner').classList.add('hidden');
      this.updateHud();
      return;
    }
    if (cmd === 'all') {
      this.draw.selected = new Set(this.world.divisionsOf(this.world.playerId));
    } else if (cmd === 'front') {
      if (!sel.length) return this.flashBanner('먼저 부대를 선택하세요');
      this.draw.frontMode = true;
    } else if (cmd === 'hold') {
      this.exec({ c: 'hold', divs: this.ids(sel) });
    } else if (cmd === 'offense') {
      const fronts = new Set(sel.map((d) => d.front).filter((f) => f));
      if (!fronts.size) return this.flashBanner('선택한 부대 중 전선에 배치된 부대가 없어요 (F로 전선 배치)');
      const on = ![...fronts].every((f) => f!.offensive);
      for (const f of fronts) this.exec({ c: 'offense', front: f!.id, on });
      this.flashBanner(on ? '⚔️ 공세 개시!' : '🛡️ 방어 태세');
    }
  }

  private toggleFrontById(id: number) {
    const f = this.world.fronts.find((x) => x.id === id);
    if (f) this.exec({ c: 'offense', front: f.id, on: !f.offensive });
  }

  private selectFront(id: number) {
    const f = this.world.fronts.find((x) => x.id === id);
    if (f) this.draw.selected = new Set(f.divisions);
  }

  private flashBanner(text: string, ms = 1800) {
    const b = this.$('.fl-banner');
    b.textContent = text;
    b.classList.remove('hidden');
    clearTimeout((b as unknown as { _t: number })._t);
    (b as unknown as { _t: number })._t = window.setTimeout(() => b.classList.add('hidden'), ms);
  }

  // ───────────── 입력 ─────────────
  private on<K extends keyof WindowEventMap>(target: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) {
    target.addEventListener(type, fn as EventListener, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
  }

  private bindInput() {
    const canvas = this.renderer.canvas;
    const pos = (e: MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    this.on(window, 'resize', () => this.renderer.resize());
    this.on(canvas, 'contextmenu', (e) => e.preventDefault());
    this.on(canvas, 'wheel', (e) => {
      e.preventDefault();
      const [x, y] = pos(e);
      this.renderer.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });

    this.on(canvas, 'mousedown', (e) => {
      const [x, y] = pos(e);
      if (e.button === 1 || (e.button === 0 && !this.started)) {
        this.drag = { x, y, mode: 'pan', cx: this.renderer.cam.x, cy: this.renderer.cam.y };
        e.preventDefault();
      } else if (e.button === 0) {
        this.drag = { x, y, mode: 'box', cx: 0, cy: 0 };
      } else if (e.button === 2 && this.started && !this.world.over) {
        this.draw.frontMode = false;
        const sel = this.selectedList();
        if (!sel.length) return;
        const [wx, wy] = this.renderer.toWorld(x, y);
        this.exec({ c: 'move', divs: this.ids(sel), x: wx, y: wy });
        this.draw.moveMarker = { x: wx, y: wy, t: this.world.time };
      }
    });
    this.on(canvas, 'mousemove', (e) => { if (!this.drag) this.updateTip(e); });
    this.on(canvas, 'mouseleave', () => this.$('.fl-tip').classList.add('hidden'));
    this.on(window, 'mousemove', (e) => {
      if (!this.drag) return;
      const [x, y] = pos(e);
      if (this.drag.mode === 'pan') {
        const z = this.renderer.cam.zoom;
        this.renderer.cam.x = this.drag.cx - (x - this.drag.x) / z;
        this.renderer.cam.y = this.drag.cy - (y - this.drag.y) / z;
      } else if (Math.hypot(x - this.drag.x, y - this.drag.y) > 5) {
        this.draw.box = { x0: this.drag.x, y0: this.drag.y, x1: x, y1: y };
      }
    });
    this.on(window, 'mouseup', (e) => {
      const drag = this.drag;
      this.drag = null;
      if (!drag) return;
      const [x, y] = pos(e);
      if (drag.mode === 'pan') {
        // 시작 화면: 짧게 클릭하면 그 지역 선택
        if (!this.started && Math.hypot(x - drag.x, y - drag.y) < 5) {
          const [wx, wy] = this.renderer.toWorld(x, y);
          const o = this.ownerAt(wx, wy);
          if (o >= 0) this.chooseSlot(o);
        }
        return;
      }
      const box = this.draw.box;
      this.draw.box = null;
      this.clickAt(x, y, box, e.shiftKey);
    });
    this.bindTouch(canvas, pos);

    this.on(window, 'keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (!this.started) return;
      if (k === ' ') { e.preventDefault(); if (this.mode === 'local') this.setSpeed(this.speed === 0 ? 1 : 0); }
      else if (k === '1' || k === '2' || k === '3') this.produce((Number(k) - 1) as UnitType);
      else if (k === 'f') this.command('front');
      else if (k === 'g') this.command('offense');
      else if (k === 'h') this.command('hold');
      else if (k === 'q') this.command('all');
      else if (k === 'r') this.command('rally');
      else if (k === 'escape') this.command('clear');
      else if (k === '+' || k === '=') this.setSpeed(Math.min(5, this.speed + 1));
      else if (k === '-') this.setSpeed(Math.max(0, this.speed - 1));
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    this.on(window, 'keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    this.on(window, 'blur', () => this.keys.clear());
  }

  /** 클릭(또는 탭) 한 번 처리: 집결지/전선 지정 모드, 아니면 선택 */
  private clickAt(x: number, y: number, box: DrawState['box'], shift: boolean) {
    if (!this.started || this.world.over) return;
    if (this.rallyMode && !box) {
      this.rallyMode = false;
      const [wx, wy] = this.renderer.toWorld(x, y);
      if (this.mode === 'remote' && this.world.nav.passable(wx, wy)) {
        this.world.player.rally = { x: wx, y: wy }; this.world.player.deployMode = 'rally';
        this.flashBanner('🚩 집결지 설정 — 새 부대가 근처 도시에서 생산되어 이곳으로 이동해요');
      }
      this.exec({ c: 'rally', x: wx, y: wy });
      return;
    }
    if (this.draw.frontMode && !box) {
      this.draw.frontMode = false;
      const [wx, wy] = this.renderer.toWorld(x, y);
      const enemy = this.ownerAt(wx, wy);
      if (enemy < 0 || enemy === this.world.playerId) return this.flashBanner('적 세력의 영토를 클릭해야 해요');
      this.exec({ c: 'front', divs: this.ids(this.selectedList()), enemy });
      return;
    }
    this.select(shift, box, x, y);
  }

  // ───────────── 터치 (휴대폰 · 태블릿) ─────────────
  // 탭: 부대 선택 / 선택된 부대가 있으면 그곳으로 이동 · 한 손가락 드래그: 화면 이동
  // 길게 누른 뒤 드래그: 박스 선택 · 두 손가락: 확대/축소
  private bindTouch(canvas: HTMLCanvasElement, pos: (e: MouseEvent) => [number, number]) {
    const pts = new Map<number, [number, number]>();
    let t: {
      sx: number; sy: number; camX: number; camY: number; moved: boolean; long: boolean; timer: number;
      pinch: { d0: number; z0: number; wx: number; wy: number } | null;
    } | null = null;
    const R = this.renderer;
    const startPinch = () => {
      const [a, b] = [...pts.values()];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const [wx, wy] = R.toWorld(mx, my);
      return { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z0: R.cam.zoom, wx, wy };
    };
    this.on(canvas, 'pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault(); // 호환 마우스 이벤트 막기
      canvas.setPointerCapture(e.pointerId);
      const p = pos(e);
      pts.set(e.pointerId, p);
      if (pts.size === 1) {
        t = { sx: p[0], sy: p[1], camX: R.cam.x, camY: R.cam.y, moved: false, long: false, pinch: null, timer: 0 };
        const tt = t;
        tt.timer = window.setTimeout(() => {
          if (!tt.moved && this.started && pts.size === 1) {
            tt.long = true;
            this.draw.box = { x0: tt.sx, y0: tt.sy, x1: tt.sx, y1: tt.sy };
            navigator.vibrate?.(15);
          }
        }, 380);
      } else if (pts.size === 2 && t) {
        clearTimeout(t.timer);
        t.moved = true; t.long = false;
        this.draw.box = null;
        t.pinch = startPinch();
      }
    });
    this.on(canvas, 'pointermove', (e) => {
      if (e.pointerType === 'mouse' || !pts.has(e.pointerId) || !t) return;
      const p = pos(e);
      pts.set(e.pointerId, p);
      if (pts.size >= 2 && t.pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        R.cam.zoom = Math.max(0.6, Math.min(40, t.pinch.z0 * (d / t.pinch.d0)));
        R.cam.x = t.pinch.wx - mx / R.cam.zoom;
        R.cam.y = t.pinch.wy - my / R.cam.zoom;
        return;
      }
      if (t.long && this.draw.box) { this.draw.box.x1 = p[0]; this.draw.box.y1 = p[1]; return; }
      if (!t.moved && Math.hypot(p[0] - t.sx, p[1] - t.sy) > 9) { t.moved = true; clearTimeout(t.timer); }
      if (t.moved) {
        R.cam.x = t.camX - (p[0] - t.sx) / R.cam.zoom;
        R.cam.y = t.camY - (p[1] - t.sy) / R.cam.zoom;
      }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || !pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId)!;
      pts.delete(e.pointerId);
      if (!t) return;
      if (pts.size === 1) {
        // 두 손가락 → 한 손가락: 남은 손가락 기준으로 이어서 이동
        const [q] = [...pts.values()];
        t.sx = q[0]; t.sy = q[1]; t.camX = R.cam.x; t.camY = R.cam.y; t.pinch = null;
        return;
      }
      if (pts.size > 0) return;
      clearTimeout(t.timer);
      const done = t;
      t = null;
      if (e.type === 'pointercancel') { this.draw.box = null; return; }
      if (done.long) {
        const box = this.draw.box;
        this.draw.box = null;
        if (box && Math.hypot(box.x1 - box.x0, box.y1 - box.y0) > 12) this.clickAt(p[0], p[1], box, true);
        return;
      }
      if (!done.moved) this.tap(p[0], p[1], e);
    };
    this.on(canvas, 'pointerup', end);
    this.on(canvas, 'pointercancel', end);
  }

  private ownDivisionAt(sx: number, sy: number): Division | null {
    const me = this.world.playerId;
    const [wx, wy] = this.renderer.toWorld(sx, sy);
    const r = Math.max(3, 22 / this.renderer.cam.zoom);
    let best: Division | null = null, bd = r;
    for (const s of this.world.soldiers) {
      if (s.nation !== me) continue;
      const d = Math.hypot(s.x - wx, s.y - wy);
      if (d < bd) { bd = d; best = s.div; }
    }
    return best;
  }

  private tap(x: number, y: number, e: PointerEvent) {
    if (!this.started) {
      const [wx, wy] = this.renderer.toWorld(x, y);
      const o = this.ownerAt(wx, wy);
      if (o >= 0) this.chooseSlot(o);
      return;
    }
    if (this.world.over) return;
    if (this.rallyMode || this.draw.frontMode) { this.clickAt(x, y, null, false); return; }
    const hit = this.ownDivisionAt(x, y);
    if (hit) {
      // 탭할 때마다 선택에 추가/제거 (여러 부대 선택)
      if (this.draw.selected.has(hit)) this.draw.selected.delete(hit); else this.draw.selected.add(hit);
      this.updateHud();
      return;
    }
    const sel = this.selectedList();
    if (sel.length) {
      const [wx, wy] = this.renderer.toWorld(x, y);
      this.exec({ c: 'move', divs: this.ids(sel), x: wx, y: wy });
      this.draw.moveMarker = { x: wx, y: wy, t: this.world.time };
      return;
    }
    // 아무것도 선택 안 했으면 정보 보기 (툴팁 + 외교 창)
    this.updateTip(e);
    const tip = this.$('.fl-tip');
    clearTimeout((tip as unknown as { _t: number })._t);
    (tip as unknown as { _t: number })._t = window.setTimeout(() => tip.classList.add('hidden'), 2500);
    this.clickAt(x, y, null, false);
    // 외교 창이 열렸으면 같은 내용의 툴팁은 숨긴다
    if (this.focusNation >= 0) tip.classList.add('hidden');
  }

  private ownerAt(wx: number, wy: number) {
    const x = wx | 0, y = wy | 0;
    if (x < 0 || y < 0 || x >= this.world.W || y >= this.world.H) return -1;
    return this.world.owner[y * this.world.W + x];
  }

  private select(add: boolean, box: DrawState['box'], sx: number, sy: number) {
    const me = this.world.playerId;
    const next = add ? new Set(this.draw.selected) : new Set<Division>();
    if (box) {
      const [ax, ay] = this.renderer.toWorld(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1));
      const [bx, by] = this.renderer.toWorld(Math.max(box.x0, box.x1), Math.max(box.y0, box.y1));
      for (const d of this.world.divisions) {
        if (d.nation !== me) continue;
        if (d.soldiers.some((s) => s.x >= ax && s.x <= bx && s.y >= ay && s.y <= by)) next.add(d);
      }
    } else {
      const [wx, wy] = this.renderer.toWorld(sx, sy);
      const r = Math.max(2.5, 12 / this.renderer.cam.zoom);
      let best: Division | null = null, bd = r;
      for (const s of this.world.soldiers) {
        if (s.nation !== me) continue;
        const d = Math.hypot(s.x - wx, s.y - wy);
        if (d < bd) { bd = d; best = s.div; }
      }
      // 배지 클릭
      if (!best && this.renderer.cam.zoom >= 2.2) {
        for (const d of this.world.divisions) {
          if (d.nation !== me) continue;
          const [bx, by] = this.renderer.toScreen(d.cx, d.cy);
          const byy = by - Math.max(14, this.renderer.cam.zoom * 5);
          if (Math.abs(sx - bx) < 18 && Math.abs(sy - byy) < 9) { best = d; break; }
        }
      }
      if (best) { if (add && next.has(best)) next.delete(best); else next.add(best); }
      else {
        const o = this.ownerAt(wx, wy);
        if (o >= 0 && o !== me) this.openNation(o);
      }
    }
    this.draw.selected = next;
  }

  // ───────────── 루프 ─────────────
  private frame = (now: number) => {
    const real = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    // 키보드 이동
    const pan = (600 / this.renderer.cam.zoom) * real;
    const k = this.keys;
    if (k.has('w') || k.has('arrowup')) this.renderer.cam.y -= pan;
    if (k.has('s') || k.has('arrowdown')) this.renderer.cam.y += pan;
    if (k.has('a') || k.has('arrowleft')) this.renderer.cam.x -= pan;
    if (k.has('d') || k.has('arrowright')) this.renderer.cam.x += pan;

    if (this.started && this.mode === 'remote') {
      this.mirror?.interpolate(this.world, now);
      for (const d of this.draw.selected) if (!d.alive) this.draw.selected.delete(d);
    } else if (this.started && !this.world.over) {
      this.acc += real * this.speed;
      let steps = 0;
      while (this.acc >= TICK && steps < 8) { this.world.step(); this.acc -= TICK; steps++; }
      if (steps === 8) this.acc = 0;
      for (const d of this.draw.selected) if (!d.alive) this.draw.selected.delete(d);
    }
    this.renderer.draw(this.draw);

    this.hudT -= real;
    if (this.started && this.hudT <= 0) { this.hudT = 0.2; this.updateHud(); }
    if (this.started && this.world.over && !this.submitted) this.showResult();
    this.raf = requestAnimationFrame(this.frame);
  };

  // ───────────── 툴팁 · 외교 ─────────────
  private relation(n: Nation) {
    const w = this.world;
    if (n.id === w.playerId) return '<span class="rel me">나</span>';
    if (!n.alive) return '<span class="rel dead">멸망</span>';
    return w.allied[w.playerId][n.id] ? '<span class="rel ally">🤝 동맹</span>' : '<span class="rel war">⚔️ 전쟁</span>';
  }

  private commanderLine(n: Nation) {
    return n.commander
      ? `지휘관 <b>${esc(n.commander.name)}</b> 선생님 <small>(${esc(n.commander.subject)})</small>`
      : `지휘관 <b>${esc(n.commanderName)}</b> <small>(학생회장 · ${n.id === this.world.playerId ? '나' : '👤 플레이어'})</small>`;
  }

  private nationStats(n: Nation) {
    const w = this.world;
    const men = n.typeCounts[0] + n.typeCounts[1] + n.typeCounts[2];
    return `수도 ${esc(w.cities[n.capital].name)} · 영토 ${((n.tiles / w.map.landCount) * 100).toFixed(1)}% · 도시 ${n.cities} · 병력 ${men}`;
  }

  private updateTip(e: MouseEvent) {
    const tip = this.$('.fl-tip');
    if (!this.started) { tip.classList.add('hidden'); return; }
    const r = this.renderer.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [wx, wy] = this.renderer.toWorld(sx, sy);
    const w = this.world;
    const pick = Math.max(2, 8 / this.renderer.cam.zoom);
    let html = '';
    // 도시
    const city = w.cities.find((c) => Math.hypot(c.x - wx, c.y - wy) < Math.max(2.5, 10 / this.renderer.cam.zoom));
    // 병사
    let sol = null as (typeof w.soldiers)[number] | null, bd = pick;
    for (const s of w.soldiers) { const d = Math.hypot(s.x - wx, s.y - wy); if (d < bd) { bd = d; sol = s; } }
    if (city && city.owner >= 0) {
      const n = w.nations[city.owner];
      const cap = n.capital === city.id;
      html = `<div class="h"><span class="sw" style="background:${n.css}"></span>${cap ? '★ ' : ''}${esc(city.name)}${cap ? ' <small>(수도)</small>' : ''}</div>
        <div>${esc(n.name)} ${this.relation(n)}</div>
        <div>${this.commanderLine(n)}</div>
        <div>수비대 ${Math.ceil(city.garrison)} / ${city.maxGarrison}${city.siegeBy >= 0 ? ` · <b class="warn">${esc(w.nations[city.siegeBy].name)}이(가) 포위 중!</b>` : ''}</div>`;
    } else if (sol) {
      const n = w.nations[sol.nation], d = sol.div;
      html = `<div class="h"><span class="sw" style="background:${n.css}"></span>${esc(n.name)} ${STATS[d.type].name} ${this.relation(n)}</div>
        <div>${this.commanderLine(n)}</div>
        <div>병력 ${d.soldiers.length} / ${STATS[d.type].divisionSize}${d.engaged ? ' · <b class="warn">교전 중</b>' : ''}${d.front ? ` · ${esc(w.nations[d.front.enemy].name)} 방면 ${d.front.offensive ? '공세' : '방어'}` : ''}</div>`;
    } else {
      const o = this.ownerAt(wx, wy);
      if (o >= 0) {
        const n = w.nations[o];
        html = `<div class="h"><span class="sw" style="background:${n.css}"></span>${esc(n.name)} ${this.relation(n)}</div>
          <div>${this.commanderLine(n)}</div>
          <div class="dim">${this.nationStats(n)}</div>
          ${n.id === w.playerId ? '' : '<div class="dim">클릭: 외교</div>'}`;
      }
    }
    if (!html) { tip.classList.add('hidden'); return; }
    tip.innerHTML = html;
    tip.classList.remove('hidden');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = `${Math.min(sx + 16, r.width - tw - 8)}px`;
    tip.style.top = `${Math.min(sy + 16, r.height - th - 8)}px`;
  }

  private openNation(id: number) {
    this.focusNation = this.focusNation === id ? -1 : id;
    // 폰·작은 화면에서는 순위 패널이 접혀 있으므로 외교 창을 열 때 함께 펼친다
    if (this.focusNation >= 0) this.el.classList.add('side-open');
    this.renderNationPanel();
    this.updateHud();
  }

  private renderNationPanel() {
    const panel = this.$('.fl-nation-panel');
    const w = this.world;
    const n = w.nations[this.focusNation];
    if (!n || n.id === w.playerId) { panel.classList.add('hidden'); return; }
    const me = w.playerId;
    const ally = w.allied[me][n.id];
    const cd = w.allyCooldown[me][n.id] - w.time;
    let btn = '';
    if (!n.alive) btn = '';
    else if (ally) btn = `<button class="danger" data-diplo="break" data-target="${n.id}">💔 동맹 파기</button>`;
    else if (cd > 0) btn = `<button disabled>재동맹까지 ${Math.ceil(cd)}초</button>`;
    else if (w.proposeAgain[me][n.id] > w.time) btn = `<button disabled>다시 제안까지 ${Math.ceil(w.proposeAgain[me][n.id] - w.time)}초</button>`;
    else btn = `<button class="ok" data-diplo="ally" data-target="${n.id}">🤝 동맹 제안</button>`;
    const allies = w.alliesOf(n.id).map((a) => esc(a.name)).join(', ') || '없음';
    setHTML(panel, `
      <div class="h"><span class="sw" style="background:${n.css}"></span><b>${esc(n.name)}</b> ${this.relation(n)}
        <button class="x" data-diplo="close" data-target="-1">✕</button></div>
      <div>${this.commanderLine(n)}</div>
      <div class="dim">${n.alive ? this.nationStats(n) : '멸망한 나라'}</div>
      <div class="dim">동맹: ${allies}${w.grudge[n.id][me] > 0.05 ? ' · <b class="warn">나에게 원한</b>' : ''}</div>
      ${btn}`);
    panel.classList.remove('hidden');
  }

  private diplomacy(action: string, target: number) {
    const w = this.world;
    if (action === 'close') { this.focusNation = -1; this.renderNationPanel(); return; }
    if (!this.started || w.over) return;
    if (action === 'ally') this.exec({ c: 'ally', target });
    else if (action === 'break') this.exec({ c: 'break', target });
    this.renderNationPanel();
    this.updateHud();
  }

  private renderProposals() {
    const w = this.world;
    const box = this.$('.fl-proposals');
    const key = w.proposals.map((p) => p.from).join(',');
    if (box.dataset.key === key) {
      box.querySelectorAll<HTMLElement>('[data-left]').forEach((el) => {
        const p = w.proposals.find((x) => x.from === Number(el.dataset.left));
        if (p) el.textContent = `${Math.ceil(p.expires - w.time)}초`;
      });
      return;
    }
    box.dataset.key = key;
    box.innerHTML = w.proposals.map((p) => {
      const n = w.nations[p.from];
      return `<div class="fl-prop">
        <div class="h"><span class="sw" style="background:${n.css}"></span>🤝 <b>${esc(n.name)}</b>이(가) 동맹을 제안합니다 <small data-left="${n.id}"></small></div>
        <div class="dim">${this.commanderLine(n)} · ${this.nationStats(n)}</div>
        <div class="row"><button class="ok" data-answer="yes" data-from="${n.id}">수락</button><button data-answer="no" data-from="${n.id}">거절</button></div>
      </div>`;
    }).join('');
  }

  /** 순위·외교 패널을 누르고 있는 동안에는 갱신하지 않는다 */
  private pressing = false;

  private updateHud() {
    const w = this.world, p = w.player;
    const set = (k: string, v: string) => { this.$(`[data-k="${k}"]`).textContent = v; };
    (this.$('.fl-nation .sw') as HTMLElement).style.background = p.css;
    this.$('.fl-nation .nm').textContent = p.name;
    set('money', Math.floor(p.money).toLocaleString());
    set('moneyRate', `+${p.moneyRate.toFixed(1)}/s`);
    set('mp', Math.floor(p.manpower).toLocaleString());
    set('mpRate', `+${p.manpowerRate.toFixed(1)}/s`);
    set('land', `${((p.tiles / w.map.landCount) * 100).toFixed(1)}%`);
    set('cities', `${p.cities} (생산 ×${w.productionLines(p)})`);
    set('time', fmtTime(w.time));
    // 수입 내역
    const inc = w.income(p);
    const m = (v: number) => v.toFixed(1);
    this.$('.fl-econ-pop').innerHTML = `
      <b>💰 돈 수입 (초당)</b>
      <div class="r"><span>영토 ${inc.tiles.toLocaleString()}칸 × ${ECONOMY.moneyPerTile}${inc.overextend < 1 ? ` × ${inc.overextend.toFixed(2)} <b class="warn">(대국 페널티)</b>` : ''}</span><span>+${m(inc.moneyTiles)}</span></div>
      <div class="r"><span>도시 ${inc.cities}곳 × ${ECONOMY.moneyPerCity}</span><span>+${m(inc.moneyCities)}</span></div>
      <div class="r"><span>수도 ${inc.capital ? '보유' : '❌ 잃음'}</span><span>+${m(inc.moneyCapital)}</span></div>
      <div class="r tot"><span>합계</span><span>+${m(p.moneyRate)}</span></div>
      <b>👥 인력 수입 (초당)</b>
      <div class="r"><span>영토</span><span>+${m(inc.mpTiles)}</span></div>
      <div class="r"><span>도시</span><span>+${m(inc.mpCities)}</span></div>
      <div class="r"><span>수도</span><span>+${m(inc.mpCapital)}</span></div>
      <div class="r tot"><span>합계</span><span>+${m(p.manpowerRate)}</span></div>
      <div class="dim">도시 점령 시 💰${ECONOMY.cityPlunder} 약탈 · 도시 3곳마다 생산 속도 +1배</div>`;
    const dm = { front: '🛡️ 전선 보강', rally: '🚩 집결지', hold: '✋ 대기' }[p.deployMode];
    this.$('.fl-deploy b').textContent = dm;
    const auto = this.$('.fl-auto');
    auto.querySelector('b')!.textContent = p.autoProduce ? '켜짐' : '꺼짐';
    auto.classList.toggle('on', p.autoProduce);
    if (this.rallyMode) { const b = this.$('.fl-banner'); b.textContent = '🚩 집결지를 지도에서 클릭하세요 (Esc 취소)'; b.classList.remove('hidden'); }

    // 순위
    if (!this.pressing) setHTML(this.$('.fl-rank'), w.ranking().map((n) => `
      <li class="${n.alive ? '' : 'dead'} ${n.id === w.playerId ? 'me' : ''} ${n.id === this.focusNation ? 'focus' : ''}" data-nation="${n.id}">
        <span class="sw" style="background:${n.css}"></span>
        <span class="nm">${w.allied[w.playerId][n.id] ? '🤝 ' : ''}${esc(n.name)}<small>${esc(n.commanderName)}</small></span>
        <span class="pct">${n.alive ? ((n.tiles / w.map.landCount) * 100).toFixed(1) + '%' : '멸망'}</span>
      </li>`).join(''));

    // 전선
    const fronts = w.fronts.filter((f) => f.nation === w.playerId);
    if (!this.pressing) setHTML(this.$('.fl-fronts'), fronts.length
      ? fronts.map((f) => `
        <div class="fl-front ${f.offensive ? 'off' : ''}">
          <span class="sw" style="background:${w.nations[f.enemy].css}"></span>
          <button class="link" data-front-select="${f.id}">vs ${esc(w.nations[f.enemy].name)} · ${f.divisions.length}개</button>
          <button class="tog" data-front-toggle="${f.id}">${f.offensive ? '⚔️ 공세' : '🛡️ 방어'}</button>
        </div>`).join('')
      : '<p class="fl-empty">부대를 선택하고 F → 적 영토 클릭</p>');

    // 생산
    this.el.querySelectorAll<HTMLButtonElement>('.fl-unit').forEach((b) => {
      b.classList.toggle('poor', !w.canAfford(p, Number(b.dataset.unit) as UnitType));
    });
    const q = p.queue;
    this.$('.fl-queue').innerHTML = q.length
      ? q.map((t, i) => {
          const pct = i === 0 ? Math.min(100, (p.buildProgress / STATS[t].buildTime) * 100) : 0;
          return `<span class="qi"><span class="bar" style="width:${pct}%"></span>${UNIT_ICON[t]}</span>`;
        }).join('')
      : '<span class="fl-empty">생산 대기 없음</span>';

    // 선택 정보
    const sel = this.selectedList();
    const info = this.$('.fl-sel-info');
    if (!sel.length) {
      const touch = matchMedia('(pointer: coarse)').matches;
      info.innerHTML = this.draw.frontMode ? '' : touch ? '부대를 탭해서 선택 (길게 눌러 드래그: 여러 개)' : '부대를 선택하세요 (클릭 / 드래그 · Q 전체)';
    }
    else {
      const counts = [0, 0, 0];
      let men = 0;
      for (const d of sel) { counts[d.type]++; men += d.soldiers.length; }
      info.innerHTML = `<button class="mini" data-cmd="clear">✖ 해제</button> <b>선택 ${sel.length}개 부대</b> · 병력 ${men} · ` +
        counts.map((c, t) => (c ? `${UNIT_ICON[t]} ${STATS[t as UnitType].short} ${c}` : '')).filter(Boolean).join(' · ');
    }
    this.renderProposals();
    if (this.focusNation >= 0 && !this.pressing) this.renderNationPanel();
    this.el.classList.toggle('fl-spectating', this.mode === 'remote' && !p.alive && !w.over);
    const banner = this.$('.fl-banner');
    if (this.draw.frontMode) { banner.textContent = '🛡️ 전선을 만들 적 세력의 영토를 클릭하세요 (Esc 취소)'; banner.classList.remove('hidden'); }

    // 이벤트 로그
    while (this.eventsSeen < w.events.length) {
      const ev = w.events[this.eventsSeen++];
      if (ev.to !== undefined && ev.to !== w.playerId) continue;
      const row = document.createElement('div');
      row.className = `fl-ev ${ev.kind}`;
      row.innerHTML = `<span class="t">${fmtTime(ev.t)}</span> ${esc(ev.text)}${ev.quote ? `<div class="q">${esc(ev.quote)}</div>` : ''}`;
      const log = this.$('.fl-log');
      log.prepend(row);
      while (log.children.length > 7) log.lastElementChild!.remove();
      if (ev.kind === 'capital' || ev.kind === 'betray') this.toast(ev.text, ev.quote);
    }
  }

  private toast(text: string, quote?: string) {
    const t = this.$('.fl-toast');
    t.innerHTML = `<div>${esc(text)}</div>${quote ? `<div class="q">${esc(quote)}</div>` : ''}`;
    t.classList.remove('hidden');
    clearTimeout((t as unknown as { _t: number })._t);
    (t as unknown as { _t: number })._t = window.setTimeout(() => t.classList.add('hidden'), 3500);
  }

  private showResult() {
    this.submitted = true;
    this.updateHud();
    const w = this.world, p = w.player;
    const score = w.score(p);
    this.ctx.submitScore(score);
    const rank = w.ranking();
    const myRank = rank.indexOf(p) + 1;
    const win = w.winner === p.id;
    const title = win ? '🏆 한반도 통일!' : !p.alive ? '💀 멸망했습니다' : `${myRank}위로 종전`;
    const sub = win
      ? `${fmtTime(w.time)} 만에 한반도를 통일했어요!`
      : !p.alive ? '다음엔 전선을 더 단단히 지켜봐요.' : `1위는 ${rank[0].name}`;
    this.$('.fl-result .fl-panel').innerHTML = `
      <h1>${title}</h1>
      <p class="fl-desc">${esc(sub)} · 내 점수 <b>${score.toLocaleString()}</b></p>
      <table class="fl-table">
        <thead><tr><th>#</th><th>세력</th><th>점수</th><th>영토</th><th>도시</th><th>격파</th></tr></thead>
        <tbody>${rank.map((n, i) => `
          <tr class="${n.id === w.playerId ? 'me' : ''} ${n.alive ? '' : 'dead'}">
            <td>${i + 1}</td>
            <td><span class="sw" style="background:${n.css}"></span>${esc(n.name)}</td>
            <td>${w.score(n)}</td>
            <td>${n.alive ? ((n.tiles / w.map.landCount) * 100).toFixed(1) + '%' : '멸망'}</td>
            <td>${n.cities}</td>
            <td>${n.kills}</td>
          </tr>`).join('')}
        </tbody>
      </table>
      <div class="fl-actions">
        <button class="primary" data-result="again">🔁 다시 하기</button>
        <button class="ghost" data-result="hub">허브로</button>
      </div>`;
    this.$('.fl-result').classList.remove('hidden');
  }

  private restart() {
    this.leaveMulti();
    this.$('.fl-result').classList.add('hidden');
    this.$('.fl-banner').classList.add('hidden');
    for (const s of ['.fl-top', '.fl-side', '.fl-bottom']) this.$(s).classList.add('hidden');
    this.$('.fl-log').innerHTML = '';
    this.started = false;
    this.el.classList.remove('fl-started');
    this.submitted = false;
    this.newWorld();
    this.renderer.fit();
    this.renderStart();
    this.$('.fl-start').classList.remove('hidden');
  }

  // ───────────── 온라인 멀티플레이 ─────────────
  private openMulti() {
    if (!this.renderer || this.loading) return;
    this.$('.fl-start').classList.add('hidden');
    this.$('.fl-multi').classList.remove('hidden');
    this.renderMulti('connecting');
    this.net = new NetClient(
      (m) => this.onNet(m),
      (why) => this.onNetClose(why),
      () => this.net?.send({ t: 'queue', name: this.ctx.user.nickname }),
    );
  }

  private leaveMulti() {
    this.net?.close();
    this.net = null;
    this.lobby = null;
    this.mirror = null;
    this.mode = 'local';
    this.el.classList.remove('fl-remote');
  }

  private multiAction(a: string, data: DOMStringMap) {
    const net = this.net;
    if (a === 'cancel') {
      this.leaveMulti();
      this.$('.fl-multi').classList.add('hidden');
      this.$('.fl-start').classList.remove('hidden');
      return;
    }
    if (!net) return;
    if (a === 'pick') {
      const slot = Number(data.slot);
      const mine = this.lobby?.players.find((p) => p.id === this.lobby?.you);
      net.send({ t: 'pick', slot: mine?.slot === slot ? -1 : slot });
    } else if (a === 'ready') {
      const mine = this.lobby?.players.find((p) => p.id === this.lobby?.you);
      net.send({ t: 'ready', ready: !mine?.ready });
    } else if (a === 'diff') net.send({ t: 'settings', settings: { difficulty: data.v as Difficulty } });
    else if (a === 'speed') net.send({ t: 'settings', settings: { speed: Number(data.v) } });
    else if (a === 'map') net.send({ t: 'settings', settings: { map: data.v } });
  }

  private renderMulti(state: 'connecting' | 'queued' | 'lobby' | 'error', info?: string | number) {
    const panel = this.$('.fl-multi .fl-panel');
    const cancel = '<button class="ghost wide" data-mp="cancel">나가기</button>';
    if (state === 'connecting') {
      panel.innerHTML = `<div class="fl-kicker">온라인 멀티플레이</div><h1>👥 서버에 연결 중…</h1>${cancel}`;
      return;
    }
    if (state === 'error') {
      panel.innerHTML = `<div class="fl-kicker">온라인 멀티플레이</div><h1>😢 연결할 수 없어요</h1>
        <p class="fl-desc">${esc(String(info ?? ''))}</p>${cancel}`;
      return;
    }
    if (state === 'queued') {
      panel.innerHTML = `<div class="fl-kicker">온라인 멀티플레이</div><h1>⏳ 상대를 기다리는 중</h1>
        <p class="fl-desc">대기열 <b>${info}명</b> · 2명 이상 모이면 방이 열려요.<br>친구에게 이 페이지 주소를 보내 같이 들어오라고 해 보세요!</p>
        <div class="fl-spinner"></div>${cancel}`;
      return;
    }
    const L = this.lobby!;
    const me = L.players.find((p) => p.id === L.you)!;
    const lobbyMap = mapById(L.settings.map);
    const capitals = lobbyMap.cities.filter((c) => c.capital);
    const isHost = me.host;
    const slots = capitals.map((c, i) => {
      const owner = L.players.find((p) => p.slot === i);
      const col = `rgb(${NATION_COLORS[i].join(',')})`;
      return `<button class="fl-slot ${owner?.id === L.you ? 'on' : ''} ${owner && owner.id !== L.you ? 'taken' : ''}" data-mp="pick" data-slot="${i}" ${owner && owner.id !== L.you ? 'disabled' : ''}>
        <span class="sw" style="background:${col}"></span>
        <span class="cap">${esc(c.name)}</span>
        <span class="who">${owner ? `👤 ${esc(owner.name)}${owner.id === L.you ? ' (나)' : ''}` : '🤖 AI (교과)'}</span>
      </button>`;
    }).join('');
    const players = L.players.map((p) => `<li>${p.host ? '👑' : '👤'} ${esc(p.name)}${p.id === L.you ? ' (나)' : ''}
      <span class="${p.ready ? 'ok' : 'dim'}">${p.ready ? '✅ 준비' : '⏳ 대기'}</span>
      <small>${p.slot >= 0 ? esc(capitals[p.slot].name) : '지역 미선택'}</small></li>`).join('');
    const opt = (kind: string, v: string | number, label: string, on: boolean) =>
      `<button data-mp="${kind}" data-v="${v}" class="${on ? 'on' : ''}" ${isHost ? '' : 'disabled'}>${label}</button>`;
    panel.innerHTML = `
      <div class="fl-kicker">온라인 멀티플레이 · 방 ${esc(L.room.slice(-4))}</div>
      <h1>⚔️ ${L.startsIn}초 후 시작</h1>
      <p class="fl-desc">사람 ${L.players.length}명 + <b>AI ${capitals.length - L.players.length}개국</b>. 시작 지역을 고르고 준비를 누르세요. 모두 준비하면 바로 시작해요. (안 고르면 무작위)</p>
      <h3>참가자</h3><ul class="fl-plist">${players}</ul>
      <h3>지도 ${isHost ? '' : '<small>(방장이 설정)</small>'}</h3>
      <div class="fl-diff">${MAPS.map((m) => opt('map', m.id, `${m.emoji} ${m.name}`, L.settings.map === m.id)).join('')}</div>
      <h3>시작 지역</h3><div class="fl-slots">${slots}</div>
      <h3>AI 난이도 ${isHost ? '' : '<small>(방장이 설정)</small>'}</h3>
      <div class="fl-diff">${(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => opt('diff', d, DIFFICULTY[d].label, L.settings.difficulty === d)).join('')}</div>
      <h3>게임 속도</h3>
      <div class="fl-diff">${[1, 2, 3].map((sp) => opt('speed', sp, `${sp}×`, L.settings.speed === sp)).join('')}</div>
      <button class="primary fl-go-mp" data-mp="ready">${me.ready ? '✅ 준비 완료 (취소하려면 클릭)' : '준비'}</button>
      ${cancel}`;
  }

  private onNet(m: ServerMsg) {
    if (m.t === 'queued') this.renderMulti('queued', m.count);
    else if (m.t === 'lobby') { this.lobby = m.lobby; this.renderMulti('lobby'); }
    else if (m.t === 'start') this.startRemote(m.init).catch((e) => { console.error(e); this.flashBanner('지도를 불러오지 못했어요', 5000); });
    else if (m.t === 'snap') {
      // 지도를 불러오는 동안 온 스냅샷은 모아 두었다가 적용 (첫 스냅샷에 전체 영토가 들어 있다)
      if (this.mirror) this.mirror.apply(this.world, m.snap, performance.now());
      else if (this.pendingSnaps.length < 100) this.pendingSnaps.push(m.snap);
    } else if (m.t === 'notice') this.flashBanner(m.text, 2500);
    else if (m.t === 'error') this.flashBanner(m.text, 3000);
  }

  private onNetClose(why: 'failed' | 'lost' | 'closed') {
    if (why === 'closed') return;
    if (this.started && this.mode === 'remote' && !this.world.over) {
      this.flashBanner('📴 서버 연결이 끊겼어요. 허브로 돌아가 다시 시도해 주세요.', 8000);
      return;
    }
    this.$('.fl-multi').classList.remove('hidden');
    this.renderMulti('error', why === 'failed'
      ? '멀티플레이 서버를 찾을 수 없어요. 멀티플레이는 Render로 배포된 주소에서만 할 수 있어요 (지금 페이지가 서버 없이 열린 경우).'
      : '서버와의 연결이 끊겼어요. 다시 시도해 주세요.');
    this.net = null;
  }

  private async startRemote(init: GameInit) {
    this.mirror = null;
    this.pendingSnaps = [];
    this.$('.fl-multi .fl-panel h1')?.replaceChildren('⏳ 지도를 불러오는 중…');
    await this.useMap(init.mapId);
    if (!this.net) return; // 기다리는 사이 나갔다
    const byId = new Map(TEACHERS.map((t) => [t.id, t]));
    const me = init.humans.find((h) => h.slot === init.you)!;
    this.world = new World({
      seed: init.seed, map: this.map, playerSlot: init.you, playerName: me.name, humans: init.humans,
      difficulty: init.difficulty, commanders: init.commanderIds.map((id) => byId.get(id)!).filter(Boolean),
    });
    this.world.playerId = init.you;
    for (const n of this.world.nations) n.isPlayer = init.humans.some((h) => h.slot === n.id);
    this.renderer.setWorld(this.world, this.hi);
    this.mirror = new Mirror();
    const now = performance.now();
    for (const snap of this.pendingSnaps) this.mirror.apply(this.world, snap, now);
    this.pendingSnaps = [];
    this.mode = 'remote';
    this.el.classList.add('fl-remote');
    this.eventsSeen = 0;
    this.focusNation = -1;
    this.draw.selected.clear();
    this.$('.fl-multi').classList.add('hidden');
    this.started = true;
    this.el.classList.add('fl-started');
    this.submitted = false;
    for (const sel of ['.fl-top', '.fl-side', '.fl-bottom']) this.$(sel).classList.remove('hidden');
    const cap = this.world.cities[this.world.player.capital];
    this.renderer.fit();
    this.renderer.focus(cap.x, cap.y, Math.max(this.renderer.cam.zoom * 2.2, 2.4));
    this.$('.fl-speed-label').textContent = `${init.speed}× (방 설정)`;
  }

  destroy() {
    this.leaveMulti();
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanups) c();
  }
}

const mod: GameModule = {
  start(ctx) {
    const g = new Game(ctx);
    return () => g.destroy();
  },
};
export default mod;
