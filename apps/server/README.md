# `apps/server` — 트릭포(TrickFour) 실시간 게임 서버 (2단계 구현 + 4단계 실 DB·배포 구성 완료)

> 상태: **2단계 구현 완료 + 4단계(Supabase 실연동·계정 삭제 API·배포 구성) 완료** — `@trickfour/server` (TypeScript + Node.js + `ws`)
> 실시간 방(초대 코드)·랜덤 매칭(일반전/랭크전)·랭크/전적 정산·AI 봇 대리·재접속·헬스 체크·Supabase PostgreSQL 스키마에 더해,
> 4단계에서 **`SupabaseMatchStore`**(Node `fetch` 기반 REST/RPC 어댑터, `@supabase/supabase-js` 불필요), **`DELETE /account`**, 리더보드 **닉네임**, **Dockerfile·render.yaml·fly.toml·docs/DEPLOY.md** 를 추가했습니다.
> 외부 클라우드 배포(Supabase 프로젝트 생성·Fly.io/Render 적용)와 결제는 사용자 몫으로 남겨 두었으며, 환경변수 없이 **로컬 인메모리 저장소로 바로 기동**됩니다.

---

## 1. 빠른 시작

```bash
# 저장소 루트에서 (Node.js >= 20, 개발 환경은 v26.15.1)
npm install
npm run build              # game-engine 빌드 → server 빌드
npm test                   # 엔진 117 + 서버 72 = 189 테스트
npm run typecheck          # 두 워크스페이스 모두 strict TypeScript 검사
npm run dev:server         # 빌드 후 서버 기동 (기본 http://0.0.0.0:2567)
```

기동 확인:

```bash
curl http://localhost:2567/health
# {"status":"ok","service":"@trickfour/server","protocolVersion":"1.0.0","rulesetVersion":"trickfour-classic-v1","store":{"kind":"memory","matches":0}, ...}

# 게스트 세션 발급 (개발/로컬 모드)
curl -X POST http://localhost:2567/auth/guest \
  -H 'content-type: application/json' -d '{"nickname":"길현"}'
# → {"token":"tf1....","user":{"userId":"guest_...","nickname":"길현","isGuest":true}}

# 리더보드 (4단계: nickname 포함) · 계정 삭제 (4단계: Bearer 토큰 필수)
curl http://localhost:2567/leaderboard?limit=20
curl -X DELETE http://localhost:2567/account -H "authorization: Bearer <세션 토큰>"
```

- 환경변수: [`apps/server/.env.example`](./.env.example) 참고 (`.env`는 `.gitignore`로 제외)
- WebSocket: `ws://<host>:2567/ws?token=<세션 토큰>` (개발 모드에서 토큰을 생략하면 게스트 자동 발급, `?nickname=` 지원)
- HTTP: `GET /health`, `POST /auth/guest`, `GET /leaderboard?limit=20`, `DELETE /account`, `GET /`
- 저장소 자동 선택: `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` → `SupabaseMatchStore`, 없으면 `MATCH_STORE_PATH` → `JsonFileMatchStore`, 없으면 `InMemoryMatchStore`
- 실 DB·배포 가이드: [`docs/DEPLOY.md`](../../docs/DEPLOY.md) · 컨테이너: [`Dockerfile`](./Dockerfile) · Fly.io: [`fly.toml`](./fly.toml) · Render: [`/render.yaml`](../../render.yaml)

---

## 2. 기술 선택과 이유

