# 트릭포 (TrickFour)

> 4명이 2:2 팀을 이뤄 56장 덱으로 **1000점**을 먼저 달성하는 온라인 카드게임 — 지인·커뮤니티 무료 공개, 랜덤 매칭·랭크전 지원.

**트릭포(TrickFour)** 는 Expo(React Native) 모바일 앱 + Node.js 실시간 서버 + Supabase 백엔드로 구성되는 프로젝트입니다.
이 저장소는 **1단계(설계 문서 + 공유 TypeScript 게임 엔진 + 단위 테스트)**, **2단계(실시간 방·매칭·랭크 서버 + AI 봇 대리 + Supabase SQL 스키마)**, **3단계(Expo 모바일 UI 프로토타입 + 오프라인 AI 연습 모드)**, **4단계(Supabase 실 DB 저장소·계정 삭제 API·배포 구성·브랜딩 에셋·법무/스토어 출시 문서)**, **웹 우선 출시(웹 정적 배포 설정·PWA 매니페스트·모바일 웹 최적화·웹 배포 가이드)**, **5단계(클랜 시스템 + 조장 선정·스네이크 드래프트·기간제 내전 리그)**, **6단계(리그 자동 2:2 매칭·실제 내전 규정 엔진·명예의 전당)**, **7단계(포스트시즌 조장 엔트리 선별·세트/에결 시리즈·최소 판수 자격·지각/베네핏/패널티)** 산출물을 포함합니다.

> **🌐 웹 우선 출시(Web-first)**: 앱 설치 없이 브라우저에서 바로 플레이 — Vercel에 GitHub 저장소를 연결하면 5~10분 만에 공개 URL이 생기고, 서버 없이도 **혼자 연습(AI 3명)** 이 바로 동작합니다(온라인 멀티플레이·랭크전은 게임 서버 + `EXPO_PUBLIC_SERVER_URL` 연결 후). 단계별 안내는 [`docs/WEB_DEPLOY.md`](docs/WEB_DEPLOY.md).

