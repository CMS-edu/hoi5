// 허브에 표시되는 게임 목록. 게임 추가 = 여기 한 줄 + src/games/<id>/ 폴더.
import type { User } from './auth';

export interface GameContext {
  root: HTMLElement;
  user: User;
  /** 한 판 종료 시 점수 제출 */
  submitScore(score: number): void;
  /** 허브로 돌아가기 */
  exit(): void;
}

export interface GameModule {
  start(ctx: GameContext): void | (() => void);
}

export type GameStatus = 'dev' | 'ready';

export interface GameInfo {
  id: string;
  title: string;
  genre: string;
  tagline: string;
  description: string;
  platform: string;
  emoji: string;
  gradient: [string, string];
  status: GameStatus;
  scoreLabel: string;
  higherIsBetter: boolean;
  /** 구현된 게임만 로더를 가진다. 없으면 '준비 중' 화면. */
  load?: () => Promise<GameModule>;
}

export const GAMES: GameInfo[] = [
  {
    id: 'frontline',
    title: '한반도 전선',
    genre: '실시간 국가 운영 전략',
    tagline: '부대를 움직여 전선을 밀어라',
    description:
      '한반도의 8개 세력 중 하나를 골라 보병·기갑·포병 부대를 지휘하세요. 병사 하나하나가 실제로 싸우고, 전선을 밀고, 포위하고, 10분 안에 한반도를 통일하세요.',
    platform: 'PC',
    emoji: '🗺️',
    gradient: ['#1e3a8a', '#9a3412'],
    status: 'ready',
    scoreLabel: '최고 점수',
    higherIsBetter: true,
    load: () => import('../games/frontline').then((m) => m.default),
  },
  {
    id: 'royale',
    title: '교무실 대전',
    genre: '실시간 카드 배치 대전',
    tagline: '선생님 카드로 상대 타워를 무너뜨려라',
    description:
      '분필을 모아 선생님 카드를 배치하세요. 물리 선생님은 포물선 공격, 화학 선생님은 범위 폭발, 사감 선생님은 든든한 탱커! 3분 안에 상대 교장실을 무너뜨리세요.',
    platform: '모바일 · PC',
    emoji: '🃏',
    gradient: ['#7c3aed', '#db2777'],
    status: 'dev',
    scoreLabel: '최다 트로피',
    higherIsBetter: true,
  },
  {
    id: 'defense',
    title: '과학고 디펜스',
    genre: '타워 디펜스',
    tagline: '쪽지시험부터 기말고사까지 막아라',
    description:
      '캠퍼스로 몰려오는 쪽지시험, 과제, 수행평가… 길목에 선생님 타워를 세워 20웨이브를 막아내세요. 최종 보스는 기말고사!',
    platform: 'PC · 모바일',
    emoji: '🏰',
    gradient: ['#065f46', '#0e7490'],
    status: 'dev',
    scoreLabel: '최고 웨이브',
    higherIsBetter: true,
  },
  {
    id: 'survivor',
    title: '기말고사 서바이버',
    genre: '서바이버라이크',
    tagline: '쏟아지는 시험지 속에서 10분 버티기',
    description:
      '선생님 한 명을 골라 사방에서 몰려오는 시험지와 과제 더미를 자동 공격으로 쓸어버리세요. 레벨업마다 새 무기를 고르고 10분을 버티면 승리!',
    platform: 'PC · 모바일',
    emoji: '🔥',
    gradient: ['#b91c1c', '#f59e0b'],
    status: 'dev',
    scoreLabel: '최장 생존(초)',
    higherIsBetter: true,
  },
  {
    id: 'quiz100',
    title: '대전과학고 100분의 1',
    genre: '선택형 인생 시뮬레이션',
    tagline: '내 선택이 과학고 3년을 바꾼다',
    description:
      '입학식부터 졸업식까지, 매 순간의 선택이 당신의 과학고 생활을 바꿉니다. 밤샘 공부? 동아리? 기숙사 탈출?! 선생님들과 얽히며 100가지 엔딩 중 단 하나의 미래에 도착하세요.',
    platform: 'PC · 모바일',
    emoji: '🎲',
    gradient: ['#0369a1', '#4f46e5'],
    status: 'dev',
    scoreLabel: '모은 엔딩 수',
    higherIsBetter: true,
  },
];

export const findGame = (id: string | null) => GAMES.find((g) => g.id === id);