| 항목 | 선택 | 이유 |
|---|---|---|
| 실시간 전송 | **`ws` (WebSocket) + Node `http`** | `docs/ARCHITECTURE.md`는 Colyseus를 권장하지만, 트릭포는 **좌석마다 서로 다른 `PlayerView`를 보내야** 하므로(치트 방지) Colyseus의 상태 동기화 스키마 대신 **커스텀 JSON 메시지 + 좌석별 뷰**가 더 단순·안전합니다. `ws`는 의존성이 1개뿐이고, Node 내장 `http`와 함께 `/health`·인증·업그레이드 인증을 한 프로세스에서 제어하며, 실제 소켓을 띄우는 통합 테스트가 가볍고 빠릅니다. 룸/전송 경계(`TableRoom` ↔ `send` 콜백)를 분리해 두어 이후 Colyseus 어댑터나 Redis presence로 교체 가능합니다. |
| 룸 모델 | **1매치 = 1 `TableRoom`** | 서버 메모리에 `GameState` 권위 상태를 보관하고, 클라이언트에는 `getPlayerView(state, seat)` 결과만 전송. 액션은 전부 엔진 순수 함수(`decideGrandCall`/`submitExchange`/`playCards`/`pass`/`chooseDragonGift`/`beginNextRound`)로 재검증합니다. |
| 인증 | **로컬 HMAC 세션 토큰(`tf1.*`) + Supabase JWT(HS256) 어댑터** | 환경변수 없이 바로 기동하도록 `LocalSessionProvider`(게스트/개발 사용자)를 기본 제공하고, `SUPABASE_JWT_SECRET`이 있으면 3단 JWT 형식을 `SupabaseJwtVerifier`가 검증(`sub`→userId, `user_metadata.nickname`→닉네임, `is_anonymous`→게스트)합니다. |
| 저장소 | **`MatchStore` 인터페이스 + 인메모리/JSON/`SupabaseMatchStore`** | 로컬에서는 `InMemoryMatchStore`(기본) 또는 `MATCH_STORE_PATH` 지정 시 `JsonFileMatchStore`(원자적 임시파일→rename)로 즉시 동작합니다. 4단계: `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 설정 시 **`SupabaseMatchStore`**가 자동 선택되어 Node 표준 `fetch`로 PostgREST/RPC(`finalize_match`, `get_leaderboard`, `delete_account`, `ratings`/`matches`/`match_players`/`profiles`)를 호출합니다 — 읽기는 프로세스 캐시에서 즉시 → 쓰기는 직렬 비동기 큐 → `flush()`/종료 시 완료 대기. 운영 스키마·RLS·멱등 정산·리더보드 RPC는 [`sql/001_init.sql`](./sql/001_init.sql) · [`sql/002_leaderboard_and_account.sql`](./sql/002_leaderboard_and_account.sql). |
| 매칭 큐 | **프로세스 내 `MatchmakingQueue` 워커 (틱 주기 `MATCH_TICK_MS`)** | Redis 없이도 동일한 알고리즘(허용 폭 점진 확대 → 4인 그룹핑 → 3가지 2:2 분할 중 팀 평균 MMR 차 최소)을 실행합니다. 구조는 나중에 Redis Sorted Set 워커로 옮기기 쉽게 순수 함수형으로 작성했습니다. |
| 봇 | **엔진 `chooseBotAction` 휴리스틱** | 빈 자리 충원·매칭 봇·연결 끊김/타임아웃 대리 플레이 모두 같은 합법 수 열거(`getLegalPlays`) 위에서 동작하며, 최종 판정은 항상 서버가 엔진으로 다시 합니다. |

> 이 밖의 의존성: `@trickfour/game-engine`(워크스페이스), 개발용 `typescript`/`vitest`/`@types/ws`/`@types/node` 뿐입니다(zod 등 런타임 검증 라이브러리 없이 수동 검증).

---

## 3. 디렉터리 구조

```
apps/server/
├── package.json / tsconfig.json / tsconfig.build.json / vitest.config.ts
├── .env.example
├── Dockerfile                  # 4단계: 멀티스테이지 프로덕션 이미지 (non-root, HEALTHCHECK /health)
├── fly.toml                    # 4단계: Fly.io 배포 예시
├── sql/001_init.sql            # profiles·matches·match_players·ratings·rating_events, RLS, finalize_match, delete_account
├── sql/002_leaderboard_and_account.sql  # 4단계: get_leaderboard RPC(닉네임), 인덱스, RLS 검증 주석
├── sql/003_clans_and_leagues.sql        # 5단계: 클랜·내전 리그 9개 테이블·제약·RLS·계정 삭제 처리 안내
├── src/clans/                           # 5단계: ClanService·ClanStore(InMemory/JsonFile)·REST 라우터(/clans, /leagues)
├── src/
│   ├── index.ts                # 공개 API + CLI 진입점 (node dist/index.js, 기동 시 ready())
│   ├── server.ts               # HTTP(/health, /auth/guest, /leaderboard, DELETE /account) + WebSocket 게이트웨이 + 하트비트
│   ├── config.ts               # 환경변수 로딩·검증 (기본값, SUPABASE_URL·SUPABASE_SERVICE_ROLE_KEY)
│   ├── protocol.ts             # 클라이언트↔서버 메시지 타입 (PROTOCOL_VERSION = 1.0.0)
│   ├── auth/
│   │   ├── types.ts            # SessionUser, SessionProvider, 닉네임 정규화
│   │   ├── local.ts            # LocalSessionProvider (HMAC-SHA256 tf1 토큰)
│   │   ├── supabaseJwt.ts      # SupabaseJwtVerifier (HS256, exp/nbf/aud/sub 검증)
│   │   └── session.ts          # SessionService (로컬 vs JWT 라우팅)
│   ├── rooms/
│   │   ├── TableRoom.ts        # 권위 상태·액션 라우팅·좌석별 뷰·타이머·재접속·봇 대리·정산
│   │   └── RoomManager.ts      # 초대 코드 방 생성/참가, 매칭 성사 룸 생성, 수명주기
│   ├── matchmaking/
│   │   ├── types.ts            # MatchmadeGroup, QueueEntry
│   │   └── MatchmakingQueue.ts # 일반전/랭크전 큐, 허용 폭 확대, 팀 밸런싱, 봇 충원
│   ├── persistence/
│   │   ├── types.ts            # MatchStore 등 인터페이스 (deleteAccount, fetchLeaderboard, initialize, flush)
│   │   ├── inMemoryStore.ts    # 인메모리 + 멱등 finalize + 계정 삭제(익명화) 스냅샷 정리
│   │   ├── jsonFileStore.ts    # JSON 파일 영속 구현
│   │   ├── supabaseStore.ts    # 4단계: Supabase REST/RPC MatchStore (fetch 주입 · mock 테스트)
│   │   └── finalize.ts         # computeSettlement / finalizeMatchRecord (Elo·탈주·봇 계수·멱등)
│   └── ...
└── test/
    ├── helpers.ts              # TestClient(실제 ws), autoPlay(PlayerView만 보고 자동 응답), FakeSender
    ├── auth.test.ts            # 로컬 토큰·Supabase JWT·세션 라우팅
    ├── persistence.test.ts     # 인메모리/JSON 저장소, Elo 정산·탈주·멱등성
    ├── matchmaking.test.ts     # 큐 알고리즘·허용 폭·팀 밸런싱·봇 충원·연결 유예
    ├── room.test.ts            # 로비·권위 판정·비공개 패 필터링·퍼징·재접속·타임아웃·탈주·정산
    ├── integration.test.ts     # 실서버(fetch + 실제 WebSocket) 4인 방/랭크 매칭 풀매치·재접속·Elo
    ├── supabaseStore.test.ts   # 4단계: SupabaseMatchStore mock fetch (finalize_match·get_leaderboard·delete_account·오류)
    └── leaderboardAccount.test.ts  # 4단계: GET /leaderboard nickname·fallback, DELETE /account(게스트/JWT/401/연결 종료)
