# 트릭포 (TrickFour)

> 4명이 2:2 팀을 이뤄 56장 덱으로 **1000점**을 먼저 달성하는 온라인 카드게임 — 지인·커뮤니티 무료 공개, 랜덤 매칭·랭크전 지원.

**트릭포(TrickFour)** 는 Expo(React Native) 모바일 앱 + Node.js 실시간 서버 + Supabase 백엔드로 구성되는 프로젝트입니다.
이 저장소는 **1단계(설계 문서 + 공유 TypeScript 게임 엔진 + 단위 테스트)** 와 **2단계(실시간 방·매칭·랭크 서버 + AI 봇 대리 + Supabase SQL 스키마)** 산출물을 포함합니다.

| 항목 | 값 |
|---|---|
| 표시명 | 트릭포 / **TrickFour** |
| 저장소 | `trick-four` — https://github.com/iklpo67-dotcom/trick-four |
| 공유 엔진 패키지 | `@trickfour/game-engine` |
| 규칙 버전 | `trickfour-classic-v1` |
| 문서 | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/RULES.md`](docs/RULES.md) |

---

## 한눈에 보기

- **1단계 완료**: 아키텍처 설계서, 확정 룰셋, 공유 게임 엔진(56장 덱 · 족보 · 점수 · 4인 상태 머신 · 뷰 필터링 · 팀 Elo), 단위 테스트 99개.
- **2단계 완료**: `@trickfour/server` 실시간 서버(`ws` WebSocket) — 친선 방(초대 코드)·4인 룸, 랜덤 매칭 큐(일반전/랭크전·Elo 허용 폭·AI 봇 충원), 서버 권위 판정·좌석별 `PlayerView` 동기화, 턴 타이머·재접속 유예·AI 봇 대리·탈주 페널티, 멱등 Elo 정산, `/health`, Supabase PostgreSQL 스키마·RLS·계정 삭제 함수([`apps/server/README.md`](apps/server/README.md)). 엔진에 합법 수 열거 `getLegalPlays` 와 휴리스틱 봇 `chooseBotAction` 추가.
- **테스트 상태**: `npm test` — 엔진 117개 + 서버 50개 = **167개 테스트 전부 통과** (`npm run typecheck` · `npm run build` 포함).
- **다음 단계**: 3단계 Expo 모바일 UI → 스토어 출시(4단계: 시즌·관전 등).

---

## 저장소 구조

```
.
├── README.md
├── package.json                 # npm workspaces (packages/*, apps/server)
├── tsconfig.base.json
├── .gitignore
├── docs/
│   ├── ARCHITECTURE.md          # 시스템 구조·상태 머신·치트 방지·매칭/랭크·출시 체크리스트
│   └── RULES.md                 # 트릭포 룰셋 v1 (엔진 판정의 단일 기준)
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
│       │   ├── rng.ts           # 시드 RNG·셔플
│       │   └── index.ts         # 공개 API
│       └── test/                # Vitest 단위 테스트
└── apps/
    ├── server/                  # @trickfour/server — 2단계 구현 완료 (README·sql/.env.example 포함)
    └── mobile/README.md         # 3단계: Expo 앱 스캐폴딩 계획
```

---

## 빠른 시작

요구 사항: **Node.js 20 이상**, npm 10 이상.

```bash
# 저장소 루트에서
npm install          # 워크스페이스 의존성 설치 (엔진·서버)

npm run typecheck    # tsc --noEmit (game-engine + apps/server)
npm test             # Vitest 전체 실행 (엔진 117 + 서버 50 = 167 tests)
npm run build        # game-engine 빌드 → apps/server 빌드
npm run dev:server   # 서버 빌드 후 기동 (기본 http://0.0.0.0:2567, /health)
```

- 엔진만 실행하려면: `cd packages/game-engine && npx vitest run`
- 서버만 실행/테스트: `npm run test --workspace @trickfour/server` · `npm run typecheck --workspace @trickfour/server` · `npm run build --workspace @trickfour/server`
- 테스트 감시 모드: `npm run test:watch --workspace @trickfour/game-engine`
- 서버 상세(프로토콜·환경변수·SQL·3단계 확인사항): [`apps/server/README.md`](apps/server/README.md)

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
| **3단계** | Expo 모바일 UI — 테이블/애니메이션, 로그인, 전적·리더보드, 프로필, 약관·개인정보처리방침·계정 삭제, EAS 빌드, 스토어 심사 제출 | ⏳ 예정 ([`apps/mobile/README.md`](apps/mobile/README.md)) |
| **4단계** | 출시 후 운영 — 시즌 보상, 관전/리플레이, 친구·파티, 고급 봇, 다국어 | 🔜 |

---

## 브랜딩·법적 주의

- 원작 카드게임의 상표·일러스트·문양 명칭·규칙서 문구를 사용하지 않습니다. 제품명은 **트릭포(TrickFour)**, 문양은 자체 4문양(해·달·별·구름), 카드 아트와 규칙 문안은 자체 제작입니다.
- 내부 설계 문서에서만 장르 참고로 원작 명칭을 언급하며, 스토어 메타데이터·UI·패키지명에는 사용하지 않습니다. 자세한 내용은 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 5장을 참고하세요.

## 라이선스

별도 라이선스를 추가하기 전까지 모든 권리 보유(UNLICENSED). 공개 저장소이지만 상업적 재사용·재배포 허가는 별도로 부여되지 않습니다.