| 항목 | 값 |
|---|---|
| 표시명 | 트릭포 / **TrickFour** |
| 저장소 | `trick-four` — https://github.com/iklpo67-dotcom/trick-four |
| 공유 엔진 패키지 | `@trickfour/game-engine` |
| 규칙 버전 | `trickfour-classic-v1` |
| 문서 | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/RULES.md`](docs/RULES.md) · [`docs/DEPLOY.md`](docs/DEPLOY.md) |
| 웹 배포 | [`docs/WEB_DEPLOY.md`](docs/WEB_DEPLOY.md) — Vercel(추천)·Cloudflare Pages·Netlify·PWA 홈 화면 추가 |
| 출시 문서 | [`docs/PRIVACY_POLICY.md`](docs/PRIVACY_POLICY.md) · [`docs/TERMS_OF_SERVICE.md`](docs/TERMS_OF_SERVICE.md) · [`docs/STORE_LISTING.md`](docs/STORE_LISTING.md) |

---

## 한눈에 보기

- **1단계 완료**: 아키텍처 설계서, 확정 룰셋, 공유 게임 엔진(56장 덱 · 족보 · 점수 · 4인 상태 머신 · 뷰 필터링 · 팀 Elo), 단위 테스트 99개.
- **2단계 완료**: `@trickfour/server` 실시간 서버(`ws` WebSocket) — 친선 방(초대 코드)·4인 룸, 랜덤 매칭 큐(일반전/랭크전·Elo 허용 폭·AI 봇 충원), 서버 권위 판정·좌석별 `PlayerView` 동기화, 턴 타이머·재접속 유예·AI 봇 대리·탈주 페널티, 멱등 Elo 정산, `/health`, Supabase PostgreSQL 스키마·RLS·계정 삭제 함수([`apps/server/README.md`](apps/server/README.md)). 엔진에 합법 수 열거 `getLegalPlays` 와 휴리스틱 봇 `chooseBotAction` 추가.
- **3단계 완료(UI 프로토타입)**: `@trickfour/mobile` Expo(React Native) 앱 — 홈/로비(게스트 세션·MMR/티어 요약), 매칭 대기(순서·경과·봇 충원 옵션), 친선 방 대기실(6자리 초대 코드·4좌석·봇/준비/시작), 게임 테이블(좌석 배지·트릭 영역·손패/합법 수 힌트·턴 타이머·교환/콜/소원/용 양도·라운드/매치 결과), 랭킹/전적(리더보드), 설정(서버 주소·진동/효과·룰 요약·계정 삭제 안내). 서버 없이 **1인 + AI 3명 오프라인 연습**을 바로 플레이하며, `@trickfour/server` WebSocket에 연결해 친선 방·랜덤 매칭도 동작([`apps/mobile/README.md`](apps/mobile/README.md)).
- **4단계 완료(배포·출시 준비)**: `SupabaseMatchStore`(REST/RPC `finalize_match`·`get_leaderboard`·`delete_account`, fetch 기반) 자동 선택, `GET /leaderboard` 닉네임 포함, `DELETE /account` 인증 삭제 API, 앱 내 리더보드 닉네임 표시·계정 삭제 서버 연동·약관/개인정보/오픈소스 라이선스 시트, `Dockerfile`·`render.yaml`·`fly.toml`·`docs/DEPLOY.md`, 자체 제작 아이콘/적응형/스플래시/파비콘 + `eas.json`(1.0.0), 개인정보처리방침·이용약관·스토어 메타데이터 문서. 외부 계정 생성·클라우드 배포·스토어 제출은 남겨 두었습니다(6장 체크리스트).
- **웹 우선 출시(Web-first)**: `vercel.json`·`netlify.toml`·`apps/mobile/public/_redirects` 정적 배포 설정, PWA `manifest.json`·아이콘(192/512/apple-touch)·한국어 `index.html` 템플릿, 배포 도메인에서 서버 미설정 시 “혼자 연습(AI 3명) 바로 가능 + 온라인은 서버 연결 후” 안내, `.github/ci/deploy-web.yml` 웹 빌드 검증 CI 템플릿(`.github/workflows/`에 복사 시 자동 실행), `docs/WEB_DEPLOY.md` 가이드. 4문양 색 대비 강화, 설정·홈 룰 요약(그랜드/스몰 콜·특수패 4종·폭탄·원투) 보강.
- **5단계 완료(클랜·드래프트 내전 리그)**: 클랜(생성 · 6자리 초대 코드 · 공개/승인제 가입 · 클랜장/부클랜장/멤버 역할 · 공지 · 초대 코드 복사) + 기간제 내전 리그(`RECRUITING → DRAFTING → ACTIVE → COMPLETED`) — 참가 신청, 조장 지정, **스네이크 드래프트**(2/3/4팀 순서 자동, 차례 조장만 지명·관리자 대리 지명, 전원 배정 시 자동 `ACTIVE` + 라운드 로빈 대진표), 경기 결과 입력·수정, 순위표(승 3·무 1·패 0, 득실차, 상대 전적 타이브레이크), 우승 팀 배지. **팀당 인원 상한 없음 · 팀 수는 2 이상 자유** · 드래프트는 남은 풀 0명까지 전원 배정 · **진행 중 새 클랜원 팀 추가는 `allowMidLeagueJoin` 옵션(기본 false, 리그 만들기/설정에서 토글)**. REST API(`GET/POST /clans`, `POST /clans/join`, `/leagues/:id/...`), `ClanStore`(InMemory/JsonFile), Supabase SQL [`apps/server/sql/003_clans_and_leagues.sql`](apps/server/sql/003_clans_and_leagues.sql), 모바일 **클랜 탭**(`ClanScreen`·`LeagueScreen`), 서버 없이 바로 되는 **클랜·드래프트 체험 모드**(샘플 멤버 8명).
- **6단계 완료(리그 자동 매칭·규정 엔진)**: 리그 전용 자동 2:2 페어 매칭(혼자/2인 페어·도감 태그·FIFO 선대기 15분), 깐부 하루 2회(KST)·최대 판수 제한(차단/페널티), 개인·조별 승점 자동 계산(도감 +10/+7·마일스톤 +3), 탈주/재난 판정, 명예의 전당, SQL `004_league_rules_and_hall_of_fame.sql`.
- **7단계 완료(포스트시즌 엔트리·세트/에결)**: 정규 리그 종료 후 클랜 관리자가 포스트시즌 시작 → 인원별 자동 포맷(19명+ 9판5선 / 17~18 9판5선+에결 / 15~16 7판4선 / 13~14 7판4선+에결 / 13명 미만 커스텀 5판3선)으로 정규 순위 기반 토너먼트 시리즈 생성. **조장 엔트리(라인업) 선별**(세트별 2인 페어 + 에결 멤버, 같은 조 소속·본인 팀 조장만·중복 출전 차단/허용·최소 7판 자격 배지·관리자 예외), **세트 결과**(점수 + ±100 베네핏/패널티 + 지각 5분 -100점 / 15분 탈주패 → 보정 점수로 세트 승자·선승 시 시리즈 자동 종료·결승 자동 생성), **순위별 베네핏/패널티 초안**(1등조 2개 조합 금지 + 랜덤 2게임 +100 / 3등조 랜덤 3게임 -100, 2등조와 100점 차이당 +1게임 / 4개 조 이상 꼴등조 전 경기 -100), **포스트시즌 화공 필수 안내**, SQL `005_postseason.sql`.
- **테스트 상태**: `npm test` — 엔진 176개 + 서버 99개 + 모바일 138개 = **413개 테스트 전부 통과** (`npm run typecheck` · `npm run build` · `npm run export:mobile:web` 포함, Expo 웹 번들·PWA 산출물 검증 완료).
- **다음 단계(사용자 작업)**: 웹 우선 출시 — Vercel에 저장소 연결 → 공개 URL 생성([`docs/WEB_DEPLOY.md`](docs/WEB_DEPLOY.md)) → 온라인 기능은 Supabase 프로젝트·SQL(001→002→003→004→005) → Fly.io/Render 게임 서버 → `EXPO_PUBLIC_SERVER_URL` 설정([`docs/DEPLOY.md`](docs/DEPLOY.md)) → 스토어 출시는 EAS 빌드·개발자 계정·심사 제출([`docs/STORE_LISTING.md`](docs/STORE_LISTING.md)).

---

## 저장소 구조

```
.
├── README.md
├── package.json                 # npm workspaces (packages/*, apps/server, apps/mobile)
├── tsconfig.base.json
├── .gitignore / .dockerignore
├── render.yaml                  # Render Blueprint 배포 예시 (4단계)
├── vercel.json                  # 웹 우선 출시: Vercel 정적 배포 (build:web → apps/mobile/dist, SPA fallback, 보안 헤더)
├── netlify.toml                 # 웹 우선 출시: Netlify 대안 배포 설정
├── .github/ci/deploy-web.yml    # 웹 빌드 검증 CI 템플릿(push 시 typecheck·test·build·export·산출물 검사 — .github/workflows/ 에 복사하면 활성화)
├── docs/
│   ├── ARCHITECTURE.md          # 시스템 구조·상태 머신·치트 방지·매칭/랭크·출시 체크리스트
│   ├── RULES.md                 # 트릭포 룰셋 v1 (엔진 판정의 단일 기준)
│   ├── DEPLOY.md                # 4단계: Supabase → Fly.io/Render → 앱 운영 URL 전환 가이드
│   ├── WEB_DEPLOY.md            # 웹 우선 출시: Vercel/Cloudflare Pages/Netlify 배포·PWA 홈 화면 추가 가이드
│   ├── PRIVACY_POLICY.md        # 개인정보처리방침 (한국어)
│   ├── TERMS_OF_SERVICE.md      # 이용약관 (한국어)
│   └── STORE_LISTING.md         # 스토어 메타데이터·스크린샷·Data Safety/App Privacy
├── packages/
│   └── game-engine/             # @trickfour/game-engine — 1단계 + 2단계 보강(legal/bot)
│       ├── src/
│       │   ├── seats.ts         # 좌석·팀 규약 (0·2 vs 1·3)
│       │   ├── cards.ts         # 56장 덱, 문양(해·달·별·구름), 카드 점수
│       │   ├── combos.ts        # 족보 판정/비교, 폭탄, 봉황, 소원 이행 판정
│       │   ├── scoring.ts       # 라운드 점수 정산 (꼴찌 이관·더블 승리·콜 보너스)
│       │   ├── game.ts          # 4인 상태 머신 (순수 리듀서 + GameRuleError)
│       │   ├── view.ts          # 플레이어별 뷰 필터링 (치트 방지)
│       │   ├── legal.ts         # 2단계: 합법 수 열거 getLegalPlays
│       │   ├── bot.ts           # 2단계: 휴리스틱 봇 chooseBotAction / chooseTimeoutAction
│       │   ├── rating.ts        # 팀 Elo/MMR, 매칭 허용 폭
│       │   ├── clanLeague.ts    # 5~7단계: 클랜 내전 리그 공용 순수 로직 (스네이크 드래프트·라운드 로빈·순위표·규정·자동 매칭·포스트시즌 엔트리/세트/에결/베네핏)
│       │   ├── rng.ts           # 시드 RNG·셔플
│       │   └── index.ts         # 공개 API
│       └── test/                # Vitest 단위 테스트
└── apps/
    ├── server/                  # @trickfour/server — 2~7단계 (README·sql/.env.example·Dockerfile·fly.toml)
    │   ├── sql/001_init.sql     # 테이블·RLS·finalize_match·delete_account
    │   ├── sql/002_leaderboard_and_account.sql  # 4단계: get_leaderboard RPC·인덱스·RLS 검증
    │   ├── sql/003_clans_and_leagues.sql        # 5단계: 클랜·내전 리그 9개 테이블·제약·RLS·계정 삭제 처리 안내
    │   ├── sql/004_league_rules_and_hall_of_fame.sql  # 6단계: 규정·자동 매칭·명예의 전당
    │   ├── sql/005_postseason.sql               # 7단계: 포스트시즌 시리즈·세트 결과·조장 엔트리 테이블·제약·RLS
    │   └── src/clans/           # 5~7단계: ClanStore(InMemory/JsonFile)·ClanService·REST 라우터
    └── mobile/                  # @trickfour/mobile — 3~7단계 Expo 앱 + 웹/PWA(public/manifest.json·_redirects·index.html·icons, src/·test/·assets/·eas.json·scripts/README)