```

엔진 쪽 2단계 보강(워크스페이스 `@trickfour/game-engine`):
- `src/legal.ts` — `getLegalPlays(state, seat)`: 족보 유형별 생성기로 합법 수를 열거(오프턴 폭탄·소원 강제 반영). 테스트에서 2^n 전수 탐색 참조 구현과 완전 일치 교차 검증.
- `src/bot.ts` — `chooseBotAction(state, seat, options)`, `chooseTimeoutAction(state, seat)`, `chooseWish`, `handStrength`, `applyBotAction`. 그랜드/스몰 콜, 교환 3장, 리드/추종, 오프턴 폭탄, 용 양도, 마작 소원 전 페이즈 대응.
- 기존 공개 API·타입·기본 동작은 그대로 유지(기존 99개 테스트 + 신규 18개 = 엔진 117 테스트).

---

## 4. WebSocket 프로토콜 요약 (`PROTOCOL_VERSION = '1.0.0'`)

핸드셰이크: `ws://host:port/ws?token=<토큰>` (또는 `Authorization: Bearer <토큰>`). 연결 직후 서버가 `welcome`을 보내고, 같은 사용자의 진행 중 방/큐가 있으면 자동 재접속합니다. 모든 메시지는 JSON 텍스트 프레임입니다.

