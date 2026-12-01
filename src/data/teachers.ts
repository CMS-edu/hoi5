// 공용 선생님 로스터. 모든 게임(카드, 타워, 캐릭터, 지휘관, 출제자)이 이 목록을 같이 쓴다.

export type Subject =
  | '정보' | '상담' | '진로' | '물리' | '사감' | '수학' | '지구과학'
  | '화학' | '생명' | '국어' | '영어' | '역사' | '교장' | '미지정';

export interface Teacher {
  id: string;
  name: string;
  subject: Subject;
}

export const SUBJECT_COLORS: Record<Subject, string> = {
  정보: '#22d3ee',
  상담: '#f9a8d4',
  진로: '#fbbf24',
  물리: '#60a5fa',
  사감: '#a78bfa',
  수학: '#34d399',
  지구과학: '#fb923c',
  화학: '#f87171',
  생명: '#4ade80',
  국어: '#e879f9',
  영어: '#38bdf8',
  역사: '#d6a76c',
  교장: '#facc15',
  미지정: '#94a3b8',
};

// 교과 → 게임 내 역할 (DESIGN.md 2.9 / 3장)
export const SUBJECT_ROLE: Record<Subject, string> = {
  물리: '원거리 투사체 · 포병 사거리 +20%',
  화학: '범위 피해 · 포병 피해 +15%',
  생명: '회복/소환 · 보충 속도 +40%',
  지구과학: '자연재해 주문 · 지형 페널티 무시',
  수학: '정밀 저격 · 생산 비용 −15%',
  정보: '포탑/해킹 · 시야 +50%',
  국어: '감속 디버프 · 적 공격력 −10%',
  영어: '빠른 근접 · 이동 속도 +15%',
  역사: '군대 소환 · 수도 방어 +30%',
  사감: '탱커 · 고립 페널티 절반',
  상담: '회복 오라 · 인력 +30%',
  진로: '가속 지원 · 인력 +30%',
  교장: '전설 · 모든 능력치 +5%',
  미지정: '교과 확인 필요',
};

const roster: Array<[Subject, string[]]> = [
  ['교장', ['이지영']],
  ['정보', ['박지훈', '안소희']],
  ['물리', ['강석태', '노재준', '한건우']],
  ['화학', ['신동혁', '김정은', '이충섭', '하양훈', '한미영']],
  ['생명', ['손희창', '장은영', '이민주', '임재화']],
  ['지구과학', ['김우겸', '김진욱', '최원문']],
  ['수학', ['김기탁', '김수정', '김근배', '문세현', '전경아', '전계정', '조영민']],
  ['국어', ['오지연', '이소민', '정선혜']],
  ['영어', ['이경민', '최순주', '한신실']],
  ['역사', ['이병수', '정순아']],
  ['사감', ['김기쁨', '김낙환']],
  ['상담', ['엄경빈']],
  ['진로', ['최형미']],
  // TODO: 교과 확인 필요
  ['미지정', ['백경덕', '신요셉', '이가연', '한건희', '권진영']],
];

export const TEACHERS: Teacher[] = roster.flatMap(([subject, names]) =>
  names.map((name, i) => ({ id: `${subject}-${i}-${name}`, name, subject })),
);

export function teachersBySubject(): Map<Subject, Teacher[]> {
  const map = new Map<Subject, Teacher[]>();
  for (const t of TEACHERS) {
    const list = map.get(t.subject) ?? [];
    list.push(t);
    map.set(t.subject, list);
  }
  return map;
}
