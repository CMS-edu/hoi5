// 재미 요소: 선생님 교과별 대사 · 외교 대사.
import type { Subject, Teacher } from '../../../data/teachers';
import type { Rng } from './util';


const QUOTES: Partial<Record<Subject, string[]>> = {
  물리: ['F = ma. 힘으로 밀어붙인다!', '작용이 있으면 반작용도 있는 법.', '운동량 보존 법칙, 너희 군대는 보존 안 됐네.'],
  화학: ['반응이 시작됐다!', '이건 비가역 반응이야.', '촉매는 바로 나다.'],
  생명: ['적자생존이다.', '진화에 실패했구나.', '세포 분열처럼 퍼져 나간다!'],
  지구과학: ['판이 움직인다!', '지각 변동이다!', '이 땅의 지층은 이제 내 것이다.'],
  수학: ['증명 끝. Q.E.D.', '계산대로다.', '이 전쟁의 해는 하나뿐이다.'],
  정보: ['버그 없이 점령 완료.', 'git push --force 완료.', '무한 루프에 빠졌구나.'],
  국어: ['이 문장의 주어는 바로 나다.', '행간을 읽었어야지.', '맞춤법보다 전략이 틀렸구나.'],
  영어: ['Game over!', 'Better luck next time.', 'Mission accomplished.'],
  역사: ['역사는 반복된다.', '오늘 일은 교과서에 실릴 거다.', '이것이 바로 역사의 흐름이다.'],
  사감: ['점호 시간이다!', '소등 시간 지났다, 전원 복귀!', '기숙사 규칙 위반이다.'],
  상담: ['괜찮아, 다 잘 될 거야… 우리 쪽은.', '마음이 많이 힘들었겠구나.'],
  진로: ['너의 진로는 여기까지다.', '새로운 길을 찾아보렴.'],
  교장: ['전교생 집합!', '훈화 말씀은 짧게 하겠습니다. 항복하세요.'],
};

export function quoteFor(t: Teacher, rng: Rng): string {
  const list = QUOTES[t.subject] ?? ['이겼다!'];
  return rng.pick(list);
}

export const ALLY_YES = ['좋아, 손잡자!', '공동의 적을 함께 무찌르자.', '이 동맹, 졸업할 때까지 간다.', '협력 학습 시작이다.'];
export const ALLY_NO = ['지금은 때가 아니야.', '너희를 믿을 수 없어.', '혼자서도 충분해.', '다음 학기에 다시 얘기하자.'];
export const BETRAY = ['미안, 이건 전략이야.', '동맹은 여기까지다.', '오늘부로 수업 끝!', '배신도 전략의 일부지.'];

/** AI 나라 7개 교과(과학 4과목은 항상 포함)와 각 교과 지휘관 1명을 뽑는다 */
export function pickCommanders(all: Teacher[], rand: () => number = Math.random): Teacher[] {
  const shuffle = <T,>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const subjects = [...new Set(all.map((t) => t.subject))];
  const core = ['물리', '화학', '생명', '지구과학'];
  const picked = [...core, ...shuffle(subjects.filter((x) => !core.includes(x))).slice(0, 3)];
  return shuffle(picked).map((sub) => shuffle(all.filter((t) => t.subject === sub))[0]);
}