### 클라이언트 → 서버

| 메시지 | 설명 |
|---|---|
| `{type:'createRoom', requestId?}` | 친선 방 생성(방장, 좌석 0) → `roomCreated {roomId, inviteCode(6자리), seat}` |
| `{type:'joinRoom', inviteCode, requestId?}` | 초대 코드로 참가(대소문자·공백 무시) → `joined {roomId, seat}` |
| `{type:'leaveRoom', requestId?}` | 나가기. 진행 중 매치면 **탈주 확정**(봇이 대리 완주, 정산 시 페널티) → `roomLeft` |
| `{type:'setReady', ready}` | 로비 준비 상태 |
| `{type:'addBot', seat?}` / `{type:'fillBots'}` / `{type:'removeBot', seat}` | 방장이 빈 자리 봇 추가/충원/제거 |
| `{type:'startMatch', requestId?}` | 방장이 시작(커스텀: 4좌석·사람 전원 준비 필요) |
| `{type:'enqueue', mode:'casual'\|'ranked', allowBotFill?, requestId?}` | 랜덤 매칭 대기 → `queued {ticketId, mode, position}` |
| `{type:'cancelQueue'}` | 대기 취소 → `queueLeft` |
| `{type:'action', actionId, expectedStateVersion?, action}` | 게임 액션. `action`은 `decideGrandCall{call}` / `submitExchange{pick}` / `decideSmallCall{call}` / `playCards{cardIds, wish?}` / `pass` / `chooseDragonGift{targetSeat}` / `beginNextRound` |
| `{type:'requestState'}` | 현재 `roomInfo` + `state` 스냅샷 재요청 |
| `{type:'ping'}` | → `pong {now}` |

### 서버 → 클라이언트

| 메시지 | 설명 |
|---|---|
| `welcome {protocolVersion, rulesetVersion, user}` | 연결 직후 인증 결과 |
| `roomInfo {roomId, inviteCode, mode, hostSeat, started, ended, seats[]}` | 좌석별 닉네임·봇·연결·준비·봇대리·탈주·방장 |
| `roomCreated` / `joined` / `roomLeft` | 로비 응답 |
| `matchStarted {matchId, mode, seats[]}` | 매치 시작(초기 `state`가 이어서 옴) |
| **`state {stateVersion, view: PlayerView}`** | **좌석별 `getPlayerView(state, seat)` 결과만 전송** (타인 손패·덱·타인 교환 선택 절대 미포함) |
| `actionRejected {actionId, code, message}` | 엔진 `GameRuleError.code` 또는 서버 코드(`STALE_STATE`, `DUPLICATE_ACTION`, `NOT_YOUR_TURN`은 엔진 코드, `BOT_CONTROLLED`, `MATCH_NOT_STARTED`, `NOT_IN_ROOM` 등) |
| `turnTimer {seat, seats[], deadlineEpochMs, phase, remainingMs}` | 서버 시계 기준 결정/턴 제한 시간 |
| `bombWindow {openedBy, deadlineEpochMs}` | 새 플레이 직후 오프턴 폭탄 반응 윈도우 안내 |
| `connection {seats:[{seat, connected, botControlled, isBot}]}` | 연결/봇 대리 상태 변화 |
| `matched {roomId, mode, seat}` | 랜덤 매칭 성사(이어서 방 자동 시작) |
| `matchFinalized {matchId, mode, ranked, result, scores, winnerTeam, mmr[], alreadyFinalized}` | 매치 종료·정산 결과 |
| `error {requestId?, code, message}` | 요청 오류 |
| `pong {now}` | 핑 응답 |

### 치트 방지·남용 방지

