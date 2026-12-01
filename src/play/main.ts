import '../shared/base.css';
import './play.css';
import { auth } from '../shared/auth';
import { submitRecord } from '../shared/records';
import { findGame, type GameInfo } from '../shared/games';

const root = document.getElementById('game-root')!;
const game = findGame(new URLSearchParams(location.search).get('game'));
const user = auth.current();

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function renderComingSoon(g: GameInfo) {
  root.innerHTML = `
    <section class="coming-soon">
      <div class="cs-art" style="background:linear-gradient(135deg, ${g.gradient[0]}, ${g.gradient[1]})">${g.emoji}</div>
      <div class="cs-genre">${esc(g.genre)} · ${esc(g.platform)}</div>
      <h1>${esc(g.title)}</h1>
      <p>${esc(g.description)}</p>
      <div class="cs-badge">🛠️ 개발 중이에요. 곧 플레이할 수 있어요!</div>
      <a href="./"><button class="primary">다른 게임 보러 가기</button></a>
    </section>`;
}

async function main() {
  if (!game) {
    location.replace('./');
    return;
  }
  if (!user) {
    // 로그인하지 않은 상태로 직접 들어오면 허브로 돌려보낸다.
    location.replace('./');
    return;
  }
  document.title = `${game.title} · CMSTAR's Gaming Hub`;
  document.getElementById('game-title')!.textContent = `${game.emoji} ${game.title}`;
  document.getElementById('player')!.innerHTML =
    `<span class="avatar">${esc(user.nickname[0])}</span>${esc(user.nickname)}`;

  if (!game.load) {
    renderComingSoon(game);
    return;
  }
  const mod = await game.load();
  mod.start({
    root,
    user,
    submitScore: (score) => submitRecord(user, game.id, score, game.higherIsBetter),
    exit: () => { location.href = './'; },
  });
}

main();
