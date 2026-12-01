// 밸런스 수치 모음. 거리 단위 = 타일(약 1.5km), 시간 단위 = 초.

export const enum UnitType { Infantry = 0, Armor = 1, Artillery = 2 }
export const UNIT_TYPES = [UnitType.Infantry, UnitType.Armor, UnitType.Artillery] as const;

export interface UnitStats {
  name: string;
  short: string;
  hp: number;
  atk: number;
  range: number;
  minRange: number;
  cooldown: number;
  speed: number;
  /** 점령 능력 (타일 샘플당 확률 배율) */
  capture: number;
  captureRadius: number;
  splash: number;
  /** 산지 이동 페널티 배율 (1 = 기본) */
  mountainPenalty: number;
  divisionSize: number;
  cost: number;
  manpower: number;
  buildTime: number;
}

export const STATS: Record<UnitType, UnitStats> = {
  [UnitType.Infantry]: {
    name: '보병사단', short: '보병', hp: 100, atk: 10, range: 5, minRange: 0, cooldown: 1.0, speed: 3.2,
    capture: 1.0, captureRadius: 6, splash: 0, mountainPenalty: 1,
    divisionSize: 10, cost: 100, manpower: 10, buildTime: 7,
  },
  [UnitType.Armor]: {
    name: '기갑사단', short: '기갑', hp: 260, atk: 22, range: 6, minRange: 0, cooldown: 1.2, speed: 5.5,
    capture: 0.55, captureRadius: 5, splash: 0, mountainPenalty: 2,
    divisionSize: 6, cost: 220, manpower: 6, buildTime: 12,
  },
  [UnitType.Artillery]: {
    name: '포병사단', short: '포병', hp: 70, atk: 30, range: 16, minRange: 4, cooldown: 2.5, speed: 2.4,
    capture: 0.2, captureRadius: 3, splash: 2.5, mountainPenalty: 1.3,
    divisionSize: 6, cost: 160, manpower: 6, buildTime: 10,
  },
};

/** 피해 배율 [공격자][방어자]: 기갑 → 보병 → 포병 → 기갑 */
export const DAMAGE_MULT: number[][] = [
  /* 보병 → */ [1.0, 0.5, 1.75],
  /* 기갑 → */ [1.75, 1.0, 0.6],
  /* 포병 → */ [0.6, 2.0, 1.0],
];

/** 상대 종류별 카운터 */
export const COUNTER_OF: Record<UnitType, UnitType> = {
  [UnitType.Infantry]: UnitType.Armor,
  [UnitType.Armor]: UnitType.Artillery,
  [UnitType.Artillery]: UnitType.Infantry,
};

/** 바다(상륙정) 이동 속도, 칸/초 — 병종 무관 */
export const SEA_SPEED = 2.6;
/** 바다 위에서는 사격 불가, 받는 피해 ×1.5 */
export const SEA_DAMAGE_TAKEN = 1.5;
export const TICK = 1 / 20;

export const ECONOMY = {
  startMoney: 250,
  startManpower: 40,
  /** 영토 1,000칸당 초당 1 */
  moneyPerTile: 0.001,
  /** 도시 1곳당 초당 1.5 */
  moneyPerCity: 1.5,
  /** 수도 보유 시 초당 3 */
  moneyCapital: 3,
  /** 도시 점령 시 한 번 약탈 */
  cityPlunder: 100,
  manpowerPerTile: 0.0002,
  manpowerPerCity: 0.25,
  manpowerCapital: 0.6,
  reinforceInterval: 2.5,
};

export const COMBAT = {
  hitChance: 0.85,
  unsuppliedAtk: 0.7,
  entrenchTime: 5,
  entrenchDef: 0.15,
  capitalDef: 0.3,
  aggroExtra: 8,
};

export const CAPTURE = {
  interval: 0.2,
  samples: 4,
  baseRate: 0.4,
};

/** 도시 수비대: 적이 주변에 있고 아군이 없으면 수비대가 줄어들고, 0이 되면 함락 */
export const CITY = {
  capitalGarrison: 600,
  cityGarrison: 200,
  siegeRadius: 6,
  siegePerSoldier: 4, // 초당, 병사 1명당 (점령 능력 배율 적용)
  regen: 0.03, // 초당 최대치 대비
  turretRange: 8,
  capitalDmg: 22,
  cityDmg: 12,
  turretCooldown: 1,
};

/** 시작 위치 보정 (보너스 1단계당) */
export const BONUS = {
  divisions: 3,
  money: 200,
  manpower: 25,
  income: 0.15,
  garrison: 0.4,
};

/** 큰 나라 수입 감소: 영토 비율이 start를 넘으면 영토 수입이 줄어든다 (최저 floor배) */
export const OVEREXTEND = { start: 0.2, slope: 1.5, floor: 0.5 };

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTY: Record<Difficulty, { label: string; aiIncome: number; aiThink: number; aiGrace: number }> = {
  easy: { label: '쉬움', aiIncome: 0.65, aiThink: 4, aiGrace: 90 },
  normal: { label: '보통', aiIncome: 1.0, aiThink: 2, aiGrace: 45 },
  hard: { label: '어려움', aiIncome: 1.25, aiThink: 1, aiGrace: 15 },
};