- **서버 권위 상태**: `GameState`는 `TableRoom` 메모리에만 존재. 클라이언트에는 `PlayerView`만 나갑니다(테스트로 비노출 검증).
- **`stateVersion` 단조 증가**: 성공한 액션마다 +1, `expectedStateVersion`이 다르면 `STALE_STATE` 거부(낡은/중복 액션 차단).
- **`actionId` 멱등**: 최근 512개 actionId를 기억해 중복 전송 거부(`DUPLICATE_ACTION`).
- **액션 재검증**: 임의 `cardIds`/`targetSeat`/형식 오류·잘못된 페이즈도 엔진/라우터가 거부하고 상태는 불변(무작위 퍼징 테스트 120회).
- **입력 제한**: `maxPayload`(기본 16KB), 연결당 초당 메시지 수 제한(`RATE_LIMITED`), 하트비트 ping/pong(응답 없으면 terminate → 연결 끊김 처리).
- **교환 비공개**: 교환 선택은 4명 모두 제출할 때까지 동시 반영(뷰에는 제출 여부만).

---

## 5. 게임 진행·타이머·재접속·봇 대리

| 상황 | 동작 |
|---|---|
| 그랜드 콜 / 교환 / 스몰 콜 | 미결정 사람 좌석 전원에 `callTimeMs` 제한 → 만료 시 기본값 자동 진행(콜 안 함 / 가장 낮은 카드 3장 교환). 경고성 자동 진행이며 봇 전환 없음 |
| PLAY 리드 / 추종 | `turnTimeLeadMs` / `turnTimeFollowMs` 제한. 만료 1회 → `chooseTimeoutAction`(추종은 패스 가능하면 패스, 리드·소원 강제는 가장 낮은 합법 수) 자동 진행 |
| 턴 타임아웃 누적 | 매치 내 `botTakeoverAfterTimeouts`(기본 2)회에 도달하면 해당 좌석 `botControlled=true` → AI 봇이 대리 |
| 용 양도 | `dragonGiftTimeMs` → 첫 상대 좌석으로 양도 |
| 폭탄 윈도우 | 새 플레이 직후 `bombWindow` 메시지로 `bombWindowMs` 안내. 엔진은 트릭이 살아 있는 동안 오프턴 폭탄을 허용하므로 서버는 차례 진행을 막지 않습니다(아래 한계 참고) |
| ROUND_END | `roundEndDelayMs` 후 서버가 자동으로 `beginNextRound`(딜러 회전, 점수 유지). 방장(커스텀)은 `beginNextRound` 액션으로 조기 진행 가능 |
| 연결 끊김 | 좌석·손패·타이머 유지. 사람 좌석은 `connected=false` → `disconnectGraceMs`(기본 30초) 유예 → 미복귀 시 `botControlled=true`(AI 봇 대리) |
| 재접속 | 같은 계정(토큰)으로 새 WebSocket 연결 → 서버가 자동으로 같은 좌석에 복원(`roomInfo`+`state`+`connection`), `botControlled=false`로 **즉시 제어권 반환** |
| 명시적 이탈(`leaveRoom`) | 진행 중이면 즉시 `abandoned=true` + 봇 대리 전환. 해당 좌석은 재접속 불가 |
| 탈주 확정 | 매치 종료 시점에 연결이 끊긴 사람 좌석도 `abandoned=true`로 기록 |
| 매치 종료 | `MATCH_END` → 좌석별 final 뷰 전송 → `finalizeMatchRecord`(멱등) → `matchFinalized` 브로드캐스트 |

---

## 6. 랜덤 매칭 큐

- **일반전(casual)**: MMR 무시, 대기 오래된 순 4명 → 3가지 2:2 분할 중 팀 평균 MMR 차 최소 배치.
- **랭크전(ranked)**: 기준 참가자의 대기 시간으로 `matchmakingTolerance(waitedSeconds, {base:100, growthPerSecond:10, max:600})` 허용 폭을 계산 → 허용 폭 내 4명(가장 가까운 3명) → 팀 밸런싱.
- **AI 봇 충원**
  - 일반전: `allowBotFill` 기본 **ON**, `botFillCasualMs`(기본 20초) 후 대기 순으로 최대 3명 + 봇 → 좌석 0..h-1 사람, 나머지 봇.
  - 랭크전: `allowBotFill` 기본 **OFF**(옵트인). `botFillRankedMs`(기본 60초) 후 사람 2~3명 + 봇 1~2명(팀당 봇 최대 1명: 사람 3명이면 좌석 0·1·2 + 봇 3, 사람 2명이면 좌석 0·1 + 봇 2·3). 사람이 1명뿐이면 계속 대기.
