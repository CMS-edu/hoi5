# CMSTAR's Gaming Hub

대전과학고 선생님들이 등장하는 미니게임 모음 웹사이트.

| 게임 | 장르 | 상태 |
|---|---|---|
| 한반도 전선 | 실시간 국가 운영 전략 | **프로토타입 플레이 가능** |
| 교무실 대전 | 실시간 카드 배치 대전 | 설계 완료 |
| 과학고 디펜스 | 타워 디펜스 | 설계 완료 |
| 기말고사 서바이버 | 서바이버라이크 | 설계 완료 |
| 대전과학고 100분의 1 | 선택형 인생 시뮬레이션 | 설계 완료 |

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
- `src/games/frontline/` — 한반도 전선 (`sim/` 로직, `render/` 화면, `map/` 지도)
- `scripts/build-masks.mjs` — 지도 해안선 데이터 재생성 (`npm run map`, 범위는 `src/games/frontline/map/map-bounds.json`)
- `src/games/frontline/map/maps.ts` — 지도 목록 (한반도 · 동아시아 · 유럽 · 세계): 수도 8곳 · 도시 · 산맥 · 강

## 멀티플레이 (한반도 전선)

- 구조: **서버 권한형**. 서버가 시뮬레이션을 20Hz로 돌리고, 클라이언트에 10Hz 스냅샷을 보내면 클라이언트가 보간해서 그린다. 명령은 서버가 검증 후 적용.
- 흐름: "👥 온라인 멀티플레이" → 대기열 → **2명 이상이면 방(로비) 생성** → 지역 선택 · 준비 (최대 8명, 45초 후 또는 모두 준비 시 시작) → 남은 자리는 교과 AI
- 방장(👑)이 AI 난이도와 게임 속도(1~3×)를 정함
- 사람끼리 동맹 제안/수락/파기 가능, 접속이 끊기면 AI가 그 나라를 대신 지휘
- 코드: `server/` (HTTP + WebSocket `/ws`, 로비), `src/net/` (규약·클라이언트), `src/games/frontline/sim/netsync.ts` (스냅샷), `sim/commands.ts` (명령 — 혼자 하기와 공용)

로컬에서 멀티 테스트:
```bash
npm run build && npm start   # http://localhost:3000 을 브라우저 창 두 개로 열기
```

## 배포 (Render Web Service)

- 서버: `server/main.ts` → `dist-server/server.mjs` (빌드된 `dist` 제공, 헬스체크 `/healthz`, 멀티플레이 `/ws`)
- Render: 대시보드 → **New → Blueprint** → 이 저장소 → `render.yaml` 적용
  - 직접 만들 경우: Web Service, Build `npm ci --include=dev && npm run build`, Start `npm start`, Health Check `/healthz`
- `render.yaml`은 지금 `claude/keen-turing-z0o0f3` 브랜치를 배포해요. 나중에 `main`으로 합치면 `branch:` 값을 바꾸세요.
- 무료 플랜은 접속이 없으면 잠들어요(첫 접속 시 30초~1분 대기). 진행 중인 게임 상태는 서버 메모리에만 있어서 서버가 재시작되면 사라져요.
