import '../shared/base.css';
import './hub.css';
import '../play/play.css';
import { submitRecord } from '../shared/records';
import { auth, AuthError, validateSignUp, type User } from '../shared/auth';
import { loadRecords } from '../shared/records';
import { GAMES, findGame, type GameInfo } from '../shared/games';
import { SUBJECT_COLORS, SUBJECT_ROLE, TEACHERS, teachersBySubject } from '../data/teachers';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const authDialog = $<HTMLDialogElement>('#auth-dialog');
const profileDialog = $<HTMLDialogElement>('#profile-dialog');
const loginForm = $<HTMLFormElement>('#login-form');
const signupForm = $<HTMLFormElement>('#signup-form');

/** 로그인 후 바로 들어갈 게임 (로그인 전에 게임 카드를 눌렀을 때) */
let pendingGameId: string | null = null;

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function goPlay(gameId: string) {
  // 해시 라우팅: #frontline → 게임 화면 (한 페이지로 어디서든 호스팅 가능)
  if (location.hash === `#${gameId}`) route();
  else location.hash = gameId;
}

// ── 게임 화면 ───────────────────────────────────
let stopGame: (() => void) | null = null;

function showHub() {
  stopGame?.();
  stopGame = null;
  document.body.className = '';
  $('#game-view').innerHTML = '';
  $('#game-view').classList.add('hidden');
  $('#hub-view').classList.remove('hidden');
  $('#back-btn').classList.add('hidden');
  $('#game-title').textContent = '';
  document.title = "CMSTAR's Gaming Hub";
  refresh();
}

function renderComingSoon(root: HTMLElement, g: GameInfo) {
  root.innerHTML = `
    <section class="coming-soon">
      <div class="cs-art" style="background:linear-gradient(135deg, ${g.gradient[0]}, ${g.gradient[1]})">${g.emoji}</div>
      <div class="cs-genre">${esc(g.genre)} · ${esc(g.platform)}</div>
      <h1>${esc(g.title)}</h1>
      <p>${esc(g.description)}</p>
      <div class="cs-badge">🛠️ 개발 중이에요. 곧 플레이할 수 있어요!</div>
      <button class="primary" data-go-hub>다른 게임 보러 가기</button>
    </section>`;
}

async function enterGame(g: GameInfo, user: User) {
  stopGame?.();
  stopGame = null;
  document.body.className = 'play';
  $('#hub-view').classList.add('hidden');
  const root = $('#game-view');
  root.innerHTML = '';
  root.classList.remove('hidden');
  $('#back-btn').classList.remove('hidden');
  $('#game-title').textContent = `· ${g.emoji} ${g.title}`;
  document.title = `${g.title} · CMSTAR's Gaming Hub`;
  if (!g.load) { renderComingSoon(root, g); return; }
  const mod = await g.load();
  if (location.hash !== `#${g.id}`) return; // 로딩 중에 나갔다
  const stop = mod.start({
    root,
    user,
    submitScore: (score) => submitRecord(user, g.id, score, g.higherIsBetter),
    exit: () => { location.hash = ''; },
  });
  stopGame = typeof stop === 'function' ? stop : null;
}

function route() {
  const g = findGame(location.hash.slice(1) || null);
  const user = auth.current();
  if (g && user) { enterGame(g, user); return; }
  if (g && !user) {
    pendingGameId = g.id;
    history.replaceState(null, '', location.pathname + location.search);
    showHub();
    openAuth('login', `「${g.title}」을(를) 플레이하려면 로그인하거나 게스트로 시작하세요.`);
    return;
  }
  showHub();
}
window.addEventListener('hashchange', route);

// ── 상단 바 / 히어로 ─────────────────────────────
function renderAuthArea() {
  const user = auth.current();
  const area = $('#auth-area');
  const hero = $('#hero-actions');
  if (!user) {
    area.innerHTML = `<button class="ghost" data-open-auth="login">로그인</button>
      <button class="primary" data-open-auth="signup">회원가입</button>`;
    area.style.display = 'flex';
    area.style.gap = '8px';
    hero.innerHTML = `<button class="primary" data-open-auth="signup">회원가입하고 시작하기</button>
      <button class="ghost" data-open-auth="login">이미 계정이 있어요</button>`;
  } else {
    area.innerHTML = `<button class="user-chip" id="profile-btn">
        <span class="avatar">${esc(user.nickname[0])}</span>${esc(user.nickname)}
        ${user.guest ? '<small style="color:var(--muted)">게스트</small>' : ''}
      </button>`;
    hero.innerHTML = `<button class="primary" data-play="frontline">🗺️ 한반도 전선 바로 시작</button>
      ${user.guest ? '<button class="ghost" data-open-auth="signup">회원가입하고 기록 저장하기</button>' : ''}`;
    $('#profile-btn').onclick = openProfile;
  }
}

// ── 게임 카드 ───────────────────────────────────
function renderGames() {
  const user = auth.current();
  const records = user ? loadRecords(user) : {};
  $('#game-grid').innerHTML = GAMES.map((g, i) => {
    const rec = records[g.id];
    const recordHtml = !user
      ? '<div class="game-record empty">로그인하면 기록이 저장돼요</div>'
      : rec
        ? `<div class="game-record">🏆 ${esc(g.scoreLabel)} ${rec.best.toLocaleString()} · ${rec.plays}판</div>`
        : '<div class="game-record empty">아직 기록 없음</div>';
    return `<button class="game-card ${i === 0 ? 'featured' : ''}" data-play="${g.id}">
      <div class="game-art" style="background:linear-gradient(135deg, ${g.gradient[0]}, ${g.gradient[1]})">
        ${g.emoji}
        <span class="badge ${g.status === 'ready' ? 'ready' : ''}">${g.status === 'ready' ? '플레이 가능' : '개발 중'}</span>
        <span class="platform">${esc(g.platform)}</span>
      </div>
      <div class="game-body">
        <div class="game-genre">${esc(g.genre)}</div>
        <div class="game-title">${esc(g.title)}</div>
        <div class="game-tagline">${esc(g.tagline)}</div>
        ${recordHtml}
      </div>
    </button>`;
  }).join('');
}