- **이탈/연결**: `cancelQueue` 즉시 제거. 연결이 끊긴 참가자는 매칭 대상에서 빠지고 `queueDisconnectGraceMs`(기본 30초) 유예 후 자동 제거(그 안에 재접속하면 대기 유지).
- **중복 배정 방지**: 매칭 성사 시 큐에서 먼저 제거(동기 콜백) 후 룸 생성. 매칭 룸은 4좌석 채워지는 즉시 자동 시작, 참가자에게 `matched` 전송.

---

## 7. 랭크/전적 정산 (`persistence/finalize.ts`)

- **랭크전(ranked)만 Elo 반영**. 커스텀/일반전은 매치·참가자 기록만 저장(`mmr` 필드 null).
- 팀 Elo는 엔진 `applyTeamElo` 재사용(초기 1200, 최소 100, K=64 배치 10판 미만 → 32, 스케일 400, 무승부 0.5). 봇 좌석은 레이팅이 없고 팀 평균 계산에 고정 1200으로 참여.
- **봇 포함 매치**(`isBotMatch=true`): 사람 변동 계수 **×0.5** (파밍 방지).
- **탈주 규칙**:
  - 탈주자 본인: 결과와 무관하게 **패배 Elo** + 추가 감점 **−10**
  - 같은 팀 팀원: 패배 시 감소 **50% 완화**(최소 −1), 승리 시 정상
  - 탈주 상대 팀: 승리 보상 **상한 +16**
- **멱등성**: `MatchStore.finalizeMatch(settlement)`은 `matchId` 기준 1회만 반영. 두 번째 호출은 `alreadyFinalized=true`와 기존 정산을 반환하며 레이팅·이력·전적을 바꾸지 않습니다. JSON 파일 저장소 재기동 후에도 유지.
- 저장 대상: `matches`(상태·점수·라운드·시드 해시), `match_players`(좌석·프로필·봇·탈주·mmr 전/후/변동), `ratings`(mmr·판수·승수·peak), `rating_events`(원장, `(match_id, profile_id)` 유니크).
- **Supabase PostgreSQL**: [`sql/001_init.sql`](./sql/001_init.sql)
  - 테이블: `profiles`, `matches`, `match_players`, `ratings`, `rating_events`
  - **RLS**: anon/authenticated의 INSERT/UPDATE/DELETE 회수(쓰기는 service role만), authenticated는 프로필 공개 필드·본인 프로필 표시 필드 수정, 리더보드(`ratings`) 읽기, 참가자만 `matches`/`match_players` 읽기(재귀 방지 `is_match_participant` SECURITY DEFINER 헬퍼), 본인 `rating_events`만 읽기
  - `finalize_match(...)` — 멱등 Elo 정산 함수(행 잠금 + `finalized_at` 가드 + `rating_events` 유니크)
  - `delete_account(...)` — 탈퇴 시 `match_players` 익명화, `ratings`/`rating_events`/`profiles`/`auth.users` 삭제 + **계정 삭제 체크리스트** 주석 포함
  - `handle_new_user` 트리거로 `auth.users` 생성 시 기본 프로필 자동 생성

---

## 8. 테스트 (자동 검증)

루트에서 `npm test` → **엔진 117개 + 서버 72개 = 189개** (4단계 신규 22개 포함) 전체 통과 (`npm run typecheck`, `npm run build` 포함).