```

---

## 빠른 시작

요구 사항: **Node.js 20 이상**, npm 10 이상.

```bash
# 저장소 루트에서
npm install          # 워크스페이스 의존성 설치 (엔진·서버)

npm run typecheck    # tsc --noEmit (game-engine + apps/server + apps/mobile)
npm test             # Vitest 전체 실행 (엔진 176 + 서버 99 + 모바일 138 = 413 tests)
npm run build        # game-engine 빌드 → apps/server 빌드
npm run build:web    # 웹 우선 출시: game-engine 빌드 → Expo 웹 export → apps/mobile/dist (정적 배포 산출물)
npm run dev:server   # 서버 빌드 후 기동 (기본 http://0.0.0.0:2567, /health)
npm run dev:mobile   # Expo 모바일 앱 개발 서버 (별도 터미널; 오프라인 연습은 서버 없이도 가능)

# 4단계: Docker 이미지 / 브랜딩 에셋 재생성
# docker build -f apps/server/Dockerfile -t trickfour-server .
python3 apps/mobile/scripts/generate_brand_assets.py   # icon/adaptive-icon/splash-icon/favicon → apps/mobile/assets/
```

- 엔진만 실행하려면: `cd packages/game-engine && npx vitest run`
- 서버만 실행/테스트: `npm run test --workspace @trickfour/server` · `npm run typecheck --workspace @trickfour/server` · `npm run build --workspace @trickfour/server`
- 모바일만 테스트/타입체크: `npm run test --workspace @trickfour/mobile` · `npm run typecheck --workspace @trickfour/mobile` · 웹 번들 `npm run build:web` (또는 `NODE_OPTIONS=--max-old-space-size=1024 npm run export:mobile:web`)
- 테스트 감시 모드: `npm run test:watch --workspace @trickfour/game-engine`
- 서버 상세(프로토콜·환경변수·SQL·4단계 Supabase 저장소): [`apps/server/README.md`](apps/server/README.md)
- 모바일 상세(화면·서버 주소 설정·오프라인 연습·브랜딩 에셋·검증 결과): [`apps/mobile/README.md`](apps/mobile/README.md)
- 배포·출시 준비: [`docs/DEPLOY.md`](docs/DEPLOY.md) · [`docs/STORE_LISTING.md`](docs/STORE_LISTING.md)

---

## 게임 엔진 (`@trickfour/game-engine`)

규칙 판정을 클라이언트와 서버가 **같은 코드**로 수행하도록 만든 순수 TypeScript 라이브러리입니다.
네트워크·DB·시간·난수에 의존하지 않으며(난수는 주입), 상태는 직렬화 가능한 객체입니다.

### 구현된 룰 범위

| 구분 | 내용 |
|---|---|
| 덱 | 56장 = 일반 4문양(해 SUN · 달 MOON · 별 STAR · 구름 CLOUD) × 2~A + 특수 4종(마작 MAHJONG · 개 DOG · 봉황 PHOENIX · 용 DRAGON) |
| 족보 | 싱글, 개, 페어, 트리플, 풀하우스, 연속 페어(계단), 스트레이트(5장+), 폭탄(포카드 / 스트레이트 플러시) |
| 특수 규칙 | 봉황 와일드(폭탄 불가 · 단일 시 직전+0.5 · 용 못 이김), 마작 소원(2~A, 이행 강제 · 오프턴 폭탄 예외), 개(리드 전용 → 파트너 리드), 용(최강 단일 · 트릭 상대 양도), 오프턴 폭탄 인터럽트 |
| 점수 | 5=+5, 10=+10, K=+10, 용=+25, 봉황=−25 (덱 합계 100) · 꼴찌 손패→상대 / 꼴찌 트릭→첫 아웃 팀 · 더블 승리 200 고정 · 그랜드 콜 ±200 · 스몰 콜 ±100 |
| 상태 머신 | `GRAND_CALL` → `EXCHANGE` → `SMALL_CALL` → `PLAY` ↔ `DRAGON_GIFT` → `ROUND_END` → (다음 라운드) / `MATCH_END` (목표 1000점) |
| 뷰 | `getPlayerView(state, seat)` — 타인 손패·남은 덱·타인 교환 선택 비노출 |
| 레이팅 | 팀 Elo(`applyTeamElo`: K=64 배치 / K=32 정규, 스케일 400, 최소 100), 매칭 허용 폭(`matchmakingTolerance`) |

자세한 판정 기준과 변형 규칙 결정은 [`docs/RULES.md`](docs/RULES.md)에 있습니다.

### 사용 예시

```ts
import {
  createMatch, decideGrandCall, submitExchange, decideSmallCall,
  playCards, pass, chooseDragonGift, getPlayerView,
} from '@trickfour/game-engine';

