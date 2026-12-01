# CMSTAR's Gaming Hub

대전과학고 선생님들이 등장하는 미니게임 모음 웹사이트.

| 게임 | 장르 | 상태 |
|---|---|---|
| 한반도 전선 | 실시간 국가 운영 전략 | 설계 완료 |
| 교무실 대전 | 실시간 카드 배치 대전 | 설계 완료 |
| 과학고 디펜스 | 타워 디펜스 | 설계 완료 |
| 기말고사 서바이버 | 서바이버라이크 | 설계 완료 |
| 대전과학고 100분의 1 | 100인 서바이벌 퀴즈 | 설계 완료 |

설계 문서: [docs/DESIGN.md](docs/DESIGN.md)

## 실행

```bash
npm install
npm run dev
```

## 구조

- `index.html` / `src/hub/` — 홈, 로그인·회원가입, 게임 선택, 프로필
- `play.html` / `src/play/` — 게임 실행 페이지 (`?game=<id>`)
- `src/shared/` — 계정(auth), 기록(records), 게임 목록(games)
- `src/data/teachers.ts` — 공용 선생님 로스터
- `src/games/<id>/` — 각 게임 (추가 예정)