| 파일 | 개수 | 검증 내용 |
|---|---|---|
| `packages/game-engine/test/legal.test.ts` | 8 | 합법 수 열거: 리드/추종/오프턴 폭탄/소원 강제/개 제약 + 무작위 플레이 경로에서 **2^n 전수 탐색 참조 구현과 완전 일치** |
| `packages/game-engine/test/bot.test.ts` | 10 | 콜·교환·소원·용 양도 휴리스틱, 봇 4명 매치 1000점 완주(여러 시드), 모든 봇 플레이가 합법 수에 포함, 타임아웃 기본 동작 |
| `apps/server/test/auth.test.ts` | 11 | 로컬 토큰 발급/변조 거부, Supabase HS256 JWT(만료·서명·aud·alg·익명), 세션 라우팅, 닉네임 정규화 |
| `apps/server/test/persistence.test.ts` | 10 | Elo +16/−16(정규 K), 무승부, 비랭크 무변동, 봇 계수 ×0.5, 탈주 페널티·팀원 보호·상대 상한, 최소 레이팅, **멱등성**, JSON 재시작 유지 |
| `apps/server/test/matchmaking.test.ts` | 14 | 일반전 4인·8인 중복 없음·취소, 랭크 허용 폭 확대·팀 밸런싱, 봇 충원(일반 기본 ON/랭크 옵트인/팀당 봇 1/1명은 대기), 연결 끊김 유예·재접속 |
| `apps/server/test/room.test.ts` | 11 | 로비(생성/참가/봇/준비/방장 이양), 비공개 패·덱·교환 선택 비노출, 상태 버전·중복 actionId·단계/형식 오류 거부(상태 불변), 무작위 액션 퍼징 120회, 1사람+3봇 완주·커스텀 정산, ROUND_END 자동 다음 라운드, 랭크 Elo·멱등, 탈주 완주·페널티, 끊김→유예→봇 대리→재접속 제어권 반환, 타임아웃 누적 봇 전환 |
| `apps/server/test/integration.test.ts` | 4 | **실제 서버 기동 + fetch/WebSocket**: `/health`, 잘못된 토큰 업그레이드 거부, 친선 방 생성→초대 코드 참가→봇 2 충원→준비/시작→비공개 패 필터링→2사람+2봇 **PlayerView만 보고 매치 완주**→정산·멱등, 랭크 큐→봇 충원 매칭→중간 연결 끊김/자동 재접속→매치 완주→Elo 반영·멱등 |
| `apps/server/test/supabaseStore.test.ts` | 15 | 4단계: PostgREST 클라이언트 헤더·오류, `saveRating`/`saveMatch` upsert(비UUID 게스트는 DB에 쓰지 않음), `finalize_match` RPC 인자 매핑·멱등, `get_leaderboard` RPC·캐시 닉네임, `initialize`, `delete_account` RPC·캐시 익명화, 쓰기 실패 `flush()`, 설정·저장소 자동 선택 |
| `apps/server/test/leaderboardAccount.test.ts` | 7 | 4단계: `GET /leaderboard` nickname/null·원격 우선·실패 시 캐시 fallback, `DELETE /account` 401·게스트 토큰 삭제(레이팅·이력 파기·매치 익명화·WS 연결 종료)·Supabase JWT(sub) 삭제·`/health` store.kind |

---

## 7.1 4단계 — Supabase 실연동 (`SupabaseMatchStore`)