// ── 출연진 ──────────────────────────────────────
function renderCast() {
  $('#cast-count').textContent = `${TEACHERS.length}명`;
  $('#cast').innerHTML = [...teachersBySubject()].map(([subject, list]) => `
    <div class="cast-group">
      <h3><span class="dot" style="background:${SUBJECT_COLORS[subject]}"></span>${subject === '미지정' ? '교과 확인 중' : subject}</h3>
      <div class="role">${esc(SUBJECT_ROLE[subject])}</div>
      <div class="cast-names">${list.map((t) => `<span class="cast-name">${esc(t.name)}</span>`).join('')}</div>
    </div>`).join('');
}

// ── 로그인 / 회원가입 ────────────────────────────
function setTab(tab: 'login' | 'signup') {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  loginForm.classList.toggle('hidden', tab !== 'login');
  signupForm.classList.toggle('hidden', tab !== 'signup');
  for (const f of [loginForm, signupForm]) f.querySelector('.form-error')!.textContent = '';
}

function openAuth(tab: 'login' | 'signup', reason?: string) {
  setTab(tab);
  const r = $('#auth-reason');
  r.textContent = reason ?? '';
  r.classList.toggle('hidden', !reason);
  authDialog.showModal();
  (tab === 'login' ? loginForm : signupForm).querySelector('input')!.focus();
}

function afterLogin() {
  const id = pendingGameId;
  pendingGameId = null;
  authDialog.close();
  refresh();
  if (id) goPlay(id);
}

async function handleSubmit(form: HTMLFormElement, action: (d: FormData) => Promise<User>) {
  const errEl = form.querySelector('.form-error')!;
  const btn = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  errEl.textContent = '';
  btn.disabled = true;
  try {
    await action(new FormData(form));
    form.reset();
    afterLogin();
  } catch (e) {
    errEl.textContent = e instanceof AuthError ? e.message : '문제가 생겼어요. 다시 시도해 주세요.';
    if (!(e instanceof AuthError)) console.error(e);
  } finally {
    btn.disabled = false;
  }
}

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleSubmit(loginForm, (d) => auth.logIn(String(d.get('username')), String(d.get('password'))));
});

signupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleSubmit(signupForm, async (d) => {
    const username = String(d.get('username')).trim();
    const nickname = String(d.get('nickname')).trim();
    const password = String(d.get('password'));
    const err = validateSignUp(username, nickname, password);
    if (err) throw new AuthError(err);
    if (password !== String(d.get('password2'))) throw new AuthError('비밀번호 확인이 일치하지 않아요.');
    return auth.signUp(username, nickname, password);
  });
});

$('#guest-btn').onclick = () => {
  auth.playAsGuest();
  afterLogin();
};
document.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => {
  b.onclick = () => setTab(b.dataset.tab as 'login' | 'signup');
});
authDialog.addEventListener('close', () => { pendingGameId = null; });

// ── 프로필 ─────────────────────────────────────
function openProfile() {
  const user = auth.current();
  if (!user) return;
  const records = loadRecords(user);
  const rows = GAMES.map((g) => {
    const r = records[g.id];
    return `<tr><td>${g.emoji} ${esc(g.title)}</td>
      <td class="num">${r ? r.best.toLocaleString() : '-'}</td>
      <td class="num">${r ? r.plays : 0}</td></tr>`;
  }).join('');
  $('#profile-body').innerHTML = `
    <div class="profile-head">
      <span class="avatar">${esc(user.nickname[0])}</span>
      <div><h3>${esc(user.nickname)}</h3>
        <p>${user.guest ? '게스트 · 기록이 저장되지 않아요' : `@${esc(user.username)} · ${new Date(user.createdAt).toLocaleDateString('ko-KR')} 가입`}</p></div>
    </div>
    <table class="record-table">
      <thead><tr><th>게임</th><th style="text-align:right">최고 기록</th><th style="text-align:right">플레이</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <button id="logout-btn" class="ghost wide">${user.guest ? '게스트 종료' : '로그아웃'}</button>`;
  $('#logout-btn').onclick = () => {
    auth.logOut();
    profileDialog.close();
    location.hash = '';
    showHub();
  };
  profileDialog.showModal();
}

// ── 공통 클릭 처리 ──────────────────────────────
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-play],[data-open-auth],[data-go-hub]');
  if (!el) return;
  if (el.hasAttribute('data-go-hub')) { location.hash = ''; return; }
  if (el.dataset.openAuth) {
    openAuth(el.dataset.openAuth as 'login' | 'signup');
    return;
  }
  const game = GAMES.find((g) => g.id === el.dataset.play) as GameInfo;
  if (!auth.current()) {
    pendingGameId = game.id;
    openAuth('login', `「${game.title}」을(를) 플레이하려면 로그인하거나 게스트로 시작하세요.`);
    return;
  }
  goPlay(game.id);
});

function refresh() {
  renderAuthArea();
  renderGames();
}

renderCast();
route();