// 1) 매치 시작 (서버: CSPRNG 또는 시드/덱 주입)
let state = createMatch({ seed: 20261227 });          // GRAND_CALL, 각 8장

// 2) 그랜드 콜 (8장 확인 후) — 4명 모두 결정하면 6장 추가 배분 → EXCHANGE
state = decideGrandCall(state, 0, false);
state = decideGrandCall(state, 1, false);
state = decideGrandCall(state, 2, false);
state = decideGrandCall(state, 3, false);

// 3) 카드 교환 — 각자 다른 세 명에게 1장씩 (4명 제출 시 동시에 교환)
const pick0 = { toNext: 'SUN-2', toPartner: 'MOON-5', toPrevious: 'STAR-9' };
state = submitExchange(state, 0, pick0);
// ... 1,2,3번 좌석 제출 후 → SMALL_CALL

// 4) 스몰 콜 → PLAY (마작 보유자가 첫 리드)
state = decideSmallCall(state, 0, false); // ...

// 5) 플레이 — 액션은 새 상태를 반환, 위반 시 GameRuleError(code) throw
state = playCards(state, state.turnSeat, ['MAHJONG'], { wish: 8 });
state = pass(state, state.turnSeat);

// 6) 클라이언트에 보낼 뷰 (좌석별로 다름)
const viewForSeat0 = getPlayerView(state, 0);
```

> `createMatch`·`playCards` 등은 **불변(immutable)** 입니다. 원본 상태를 수정하지 않고 새 상태를 돌려주며,
> 규칙 위반 시 `GameRuleError`(예: `NOT_YOUR_TURN`, `MUST_FULFILL_WISH`, `DOES_NOT_BEAT`, `PHOENIX_IN_BOMB`)를 던집니다.

### 주요 공개 API

- **매치/라운드**: `createMatch`, `beginNextRound`, `decideGrandCall`, `submitExchange`, `decideSmallCall`, `playCards`, `pass`, `chooseDragonGift`, `determineMatchWinner`
- **족보/비교**: `detectCombo`, `evaluatePlay`, `canBeat`, `bombStrength`, `canFulfillWish`, `comboContainsNaturalRank`, `handContainsNaturalRank`
- **점수**: `calculateRoundScore`, `cardPoints`, `cardsPoints`
- **뷰**: `getPlayerView`
- **레이팅**: `applyTeamElo`, `expectedScore`, `kFactorFor`, `matchmakingTolerance`
- **유틸**: `createDeck`, `getCardById`, `sortHand`, `createSeededRng`, `shuffle`
- **타입**: `GameState`, `GamePhase`, `PlayerView`, `Combo`, `RoundResult`, `GameRuleError`, `ExchangePick`, `PlayOptions` 등

---

## 6단계: 리그 자동 매칭·규정 엔진 (요약)

5단계의 클랜·드래프트 리그 위에 실제 35~39회 내전 운영 규정을 자동화했습니다.

- **공용 엔진 (`packages/game-engine/src/clanLeague.ts`)**
  - `LeagueRules` 기본값: 승 +3 / 무 +1 / 패 -1, 도감 완성 +10(탈주·강퇴 인원 제외 시 +7), 10경기 마일스톤 +3, 깐부 하루 2회(KST 00:00 리셋), 개인 최대 80판, 선대기 15분, 재난/버그 무효 기준 500점
  - `calculateLeaguePlayerPoints`: 기본 승패점 + 도감 진행도·보너스 + 마일스톤 + 깐부 반복 페널티(승 -8 / 패 -5) + 최대 판수 초과 페널티(-10) 자동 합산
  - `getPostseasonFormat`: 19명+ 9판 5선 / 17~18명 9판 5선+에결 / 15~16명 7판 4선 / 13~14명 7판 4선+에결 / 13명 미만 커스텀·모집 안내
  - `draftLastRoundStartTeamIndex`(예: 4조에서 마지막 픽은 3조부터), `endsAt` 이전 시작 경기(`startedAt <= endsAt`) 인정, `resolveLeagueMatch`(일반/탈주 몰수/재난 무효), `HallOfFameEntry`
- **서버 (`apps/server/src/clans/leagueQueue.ts` + REST API)**
  - `POST /leagues/:leagueId/queue/join` (`mode: solo|pair`, `partnerId?`, `isDexMatch?`), `POST /leagues/:leagueId/queue/leave`, `GET /leagues/:leagueId/queue`
  - 매칭 성사 시 2:2 게임 방(`TableRoom`)을 자동 생성하고, 경기 종료 정산 시 결과를 리그에 자동 기록해 순위표·개인/조별 승점·도감을 갱신
  - `POST /leagues/:leagueId/matches/:matchId/resolve` (일반/탈주/재난 판정), `GET|POST /clans/:id/hall-of-fame`
- **모바일 (`apps/mobile`)**
  - 리그 화면: 자동 매칭(혼자/2인 페어·도감 태그·남은 판수·오늘 깐부 잔여 횟수·선대기 큐 현황), 개인 승점·도감 랭킹, 조별 규정 승점, 규정·포스트시즌·운영진 규정 카드, 규정 수정 모달
  - 클랜 화면: 명예의 전당 조회·등록 모달. 서버 없는 체험 모드에서도 자동 매칭·깐부 제한·최대 판수·도감·재난/탈주 판정·명예의 전당 시뮬레이션 가능
- **SQL 마이그레이션**: [`apps/server/sql/004_league_rules_and_hall_of_fame.sql`](apps/server/sql/004_league_rules_and_hall_of_fame.sql) — `clan_leagues.rules_json`, 매치 `is_dex_match`/`status_type`/`started_at`, `partner_pair_logs`, `clan_hall_of_fame` 테이블 및 RLS

---

## 7단계: 포스트시즌 엔트리·에결·지각/베네핏 (요약)

정규 리그 종료(`COMPLETED`) 후 내전 규정 4번 포스트시즌을 완전 반영했습니다. 서버 `ClanStore` 스냅샷 `postseason[leagueId]` 에 영속화됩니다.

- **공용 엔진 (`packages/game-engine/src/clanLeague.ts`)**
  - `startPostseason`: 정규 순위 기반 대진 생성(2개 조 = 결승 1시리즈 / 3개 조 = 2위 vs 3위 준결승 → 결승 / 4개 조 이상 = 1위 vs 4위 · 2위 vs 3위 준결승 → 결승). 인원별 자동 포맷(`getPostseasonFormat`: 19명+ 9판5선 / 17~18 9판5선+에결 / 15~16 7판4선 / 13~14 7판4선+에결 / 13명 미만 커스텀 기본 5판3선, 판수·선승·에결 옵션으로 변경 가능)
  - `submitPostseasonLineup`: 조장(또는 클랜장/부클랜장 대리)의 **세트별 2인 페어** + **에결 멤버** 제출 — 같은 조 소속 검증(`NOT_PARTICIPANT`), 본인 팀 아닌 선별 차단(`FORBIDDEN`), 같은 세트 중복 불가, 시리즈 내 동일 멤버 중복 출전 차단(`allowDuplicateSetPlayers` 기본 false) / 허용 시 경고, **최소 출전 판수**(`minGamesForPostseason` 기본 **7판**) 자격 미달 차단(`INELIGIBLE_PLAYER`) + 관리자 예외 허용 옵션
  - `recordPostseasonSetResult`: 점수 + **베네핏/패널티 보정**(`adjustmentA/B`, ±100) + **지각 판정**(`lateMinutes`: 5분 이상 `-100점`, 15분 이상 탈주패) + 적용된 순위별 베네핏/패널티 자동 보정을 합산한 `effectiveScore` 로 세트 승자 결정 → `winsRequired` 선승 시 시리즈 자동 종료. 에결 O 포맷은 정규 세트(`maxSets - 1`) 동점일 때만 에결 세트(`maxSets`)를 입력할 수 있고, 에결 승자가 시리즈를 가른다. 준결승이 모두 끝나면 결승 시리즈가 자동 생성되고 결승 승자가 포스트시즌 우승(`championTeamId`)이 된다.
  - `generatePostseasonModifiers` / `applyPostseasonModifiers`: 순위별 베네핏/패널티 자동 초안 — 🥇 **1등조** `2개 조합 금지` 메모 + 랜덤 2게임 +100점, 🥉 **3등조** 랜덤 3게임 -100점(2등조와 100점 차이당 패널티 +1게임), 4개 조 이상 진행 시 **꼴등조** 모든 경기 -100점. 관리자가 확인·수정·적용하면 이미 입력된 세트에도 소급 반영된다.
  - `voiceChatRequired`(기본 true)와 **포스트시즌 화공 필수 안내** 문구, `buildPostseasonView`(시리즈 스코어보드 라벨 예: `1조 3 : 2 2조 (7판 4선 + 에결 O)`, 자격 현황, 엔트리 경고, 베네핏/패널티)
- **서버 (`apps/server/src/clans/`)**
  - REST API: `POST /leagues/:leagueId/postseason/start`, `GET /leagues/:leagueId/postseason`, `POST /leagues/:leagueId/postseason/:seriesId/lineup`, `POST /leagues/:leagueId/postseason/:seriesId/sets/:setNumber/result`, `POST /leagues/:leagueId/postseason/:seriesId/modifiers`
  - `ClanStore` 스냅샷에 `postseason` 추가(JsonFile 저장소 재시작 후에도 유지)
- **모바일 (`apps/mobile`)**
  - 리그 화면 **🔥 포스트시즌** 패널: 시리즈 스코어보드·화공 필수 배지, **조장 엔트리 선별 모달**(세트별 2인 페어 선택·에결 멤버·자격 ✅/⚠️ 배지), **세트 결과 모달**(점수 + 지각 없음/5분 -100/15분 탈주패 + ±100 보정), **순위별 베네핏/패널티 카드**(확인·적용 모달), 자격 현황 카드
  - `localClanDemo` 체험 모드: 포스트시즌 시작 → 조장 엔트리 선별 → 세트 결과 → 결승 → 우승 확정 시뮬레이션
- **SQL 마이그레이션**: [`apps/server/sql/005_postseason.sql`](apps/server/sql/005_postseason.sql) — `clan_postseason_series`, `clan_postseason_sets`, `clan_postseason_lineups` 테이블과 `clan_leagues` 포스트시즌 컬럼, 체크 제약·RLS. 적용 순서: `001 → 002 → 003 → 004 → 005`

---

## 아키텍처 문서 안내 (`docs/ARCHITECTURE.md`)

1. 개요와 목표 · 2. 확정 브랜딩/식별자 · 3. 모노레포 구조
4. 전체 시스템 구조(클라이언트 · 실시간 서버 · 매칭 큐 · Supabase DB/Auth/Edge · 시퀀스 다이어그램)
5. **상표/저작권 안전 가이드**(원작 명칭·일러스트 미사용, 자체 문양/문안, 상표 검색 체크리스트)
6. **4인 실시간 게임 상태 머신**(페이즈 · 전이 표 · 엣지 케이스 · 뷰 모델 · 시드 리플레이)
7. **치트 방지 설계**(서버 권위 판정 · 좌석별 뷰 필터링 · 액션 검증/멱등 · 담합/매크로 대응)
8. **랜덤 매칭 · 랭크전 설계**(Elo/MMR 계산식 · 큐 알고리즘 · AI 봇 대체 · 탈주/잠수 대리 플레이 및 페널티)
9. **스토어 출시 체크리스트**(Google Play / Apple App Store / 한국 KR 추가 요건 · 개인정보처리방침 · 계정 삭제)
10. 2단계 실시간 프로토콜 초안 · 11. 로드맵과 리스크

---

## 로드맵

| 단계 | 내용 | 상태 |
|---|---|---|
| **1단계** | 설계 문서 + 공유 게임 엔진 + 단위 테스트 + 공개 저장소 초기 커밋 | ✅ 완료 |
| **2단계** | 실시간 매칭·랭크 서버 — `ws` WebSocket 룸(친선 초대 코드·랜덤 매칭), Supabase Auth JWT 어댑터, 멱등 Elo 정산, 턴 타이머·재접속·AI 봇 대리·탈주 페널티, 매칭 큐(허용 폭·봇 충원), PostgreSQL 스키마·RLS·계정 삭제 SQL, 실소켓 통합 테스트 | ✅ 완료 ([`apps/server/README.md`](apps/server/README.md)) |
| **3단계** | Expo 모바일 UI 프로토타입 — 홈/매칭/친선 방/게임 테이블/랭킹/설정, 오프라인 AI 연습, WebSocket 클라이언트, 자체 문양 테마, 자동 검증(모바일 74 테스트·웹 번들) | ✅ 프로토타입 완료 ([`apps/mobile/README.md`](apps/mobile/README.md)) |
| **4단계** | 배포·실 DB·스토어 준비 — `SupabaseMatchStore`(REST/RPC finalize_match·get_leaderboard·delete_account), `GET /leaderboard` 닉네임, `DELETE /account`, 앱 리더보드 닉네임·계정 삭제 서버 연동·약관/개인정보/라이선스 시트, Dockerfile·render.yaml·fly.toml·DEPLOY.md, 자체 아이콘/스플래시/파비콘·eas.json(1.0.0), 개인정보처리방침·이용약관·스토어 문서 | ✅ 코드·에셋·설정·가이드 완료 (외부 계정·배포·제출은 사용자 작업) |
| **5단계** | 클랜 시스템 + 조장 선정·스네이크 드래프트·기간제 내전 리그 — 클랜(초대 코드·공개/승인제·역할·공지), 리그 상태 머신·라운드 로빈 대진표·순위표, REST API·ClanStore·SQL(`003_clans_and_leagues.sql`), 모바일 클랜 탭·리그 화면, 서버 없는 체험 모드. 팀당 인원 상한 없음 · 팀 수 2 이상 자유 · 진행 중 새 클랜원 추가는 `allowMidLeagueJoin`(기본 false) | ✅ 완료 |
| **6단계** | 리그 전용 자동 2:2 페어 매칭 + 실제 내전 규정 자동화 — 혼자/2인 페어 대기, 같은 조 상대 금지, FIFO 선대기(15분), 도감 경기 태그, 깐부 하루 2회(KST)·최대 판수 제한(차단/페널티), 개인·조별 포인트 자동 계산(도감 +10/+7·10경기 마일스톤 +3·초과 페널티), 탈주/재난 판정, 포스트시즌 자동 포맷, 명예의 전당, SQL(`004_league_rules_and_hall_of_fame.sql`), 모바일 리그/클랜 UI, 체험 모드 시뮬레이션 | ✅ 완료 |
| **7단계** | 포스트시즌 조장 엔트리(라인업) 선별·세트/에결 시리즈·최소 판수 자격·지각/베네핏/패널티 — 순위 기반 토너먼트, 세트별 2인 페어·에결 멤버, 중복 출전 차단/허용, 5분 -100점/15분 탈주패, 1등조 2개 조합 금지+랜덤 2게임 +100 / 3등조 랜덤 3게임 -100 / 꼴등조 전 경기 -100, 화공 필수 안내, SQL(`005_postseason.sql`), 모바일 포스트시즌 패널, 체험 모드 시뮬레이션 | ✅ 완료 |
| **출시 후(선택)** | 시즌·관전/리플레이·친구·고급 봇·다국어, Supabase Auth(Apple/Google) 앱 연동, 사운드·애니메이션 | 🔜 |

---

## 4단계: 배포·출시 준비 (무엇이 준비됐고, 사용자가 할 일은?)

### 저장소에 포함된 것 (완료)

| 영역 | 산출물 |
|---|---|
| 실 DB 어댑터 | `apps/server/src/persistence/supabaseStore.ts` (`SupabaseMatchStore` — Node `fetch`만으로 PostgREST/RPC 호출, 쓰기 직렬 큐 + `flush()`), `sql/002_leaderboard_and_account.sql` (`get_leaderboard` RPC·인덱스·RLS 검증) |
| API | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 가 있으면 자동 Supabase 저장소 선택, `GET /leaderboard`에 `nickname`, `DELETE /account`(Bearer 세션 토큰 본인 계정 삭제) |
| 모바일 | 리더보드 닉네임 표시(fallback: ID 축약), 설정의 계정 삭제 → `DELETE /account` 연동, 이용약관·개인정보처리방침·오픈소스 라이선스 시트, `EXPO_PUBLIC_SERVER_URL` 지원 |
| 배포 구성 | `apps/server/Dockerfile`(멀티스테이지·non-root·HEALTHCHECK `/health`), `.dockerignore`, `render.yaml`, `apps/server/fly.toml`, `docs/DEPLOY.md` |
| 브랜딩 | `apps/mobile/assets/{icon,adaptive-icon,splash-icon,favicon}.png` (Pillow 스크립트 `apps/mobile/scripts/generate_brand_assets.py`), `app.json` 연결·버전 1.0.0·권한 최소화, `eas.json`(development/preview/production) |
| 법무·출시 | `docs/PRIVACY_POLICY.md`, `docs/TERMS_OF_SERVICE.md`, `docs/STORE_LISTING.md`(스토어 문안·스크린샷 목록·Data Safety/App Privacy·계정 비용/심사 요약) |

### 사용자가 직접 해야 하는 외부 작업

1. **Supabase** 프로젝트 생성 → SQL 001 → 002 적용 → `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SUPABASE_JWT_SECRET` 확보 ([`docs/DEPLOY.md`](docs/DEPLOY.md) 1~2장)
2. **게임 서버 배포**: Fly.io 또는 Render에 이 저장소를 연결하고 시크릿 설정 → `https://…/health` 200 확인 (3~5장)
   - 참고: 로컬 게스트 토큰은 UUID가 아니라 DB에 영구 저장되지 않습니다. 운영 전적 저장은 Supabase Auth(JWT) 연동 또는 `ALLOW_GUESTS=false` 정책 결정이 필요합니다(3장 각주).
3. **앱 빌드**: `eas.json` production `env`에 `EXPO_PUBLIC_SERVER_URL` 을 넣고 `eas build` (7장)
4. **스토어 개발자 계정**: Google Play 25달러(1회)·Apple 99달러(연) 가입 → 공개 페이지 3종(개인정보처리방침·이용약관·계정 삭제 요청 URL) 게시 → [`docs/STORE_LISTING.md`](docs/STORE_LISTING.md) 메타데이터로 제출

---

## 브랜딩·법적 주의

- 원작 카드게임의 상표·일러스트·문양 명칭·규칙서 문구를 사용하지 않습니다. 제품명은 **트릭포(TrickFour)**, 문양은 자체 4문양(해·달·별·구름), 카드 아트와 규칙 문안은 자체 제작입니다.
- 내부 설계 문서에서만 장르 참고로 원작 명칭을 언급하며, 스토어 메타데이터·UI·패키지명에는 사용하지 않습니다. 자세한 내용은 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 5장을 참고하세요.

## 라이선스

별도 라이선스를 추가하기 전까지 모든 권리 보유(UNLICENSED). 공개 저장소이지만 상업적 재사용·재배포 허가는 별도로 부여되지 않습니다.