| 항목 | 내용 |
|---|---|
| 선택 | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`가 **둘 다** 있으면 자동 선택 (`createTrickFourServer`), 없으면 `MATCH_STORE_PATH`(JSON) → 인메모리. `GET /health`의 `store.kind`로 확인 (`supabase`/`json`/`memory`) |
| 읽기 | `getRating`, `getLeaderboard`, `getMatch`, `listMatches`, `getFinalizeOutcome`, `getRatingEvents` — 프로세스 캐시에서 즉시 응답 (기동 시 `server.ready()` → `initialize()`가 `ratings`·`profiles`를 REST로 적재) |
| 쓰기 | `saveRating` → `ratings` upsert, `saveMatch` → `matches` + `match_players` upsert, `finalizeMatch` → `finalize_match` RPC (직렬 비동기 큐, 오류는 로그 + `flush()`에서 1회 보고) |
| 리더보드 | `GET /leaderboard` → `get_leaderboard` RPC(닉네임 포함). 실패 시 캐시(닉네임 포함)로 대체 |
| 계정 삭제 | `DELETE /account` (Bearer 토큰 필수) → 진행 중 방/큐/WS 정리 → `store.deleteAccount(userId)` → Supabase는 `delete_account` RPC, 로컬은 스냅샷 익명화 → `{deleted, profileId, deletedAt, anonymizedMatches}` |
| 게스트 주의 | 로컬 게스트 토큰의 `userId`(`guest_...`)는 UUID가 아니므로 DB(uuid 컬럼)에 쓰지 않고 메모리에만 유지합니다. 운영 전적 저장은 Supabase Auth(JWT `sub`=UUID) 사용자 또는 `ALLOW_GUESTS=false` 정책이 필요합니다 (docs/DEPLOY.md 3장) |
| 배포 | `Dockerfile`(멀티스테이지, `node` 사용자, `HEALTHCHECK /health`), 루트 `.dockerignore`, `render.yaml`, `fly.toml` — 시크릿은 환경변수로만 |

---

## 9. 3단계(Expo 모바일 UI) 시작 전 확인 사항

1. **접속 주소**: 로컬 개발은 기기에서 접근 가능한 LAN IP로 `ws://<PC-IP>:2567/ws`, 에뮬레이터는 `10.0.2.2`(Android) / `localhost`(iOS). 운영은 TLS 종료(리버스 프록시) 뒤 `wss://`.
2. **세션 흐름**: 앱 시작 → `POST /auth/guest`(또는 Supabase 로그인 후 JWT) → 토큰을 `expo-secure-store`에 저장 → WS 연결(`?token=`). 재연결 시 같은 토큰이면 서버가 **자동으로 같은 좌석 복원**.
3. **상태 렌더링**: 클라이언트는 `GameState`를 직접 갖지 말고 `state.view`(`PlayerView`)만 렌더링. 합법 수 하이라이트는 뷰의 `hand`/`currentPlay`/`wish`로 로컬 엔진(`getLegalPlays`)을 부분 상태에 적용해 계산 가능(테스트의 자동 응답기가 실제 예시 — `test/helpers.ts` `decideFromView`).
4. **액션 전송**: `expectedStateVersion = state.stateVersion`, `actionId = UUID`. 거부 시 `actionRejected.code` 처리(특히 `STALE_STATE`는 최신 state 재수신 후 재시도, `BOT_CONTROLLED`는 재접속 안내).
5. **남은 UI 결정**: 봇 포함 매치 라벨/`BOT` 배지, 연결 끊김·봇 대리 중 표시(`connection`/`roomInfo.seats[].botControlled`), 매칭 대기 화면(`queued.position`), 초대 코드 공유 딥링크, `turnTimer.deadlineEpochMs` 기준 카운트다운(서버 시계 기준), 폭탄 윈도우 UI.
6. **미구현(후속) 항목**: 항복 투표(`requestSurrender`), 관전/리플레이, 이모트, 채팅·닉네임 금칙어, Redis 매칭 워커, JWKS 비대칭 JWT 검증, 폭탄 윈도우 동안 다음 차례 진행을 실제로 지연하는 게이트, 다중 인스턴스 간 레이팅 캐시 동기화(현재는 단일 인스턴스 기준 캐시 + DB 쓰기).
   - 4단계에서 해소: Supabase Postgres `MatchStore` 구현(`supabaseStore.ts`), `GET /leaderboard` 닉네임(`get_leaderboard` RPC), `DELETE /account` 계정 삭제 API.
7. **환경 변수**: 운영 배포 전 `SESSION_SECRET` 교체, `SUPABASE_JWT_SECRET` 설정, `MATCH_STORE_PATH` 또는 Postgres 저장소 사용, `ALLOW_GUESTS` 정책 결정.

---

## 10. 참고: 2단계 완료 기준 대비

- [x] 사람+봇 혼합 4인 룸 입장 → 그랜드 콜 → 교환 → 플레이(뷰 필터링) → 라운드/매치 정산 완주 (통합 테스트)
- [x] 재접속: 끊김 → 유예 → 봇 대리 → 복귀 시 상태·제어권 복원 (room·integration 테스트)
- [x] 탈주: 타임아웃 누적/명시적 이탈 → 봇 대리 → 탈주 페널티·팀원 보호·Elo 정산(멱등)
- [x] 매칭 워커: 중복 배정 없음·허용 폭 확대·팀 밸런싱·봇 충원 옵션
- [x] 액션 퍼징: 임의 카드/좌석/형식에서 상태 불변·오류 코드 반환
- [x] RLS·계정 삭제 함수·멱등 정산 SQL 마이그레이션 작성(클라우드 적용은 배포 단계)
- [ ] Redis/Supabase 실서비스 연결 및 부하 테스트(외부 계정·배포가 필요한 3단계 이후 작업)
