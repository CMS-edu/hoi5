// 플레이어 명령 처리. 혼자 하기(브라우저)와 멀티(서버)가 같은 코드를 쓴다.
// 반환값: 그 플레이어에게만 보여줄 짧은 안내 문구 (없으면 null)
import type { GameCommand } from '../../../net/protocol';
import { STATS, UnitType } from './constants';
import type { World } from './world';

export function applyCommand(w: World, me: number, cmd: GameCommand): string | null {
  const n = w.nations[me];
  if (!n || !n.alive || w.over) return null;
  const myDivs = (ids: unknown) => {
    if (!Array.isArray(ids)) return [];
    const set = new Set(ids.slice(0, 300));
    return w.divisions.filter((d) => d.nation === me && d.alive && set.has(d.id));
  };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

  switch (cmd.c) {
    case 'enqueue': {
      const t = cmd.unit as UnitType;
      if (!(t in STATS)) return null;
      if (w.enqueue(me, t)) return null;
      const st = STATS[t];
      return n.queue.length >= 5 ? '생산 대기열이 가득 찼어요 (최대 5)' : `자원이 부족해요 (💰${st.cost} · 👥${st.manpower} 필요)`;
    }
    case 'move': {
      const x = num(cmd.x), y = num(cmd.y);
      if (Number.isNaN(x) || Number.isNaN(y)) return null;
      w.orderMove(myDivs(cmd.divs), x, y);
      return null;
    }
    case 'hold':
      w.orderHold(myDivs(cmd.divs));
      return null;
    case 'front': {
      const enemy = num(cmd.enemy);
      const e = w.nations[enemy];
      if (!e || enemy === me) return '적 세력의 영토를 클릭해야 해요';
      if (w.allied[me][enemy]) return '동맹국에는 전선을 만들 수 없어요 (먼저 동맹 파기)';
      if (w.borderLen[me][enemy] === 0) return '그 세력과는 국경이 맞닿아 있지 않아요';
      const f = w.assignFront(myDivs(cmd.divs), enemy);
      return f ? `🛡️ ${e.name} 방면 전선에 ${f.divisions.length}개 부대 배치 · G: 공세` : null;
    }
    case 'offense': {
      const f = w.fronts.find((x) => x.id === cmd.front && x.nation === me);
      if (f) w.setOffensive(f, !!cmd.on);
      return null;
    }
    case 'ally': {
      const target = num(cmd.target);
      if (!w.nations[target]) return null;
      const r = w.proposeAlliance(me, target);
      if (w.nations[target].isPlayer) return r.ok ? `🤝 ${w.nations[target].name}에게 동맹을 제안했어요` : r.text;
      w.pushEvent(r.text, r.ok ? 'player' : 'info', r.quote, me);
      return r.ok ? null : r.text.replace(/^❌ /, '');
    }
    case 'break': {
      const target = num(cmd.target);
      if (w.nations[target]) w.breakAlliance(me, target);
      return null;
    }
    case 'answer':
      w.answerProposal(me, num(cmd.from), !!cmd.accept);
      return null;
    case 'deploy':
      if (cmd.mode === 'front' || cmd.mode === 'rally' || cmd.mode === 'hold') n.deployMode = cmd.mode;
      return null;
    case 'auto':
      n.autoProduce = !!cmd.on;
      return n.autoProduce ? '🏭 자동 생산 켜짐 — 돈이 모이는 대로 부대를 생산해요' : '🏭 자동 생산 꺼짐';
    case 'rally': {
      const x = num(cmd.x), y = num(cmd.y);
      if (Number.isNaN(x) || !w.nav.passable(x, y)) return '집결지는 육지에 찍어야 해요';
      n.rally = { x, y };
      n.deployMode = 'rally';
      return '🚩 집결지 설정 — 새 부대가 근처 도시에서 생산되어 이곳으로 이동해요';
    }
  }
  return null;
}
