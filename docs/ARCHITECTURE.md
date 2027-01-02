# 트릭포 (TrickFour) — 시스템 아키텍처 설계서

| 항목 | 내용 |
|---|---|
| 제품명 | **트릭포** (영문: **TrickFour**) |
| 저장소 | `trick-four` (`https://github.com/iklpo67-dotcom/trick-four`) |
| 패키지 네임스페이스 | `@trickfour/*` (예: `@trickfour/game-engine`) |
| 문서 버전 | v1.0 (1단계 기준) |
| 1단계 범위 | 설계 문서 + 공유 TypeScript 게임 엔진 + 단위 테스트 (실서버·앱 코드는 2·3단계) |
| 관련 문서 | [`docs/RULES.md`](./RULES.md) · [`README.md`](../README.md) · [`packages/game-engine`](../packages/game-engine) |

> 이 문서의 규칙 설명에는 장르 참고를 위해 원작 카드게임 명칭이 등장할 수 있으나,
> **제품·패키지·UI·스토어 문구에는 원작 명칭을 사용하지 않습니다.** (5장 참고)

---

## 1. 개요와 목표

트릭포는 4명이 2:2 팀을 이뤄 56장 덱으로 1000점을 먼저 달성하는 온라인 카드게임입니다.

- **지인·커뮤니티 무료 공개**: 초대 코드/커스텀 룸으로 지인끼리 바로 플레이.
- **랜덤 매칭**: 온라인 불특정 플레이어 4인 매칭(비랭크/랭크).
- **랭크전**: Elo/MMR 기반 시즌 랭크, 전적·리더보드.
- **출시 채널**: Google Play / Apple App Store (React Native Expo 앱).

### 1단계 목표 (이 저장소에 포함)

1. 전체 구조를 바로 개발에 옮길 수 있는 수준으로 문서화 (`docs/ARCHITECTURE.md`, `docs/RULES.md`).
2. 클라이언트·서버가 **같은 룰 코드**를 쓰는 `@trickfour/game-engine` 구현:
   - 56장 덱, 족보 판정·비교, 특수 카드(마작·개·봉황·용), 폭탄, 소원
   - 라운드 점수 정산(카드 점수·꼴찌 이관·더블 승리 200·라지티츄/스몰티츄티츄 ±200/±100)
   - 4인 상태 머신(8장/라지티츄 → 6장/교환 → 스몰티츄 → PLAY → 용 양도 → 정산 → 1000점)
   - 플레이어별 뷰 필터링(치트 방지 근간), 팀 Elo 계산, 시드 RNG
3. 단위 테스트(Vitest)로 규칙·엣지 케이스 검증.

---

## 2. 확정 브랜딩과 식별자

| 구분 | 확정 값 |
|---|---|
| 표시명 | **트릭포** / **TrickFour** |
| 저장소 | `trick-four` |
| 루트 package | `trick-four` |
| 공유 엔진 | `@trickfour/game-engine` |
| 실시간 서버(2단계 예정) | `@trickfour/server` (`apps/server`) |
| 모바일 앱(3단계 예정) | `@trickfour/mobile` (`apps/mobile`) |
| 규칙 버전 상수 | `RULESET_VERSION = 'trickfour-classic-v1'` |
| 작업 폴더 | `/workspace/tichu-app/` (초기 작업 경로 유지, 저장소 루트와 동일) |

브랜드 문자열(앱 이름, 로고, 스토어 설명)은 클라이언트의 단일 브랜딩 모듈(3단계: `apps/mobile/src/branding.ts`)과 스토어 메타데이터에서만 관리하고, 엔진·서버 코드에는 하드코딩하지 않습니다.

---

## 3. 모노레포 구조

```
trick-four/  (/workspace/tichu-app)
├── README.md
├── package.json                  # npm workspaces (packages/*), 공통 스크립트
├── tsconfig.base.json
├── .gitignore
├── docs/
│   ├── ARCHITECTURE.md           # 이 문서
│   └── RULES.md                  # 확정 룰셋 v1 (단일 기준)
├── packages/
│   └── game-engine/              # @trickfour/game-engine (1단계 구현 완료)
│       ├── package.json
│       ├── tsconfig.json / tsconfig.build.json
│       ├── vitest.config.ts
│       ├── src/
│       │   ├── index.ts          # 공개 API
│       │   ├── seats.ts          # 좌석·팀·진행 방향 규약
│       │   ├── cards.ts          # 56장 덱·문양·랭크·카드 점수
│       │   ├── combos.ts         # 족보 판정/비교, 소원 이행 판정
│       │   ├── scoring.ts        # 라운드 점수 정산
│       │   ├── game.ts           # 4인 상태 머신(순수 리듀서)
│       │   ├── view.ts           # 플레이어별 뷰 필터링(치트 방지)
│       │   ├── rating.ts         # 팀 Elo/MMR, 매칭 허용 폭
│       │   └── rng.ts            # 시드 RNG·셔플
│       └── test/                 # Vitest 단위 테스트 (deck/combos/scoring/game/view/rating)
└── apps/
    ├── server/                   # 2단계: 실시간 서버 스캐폴딩 계획 (README)
    └── mobile/                   # 3단계: Expo 앱 스캐폴딩 계획 (README)
```

**설계 원칙**

- `packages/game-engine`은 **순수 함수 + 직렬화 가능한 상태**만 갖습니다(네트워크·DB·난수·시간 의존 없음; 난수는 주입).
- 서버는 엔진의 액션 함수를 권위 판정에 사용하고, 클라이언트는 같은 엔진으로 로컬 미리보기(합법 수 표시, 뷰 렌더링)에 사용합니다.
- 룰 변경은 `RULESET_VERSION`을 올리고 최소 1시즌은 구버전 룰로 진행 중인 매치를 함께 지원합니다.

---

## 4. 전체 시스템 구조

### 4.1 컴포넌트 개요

```mermaid
flowchart LR
  subgraph Client["모바일 앱 (Expo / React Native, TS)"]
    UI["게임 테이블 UI\n(PlayerView 렌더링)"]
    LOCAL["@trickfour/game-engine\n(로컬 합법수/미리보기)"]
    AUTH["Supabase Auth SDK"]
    WS["WebSocket 클라이언트\n(Colyseus.js)"]
    UI --> LOCAL
    UI --> WS
    UI --> AUTH
  end

  subgraph Edge["Supabase (ap-northeast-2)"]
    SA["Auth\n(Apple/Google/게스트)"]
    DB[("Postgres\nprofiles · ratings · matches")]
    EF["Edge Functions\n(계정 삭제, 랭크 정산, 시즌)"]
    RT["Realtime\n(선택: 로비/친구)"]
  end

  subgraph Realtime["실시간 게임 서버 (Node.js + TS, Colyseus)"]
    GW["WebSocket Gateway\n+ JWT 검증"]
    ROOM["Table Room (1매치=1룸)\nGameState 권위 보관\nPlayerView만 전송"]
    TIMER["턴 타이머/연결 감시\n+ 봇 대리"]
    MM["매칭 워커\n(큐 소비 → 룸 배정)"]
    REDIS[("Redis\n매칭 큐 · presence · 세션")]
    GW --> ROOM
    ROOM --> TIMER
    MM --> ROOM
    MM --> REDIS
    ROOM --> REDIS
  end

  UI <-->|"PlayerView 스냅샷/액션 의도"| GW
  AUTH <-->|"OAuth/게스트 로그인 → JWT"| SA
  WS <-->|"JWT 인증"| GW
  GW -->|"매치 생성/종료 기록 (service role)"| DB
  EF --> DB
  MM -->|"대기자 MMR 조회"| DB
  ROOM -->|"정산 RPC(멱등)"| EF
```

### 4.2 클라이언트 앱 (Expo + React Native + TypeScript)

- **역할**: UI/입력, 로컬 엔진으로 미리보기·힌트, WebSocket 세션 관리, 푸시/딥링크(초대 코드).
- **상태 동기화**: 서버가 보내는 `PlayerView`가 유일한 진실이며, 클라이언트는 `GameState`를 직접 갖지 않습니다. 입력은 액션 의도(`{type, payload}`)로 전송하고 서버 응답 뷰로 갱신합니다(낙관적 렌더링 금지).
- **로컬 엔진 활용**: `detectCombo`/`evaluatePlay`/`canFulfillWish`로 "낼 수 있는 카드" 하이라이트, 소원 강제 안내, 애니메이션 전 조합 이름 표시.
- **화면(3단계)**: 온보딩/로그인 → 홈(모드 선택·전적·랭크) → 매칭 대기 → 게임 테이블 → 라운드 결과 → 매치 결과 → 프로필/설정 → 커스텀 룸(초대 코드) → 법적 문서(이용약관·개인정보처리방침).
- **기술 선택**: Expo SDK 최신, React Navigation, Zustand(또는 Redux Toolkit), TanStack Query(Supabase 조회), `colyseus.js`, `expo-secure-store`(세션 토큰), Reanimated(카드 애니메이션).
- **접근성/성능**: 카드 문양은 색+형태 이중 구분(문양 아이콘 자체 제작), 44pt 터치 타깃, 저사양 기기 60fps 목표.

### 4.3 실시간 게임 서버 (Node.js + TypeScript, Colyseus 권장)

- **룸 = 매치(테이블)**: Colyseus `Room` 인스턴스 하나가 한 매치를 소유. 좌석 0..3, 팀(0·2 / 1·3).
- **권위 상태**: `GameState`는 룸 메모리에만 보관. 클라이언트 메시지는 `playCards`, `pass`, `chooseDragonGift`, `submitExchange`, `decideGrandCall`, `decideSmallCall`, `beginNextRound` 등 **엔진 액션 이름과 1:1**로 매핑.
- **액션 처리 루틴**:

```ts
// 의사코드
onMessage("action", (client, msg) => {
  const seat = room.seatOf(client.sessionId);
  if (!seat) return reject("NOT_IN_ROOM");
  try {
    switch (msg.type) {
      case "playCards": state = playCards(state, seat, msg.cardIds, { wish: msg.wish }); break;
      case "pass": state = pass(state, seat); break;
      // ... 모든 액션은 엔진 순수 함수로만 상태를 바꾼다
    }
  } catch (e) {
    if (e instanceof GameRuleError) return send(client, "actionRejected", { code: e.code, message: e.message });
    throw e;
  }
  broadcastViews();              // 각 좌석에 getPlayerView(state, seat)만 전송
  persistActionLog(msg);         // 시퀀스 번호·액션·시드 기록(분쟁/리플레이용)
  scheduleTurnTimer();
});
```

- **전송 최적화**: 상태가 바뀔 때마다 4명에게 **각자 뷰**를 보냅니다(패치 diff 또는 전체 스냅샷; 스냅샷 크기가 작아 전체 전송도 충분). 관전(향후)용 스펙테이터 뷰는 별도 마스킹.
- **타이머/연결 감시**: 턴 제한 시간, 하트비트(5초), 재접속 유예, 봇 대리 (§8.4–8.5). 타이머는 서버 시계 기준, 클라이언트 타이머는 표시용.
- **폭탄 윈도우**: 오프턴 폭탄을 "반응"처럼 느끼게 하기 위해, 서버는 각 플레이 후 **2초(설정값)의 폭탄 윈도우**를 두고 오프턴 폭탄 액션을 받습니다. 윈도우 종료 후 다음 플레이어의 통상 액션을 처리합니다. (엔진 자체는 트릭이 살아 있는 동안의 오프턴 폭탄을 언제든 허용 — 서버 타이밍이 UX를 결정)
- **확장**: 룸 서버는 수평 확장(인스턴스 N대 + Redis presence). 매칭 워커가 룸 생성/좌석 예약을 담당. 서버는 stateless에 가깝게(룸 종료 시 DB에 결과 커밋).
- **프로토콜 버전**: `rulesetVersion`과 `protocolVersion`을 핸드셰이크에 포함. 앱 스토어 심사 중 구버전 앱 호환을 위해 서버는 최소 2개 마이너 버전 지원.

### 4.4 인증·데이터베이스 (Supabase)

- **Auth**:
  - 게스트(익명) 로그인으로 즉시 시작 → 닉네임 입력. (Apple/Google 소셜 로그인으로 계정 승격/연동)
  - Apple 로그인을 제공하면 App Store 가이드라인 4.8에 따라 **Sign in with Apple**을 함께 제공해야 합니다.
  - JWT(`sub` = auth.users.id)를 게임 서버 WebSocket 핸드셰이크에서 검증(서버는 `SUPABASE_JWT_SECRET` 또는 JWKS로 검증).
- **Postgres (핵심 테이블 스케치)**:

```sql
-- 프로필 (auth.users와 1:1)
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname citext unique not null check (char_length(nickname) between 2 and 12),
  avatar_key text,
  country text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- 시즌별 레이팅
create table seasons (
  id serial primary key,
  name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  is_active boolean not null default false
);

create table ratings (
  season_id int not null references seasons(id),
  profile_id uuid not null references profiles(id) on delete cascade,
  mmr int not null default 1200,
  games_played int not null default 0,
  wins int not null default 0,
  peak_mmr int not null default 1200,
  updated_at timestamptz not null default now(),
  primary key (season_id, profile_id)
);

-- 매치/참가자/라운드 요약
create table matches (
  id uuid primary key default gen_random_uuid(),
  season_id int references seasons(id),
  mode text not null check (mode in ('custom','casual','ranked')),
  ruleset_version text not null,
  seed_hash text,                       -- 시드는 서버 보관(리플레이 감사용)
  status text not null check (status in ('in_progress','completed','abandoned')),
  winner_team smallint,                 -- 0 | 1 | null
  score_team0 int, score_team1 int,
  rounds_played int,
  is_bot_match boolean not null default false,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create table match_players (
  match_id uuid not null references matches(id) on delete cascade,
  profile_id uuid references profiles(id),      -- 봇이면 null
  seat smallint not null check (seat between 0 and 3),
  team smallint not null check (team in (0,1)),
  mmr_before int, mmr_after int, mmr_delta int,
  abandoned boolean not null default false,
  is_bot boolean not null default false,
  primary key (match_id, seat)
);

create table rating_history (
  id bigserial primary key,
  season_id int not null, profile_id uuid not null,
  match_id uuid not null, mmr_after int not null, delta int not null,
  created_at timestamptz not null default now()
);

create table invite_rooms (
  code text primary key,                -- 6자리 대문자/숫자
  host_id uuid not null references profiles(id),
  ruleset_version text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table reports (
  id bigserial primary key,
  reporter_id uuid not null, target_id uuid not null,
  match_id uuid, reason text not null, detail text,
  created_at timestamptz not null default now()
);
```

- **RLS 요약**: `profiles`/`ratings`는 본인 쓰기 불가(서버·Edge Function만 service role로 변경), 공개 읽기는 닉네임·랭크·전적 등 공개 필드만 허용(뷰 또는 컬럼 권한 분리). `matches`, `match_players`는 참가자만 읽기. `reports`는 작성자만 INSERT.
- **Edge Functions**: `delete-account`(인증 사용자 삭제 + 프로필 익명화/삭제), `finalize-match`(클라이언트가 아닌 게임 서버가 호출; 멱등 키 `match_id`로 Elo 반영), `season-rollover`, `leaderboard`(머티리얼라이즈드 뷰).
- **Storage**: 아바타는 사전 정의 아바타 세트(에셋)에서 선택 → 업로드/모더레이션 부담 제거(1차 출시).
- **시즌**: 소프트 리셋 `new = round(1200 + (old - 1200) * 0.5)` 제안.

### 4.5 매칭 큐

- **구성**: (A) 커스텀 룸(초대 코드, 지인전) — 큐 없음, 룸 생성 시 룰셋만 고정. (B) 캐주얼 랜덤 매칭 — MMR 무시(빠른 시작, 대기 20초 후 봇 충원 옵션). (C) 랭크전 — MMR 기반 큐(§8).
- **저장**: Redis Sorted Set `queue:ranked:{region}:{season}` (score = enqueue 시각) + 해시 `queue:entry:{userId}`. 워커는 1초 주기로 틱.
- **워커 알고리즘** (상세는 §8.3): 대기 시간에 따라 허용 폭 완화 → 4명 그룹핑 → 3가지 2:2 파티션 중 팀 평균 MMR 차 최소 → 룸 생성 + Redis 예약. 멱등/중복 배정 방지용 락.
- **매칭 거부/취소**: 큐 이탈 API, 앱 백그라운드 진입 시 30초 유예 후 자동 큐 이탈.

### 4.6 인프라·배포(권장)

| 구성요소 | 권장 | 비고 |
|---|---|---|
| 모바일 빌드 | EAS Build / EAS Submit (Expo) | iOS/Android |
| 실시간 서버 | Fly.io `nrt`(도쿄) 또는 `icn`/AWS ap-northeast-2 | WebSocket 장시간 연결, 오토스케일 |
| Redis | Upstash Redis (ap-northeast-2) | 큐·presence |
| Auth/DB | Supabase (ap-northeast-2) | Auth, Postgres, Edge Functions |
| 모니터링 | Sentry(앱·서버), Supabase 로그, 게임 서버 구조화 로그 | 액션 로그·매치 시드 보관 |
| CI/CD | GitHub Actions: typecheck + test(엔진) → 서버 배포 → EAS 빌드 | 저장소 루트 `.github/workflows` (2단계에서 추가) |

### 4.7 주요 시퀀스

```mermaid
sequenceDiagram
  participant App as 모바일 앱
  participant Auth as Supabase Auth
  participant MM as 매칭 워커
  participant Room as 게임 룸(실시간 서버)
  participant DB as Postgres

  App->>Auth: 게스트/소셜 로그인 → JWT
  App->>MM: 랭크 큐 참가 (JWT, MMR)
  MM->>MM: 허용 폭 내 4명 그룹핑 + 팀 밸런싱
  MM->>Room: 룸 생성·좌석 배정
  Room-->>App: 매칭 성사 + roomToken
  App->>Room: join (JWT, roomToken)
  Room-->>App: PlayerView (GRAND_CALL, 8장)
  loop 라운드
    App->>Room: action(decideGrandCall/submitExchange/decideSmallCall/playCards/pass/chooseDragonGift)
    Room->>Room: 엔진 순수 함수로 검증·상태 전이
    Room-->>App: PlayerView (좌석별 필터링) ×4
  end
  Room->>DB: finalize-match (멱등) — 점수·Elo·전적 기록
  Room-->>App: MATCH_END 결과
```

---

## 5. 상표·저작권 안전 가이드

> 법률 자문이 아닙니다. 출시 전 실제 변호사/변리사 검토를 권장합니다.

### 5.1 피해야 할 것

- **원작 상표 사용 금지**: 장르 원작 "Tichu"는 Fata Morgana / DracheNäscht(스위스)의 상표입니다. 앱 이름·아이콘·스토어 제목·부제·키워드·스크린샷·설명·광고·해시태그·커뮤니티 공지 어디에도 사용하지 않습니다. ("티츄 스타일" 같은 비교 표현도 스토어 메타데이터에서는 피합니다.)
- **원작 구성물 복제 금지**: 원작의 카드 일러스트, 로고, 전용 문양 명칭(Jade/Swords/Pagodas/Stars), 규칙서 문구, 카드 뒷면 디자인, 패키지 디자인을 사용하지 않습니다.
- **원작 규칙서 문장 복제 금지**: 게임 규칙(메커니즘) 자체는 저작권 보호 대상이 아니라는 해석이 일반적이지만, 규칙서의 **표현(문장)**은 저작물입니다. 트릭포의 규칙 문서(`docs/RULES.md`)와 앱 내 규칙 화면은 **자체 문장으로 새로 작성**합니다.
- **유사 혼동 주의**: 스토어 검색에서 혼동을 유발하는 이름/아이콘/스크린샷 금지(Google Play Impersonation, Apple 5.2 Intellectual Property 정책).

### 5.2 트릭포가 채택한 대체 설계

| 항목 | 원작과 다른 트릭포 방식 |
|---|---|
| 이름 | **트릭포 (TrickFour)** — 카드게임에서 "네 손(4인)"과 "트릭"의 의미를 담은 자체 브랜드 |
| 콜 이름 | 라지티츄 / 스몰티츄 (원작 상표 단어 미사용) |
| 문양 | **해(SUN) · 달(MOON) · 별(STAR) · 구름(CLOUD)** — 자체 4문양, 자체 카드 아트(2·3단계에서 일러스트 제작) |
| 특수 카드 표기 | 마작(참새) · 개 · 봉황 · 용 — 일반 명사 사용. UI 카드 아트는 자체 제작 |
| 규칙 문구 | `docs/RULES.md` 자체 작성, 앱 내 규칙 화면도 별도 문안 |
| 패키지/코드 식별자 | `trick-four`, `@trickfour/*`, `trickfour-classic-v1` |

### 5.3 출시 전 확인 체크

- [ ] 상표 검색: KIPRIS(한국), USPTO TESS(미국), EUIPO, WIPO Global Brand Database에서 "트릭포 / TrickFour / Trick Four"를 유사 상품류(9, 28, 41)로 검색 → 출원/등록 여부 확인.
- [ ] 도메인/핸들 선점 가능성 확인(선택): `trickfour.app`, `@trickfour`.
- [ ] 스토어 메타데이터 전체(제목·부제·키워드·설명·스크린샷)에서 원작 상표/유사 표현 미포함 최종 점검.
- [ ] 사용 에셋(폰트·아이콘·사운드·카드 아트)의 라이선스 기록표 작성(출처·라이선스·상업 이용 가능 여부).
- [ ] 오픈소스 라이선스 고지 화면(앱 내 "오픈소스 라이선스").
- [ ] 변호사/변리사 상표 출원(앱 이름 출시 전 출원 권장).

---

## 6. 4인 실시간 게임 상태 머신

### 6.1 페이즈(PHASE)

| 페이즈 | 의미 | 핵심 상태 |
|---|---|---|
| `GRAND_CALL` | 8장 배분 직후, 라지티츄 결정 | `hands`(8장), `deckRemaining`(24장), `grandCalls/grandDecided` |
| `EXCHANGE` | 6장 추가 배분(14장) 후 카드 3장 교환 | `exchangePicks`, `hands`(14장) |
| `SMALL_CALL` | 교환 완료 후 스몰티츄 결정 | `smallCalls/smallDecided` |
| `PLAY` | 트릭 진행 | `turnSeat`, `trickPlays`, `currentPlay`, `passesInARow`, `wish`, `captured`, `finishOrder`, `hasPlayed` |
| `DRAGON_GIFT` | 용이 이긴 트릭을 상대에게 양도하는 중 | `pendingDragonGift {seat, pendingRoundEnd}` |
| `ROUND_END` | 라운드 정산 완료, 다음 라운드 대기 | `roundResult`, `scores` |
| `MATCH_END` | 목표 점수 도달로 매치 종료 | `roundResult`, `matchWinner` |

### 6.2 상태 다이어그램

```mermaid
stateDiagram-v2
  [*] --> GRAND_CALL: createMatch(8장 배분, 남은 덱 24)
  GRAND_CALL --> EXCHANGE: 4명 모두 라지티츄 결정\n(6장 추가 배분 → 14장)
  EXCHANGE --> SMALL_CALL: 4명 모두 교환 제출\n(동시에 카드 이동)
  SMALL_CALL --> PLAY: 4명 모두 스몰티츄 결정\n(마작 보유자 리드)
  PLAY --> PLAY: playCards / pass\n(차례 이동, 트릭 종료 → 다음 리드)
  PLAY --> DRAGON_GIFT: 트릭 종료/3번째 아웃의\n승리 조합이 용 단일
  DRAGON_GIFT --> PLAY: chooseDragonGift\n(라운드 계속)
  PLAY --> ROUND_END: 3번째 아웃 또는 더블 승리\n(목표 미달)
  DRAGON_GIFT --> ROUND_END: chooseDragonGift\n(pendingRoundEnd, 목표 미달)
  PLAY --> MATCH_END: 정산 후 목표 점수 도달
  DRAGON_GIFT --> MATCH_END: 정산 후 목표 점수 도달
  ROUND_END --> GRAND_CALL: beginNextRound\n(점수 유지, 딜러 회전)
  MATCH_END --> [*]
```

### 6.3 전이 표(엔진 API)

| 현재 페이즈 | 액션(함수) | 검증 요약 | 다음 상태 |
|---|---|---|---|
| `GRAND_CALL` | `decideGrandCall(state, seat, call)` | 단계, 좌석, 미결정(`ALREADY_DECIDED`) | 4명 완료 시 6장 배분 → `EXCHANGE` |
| `EXCHANGE` | `submitExchange(state, seat, {toNext,toPartner,toPrevious})` | 서로 다른 3장, 손패 내 카드(`CARD_NOT_IN_HAND`) | 4명 완료 시 동시 교환 → `SMALL_CALL` |
| `SMALL_CALL` | `decideSmallCall(state, seat, call)` | 라지티츄자 콜 불가(`CANNOT_CALL_BOTH`), 중복 결정 | 4명 완료 시 PLAY 시작(마작 보유자 리드) |
| `PLAY` | `decideSmallCall(state, seat, true)` | 첫 카드를 내기 전이면 차례와 무관 허용; 이미 냈으면 `CALL_TOO_LATE` | `PLAY` 유지(콜만 기록) |
| `PLAY` | `playCards(state, seat, cardIds, {wish?})` | 좌석 활성, 카드 소유, 족보/비교(`evaluatePlay`), 소원 강제, 오프턴은 폭탄만 | `PLAY` / `DRAGON_GIFT` / `ROUND_END` / `MATCH_END` |
| `PLAY` | `pass(state, seat)` | 턴 플레이어, 리드 시 불가(`CANNOT_PASS_ON_LEAD`), 소원 강제 시 불가 | 턴 이동 또는 트릭 종료 처리 |
| `DRAGON_GIFT` | `chooseDragonGift(state, seat, targetSeat)` | 용을 낸 플레이어만, 상대 팀만(`INVALID_DRAGON_GIFT`) | `PLAY`(다음 트릭) 또는 라운드 정산 |
| `ROUND_END` | `beginNextRound(state, {seed/rng/deck})` | `ROUND_END`에서만(`NO_ROUND_TO_START`) | 딜러 +1, 점수 유지, 새 덱 → `GRAND_CALL` |
| `MATCH_END` | (없음) | `beginNextRound` 거부(`INVALID_PHASE`) | 종료 |

모든 액션은 새 `GameState`를 반환하고, 규칙 위반 시 `GameRuleError`(`code`, `message`)를 던집니다. 원본 상태는 변경하지 않습니다.

### 6.4 PLAY 내부 흐름 (의사코드)

```
playCards(state, seat, cardIds, options):
  phase == PLAY, seat 활성, 카드 검증(중복/소유/비어있음)
  top = currentPlay?.combo ?? null
  outOfTurn = (turnSeat != seat)
  if outOfTurn && top == null        -> NOT_YOUR_TURN
  evaluated = evaluatePlay(cards, top)   // 족보 판정 + 봉황 단일 값 보정 + 비교
  if !evaluated.ok                   -> evaluated.code
  if outOfTurn && !combo.isBomb      -> NOT_YOUR_TURN
  마작 포함 시 options.wish(2..14) 검증
  if !outOfTurn && wish && canFulfillWish(hand, top, wish.rank)
       && !comboContainsNaturalRank(combo, wish.rank) -> MUST_FULFILL_WISH
  상태 복제 후:
    손패에서 카드 제거, hasPlayed[seat] = true
    기존 wish 이행 시 해제 / 새 wish 설정
    trickPlays.push(play), currentPlay = play, passesInARow = 0
    손패가 비면 finishOrder.push(seat)
    if combo.type == DOG: 트릭 종료(파트너 더미로) → 아웃/더블/3아웃 판정 → startNextTrick(파트너)
    if 더블 승리(아웃 & finishOrder 수 2 & 같은 팀): 두 번째 아웃 플레이어가 트릭 획득, finalizeRound
    if 3번째 아웃: 마지막 조합이 용이면 DRAGON_GIFT(pendingRoundEnd) 아니면 트릭 획득 후 finalizeRound
    else turnSeat = nextActiveSeatAfter(seat)
```

`pass`:
```
pass(state, seat):
  phase == PLAY, turnSeat == seat, currentPlay != null
  wish 강제 && canFulfillWish(hand, currentPlay.combo, wish.rank) -> MUST_FULFILL_WISH
  passesInARow += 1
  if passesInARow >= (현재 트릭의 다른 활성 플레이어 수):
      승리 조합이 용 단일 → DRAGON_GIFT
      아니면 승자에게 트릭 획득 + 다음 트릭 시작(승자가 아웃이면 다음 활성 좌석)
  else turnSeat = nextActiveSeatAfter(seat)
```

### 6.5 엣지 케이스 처리 목록

| 상황 | 엔진 처리 |
|---|---|
| 봉황 단일이 A 위에 올라감 | 14.5 (A를 이김). 용 위에는 못 올라감(`PHOENIX_CANNOT_BEAT_DRAGON`) |
| 봉황으로 포카드/스티플 시도 | `PHOENIX_IN_BOMB` |
| 3×같은 랭크 + 봉황 (4장) | 무효 (`PHOENIX_IN_BOMB`) |
| 2+2+봉황 풀하우스 | 유효, 높은 랭크를 트리플로 자동 해석 |
| 봉황 스트레이트 해석 다중 | 가장 높은 창 선택. 봉황으로 마작(1) 대체 불가 |
| 같은 문양 5연속 | 항상 `BOMB_STRAIGHT_FLUSH`(일반 스트레이트 선언 불가) |
| A-2-3-4-5 | 무효(래핑 없음). 마작-2-3-4-5는 유효 |
| 폭탄 서열 | 카드 수 우선 → 랭크. 포카드 < 5장 스티플 < 6장 스티플 |
| 오프턴 폭탄 | 트릭 생존 중 활성 플레이어만, 이기는 폭탄만. 다음 차례는 폭탄 플레이어 다음 활성 좌석 |
| 오프턴 폭탄과 소원 | 강제 예외. 폭탄에 소원 랭크 실제 카드 포함 시 소원 이행 |
| 개 리드 후 파트너가 아웃 상태 | 파트너 다음 활성 좌석이 리드 |
| 개를 마지막 카드로 리드 | 아웃 처리(파트너 리드), 2등·3등 아웃이면 라운드 종료 규칙 적용 |
| 용이 이긴 트릭(패스 3회) | `DRAGON_GIFT` → 상대 선택 양도 → 용을 낸 플레이어가 다음 리드(아웃이면 다음 활성) |
| 용이 폭탄에 맞음 | 양도 없음, 폭탄 플레이어가 트릭 획득 |
| 3번째 아웃의 마지막 카드가 용 | `DRAGON_GIFT(pendingRoundEnd=true)` → 양도 후 정산 |
| 더블 승리(같은 팀 1·2등) | 즉시 종료, 2등이 트릭 획득, 카드 점수 무시 200점 + 콜 보너스 |
| 꼴찌 트릭 이관 | 꼴찌가 모은 트릭 → 첫 아웃 플레이어의 팀, 꼴찌 손패 → 상대 팀 |
| 양 팀 동시 목표 점수·동점 | 승자 없음, 다음 라운드 |
| 그랜드+스몰 동시 표기 | 그랜드만 적용(방어 로직) |
| 교환 카드가 마작이어도 됨 | 교환 후 마작 보유자가 첫 리드를 함 |
| 트릭 종료 후 승자가 아웃 | 다음 활성 좌석이 리드 |
| 패스 인원 계산(아웃자 존재) | 현재 트릭 top 플레이어를 제외한 **활성** 플레이어 수만큼 연속 패스 시 종료 |

### 6.6 엔진 공개 API 요약 (`@trickfour/game-engine`)

```ts
// 카드/덱
createDeck(): Card[]                       // 56장
getCardById(id), cardPoints(card), cardsPoints(cards), sortHand(cards)
SUITS, NORMAL_RANKS, SPECIAL_KINDS, rankLabel, cardLabel

// 족보/비교
detectCombo(cards): ComboResult            // 족보 분류
evaluatePlay(cards, top): PlayResult       // 문맥 반영(봉황 단일 값) + 이기는지 판정
canBeat(top, candidate): boolean
bombStrength(combo): number                // cardCount*1000 + rank
canFulfillWish(hand, top, wishRank): boolean
comboContainsNaturalRank(combo, rank), handContainsNaturalRank(hand, rank)

// 점수
calculateRoundScore(input): RoundScoreResult
CARD_POINT_TOTAL, DOUBLE_VICTORY_POINTS, GRAND_CALL_POINTS, SMALL_CALL_POINTS, DEFAULT_TARGET_SCORE

// 매치/라운드 상태 머신
createMatch(options?): GameState
beginNextRound(state, options?): GameState
decideGrandCall(state, seat, call): GameState
submitExchange(state, seat, pick): GameState
decideSmallCall(state, seat, call): GameState
playCards(state, seat, cardIds, { wish? }?): GameState
pass(state, seat): GameState
chooseDragonGift(state, seat, targetSeat): GameState
determineMatchWinner(scores, targetScore): Team | null
GameRuleError { code, message }

// 뷰(치트 방지 핵심)
getPlayerView(state, seat): PlayerView

// 레이팅
applyTeamElo({ teamA, teamB, winner, config? }): TeamEloResult
expectedScore(playerRating, opponentAvgRating, divisor?)
kFactorFor(player, config?)
matchmakingTolerance(waitedSeconds, options?)

// RNG
createSeededRng(seed), shuffle(items, rng?)

// 상수
RULESET_VERSION = 'trickfour-classic-v1'
```

### 6.7 플레이어 뷰 모델 (서버 → 클라이언트)

`getPlayerView(state, viewer)`는 **새 객체**를 반환하며 다음만 포함합니다.

- 공개 상태: `phase`, `status`, `roundNumber`, `dealerSeat`, `scores`, `matchWinner`, `turnSeat`, `trickLeader`, `trickNumber`, `passesInARow`, `wish`, `pendingDragonGift {seat}`, `finishOrder`, `roundResult`, `grandCalls/grandDecided`, `smallCalls/smallDecided`, `exchangeSubmitted`, `handCounts`, `capturedPoints`, `capturedCardCounts`, `trickPlays`, `currentPlay`, `deckRemainingCount`(장수만)
- 본인 전용: `hand`(정렬 복사본), `received`(내가 받은 카드+준 좌석), `yourExchangePick`
- 편의 플래그 `legal`: `isYourTurn`, `canPass`, `mustFulfillWish`, `mustChooseDragonGift`, `canCallGrand`, `mustSubmitExchange`, `canCallSmall`, `canPlayOutOfTurnBomb`
- `status`: `GRAND_DECISION | GRAND_WAITING | EXCHANGE_PICK | EXCHANGE_WAITING | SMALL_DECISION | SMALL_WAITING | YOUR_LEAD | YOUR_TURN | WAITING | OUT | DRAGON_GIFT_DECISION | DRAGON_GIFT_WAITING | ROUND_END | MATCH_END`

포함하지 않는 것: 다른 플레이어의 손패, `deckRemaining`의 카드, 다른 플레이어의 `exchangePicks`, 좌석별 트릭 더미의 상세 카드 목록(점수·장수만).
라운드 종료 시에도 꼴찌의 남은 손패 카드 목록은 뷰에 넣지 않습니다(필요 시 서버가 명시적으로 공개 필드를 추가).

### 6.8 결정성·리플레이·시드

- `createMatch({ seed })`/`{ rng }`/`{ deck }`으로 덱을 주입할 수 있어 테스트·리플레이가 결정적입니다.
- 실서버: `crypto.randomInt` 기반 RNG(또는 검증 가능한 셔플)로 덱을 섞고, 시드/덱 해시를 매치 레코드에 저장 → 분쟁 시 재현 가능.
- 액션 로그(`seq, seat, type, payload`)를 저장하면 동일 시드 + 로그로 상태를 완전 재현(리플레이/감사).

---

## 7. 치트 방지 설계

**핵심 원칙: "클라이언트는 의도만 보내고, 모든 판정과 모든 비밀 정보는 서버에 있다."**

| 위협 | 대응 |
|---|---|
| 클라이언트 메모리에서 남의 패 열람 | 서버는 `getPlayerView(state, seat)`만 전송. `GameState`·다른 손패·남은 덱·타인 교환 선택은 클라이언트로 절대 전송하지 않음 |
| 상태 변조(불법 플레이, 턴 스킵) | 모든 액션을 서버에서 엔진 순수 함수(`playCards` 등)로 재검증. 실패 시 `actionRejected {code}` 후 상태 불변 |
| 위조된 액션 재전송/중복 | 액션 메시지에 `actionId`(UUID) + `expectedStateVersion`(서버가 뷰에 포함하는 단조 증가 버전) 포함 → 중복/구버전 액션 거부(멱등) |
| 패킷 스니핑 | TLS(WSS) 강제, 토큰은 `expo-secure-store`, 짧은 수명 JWT + roomToken(룸 입장 전용, 단기 만료) |
| 교환 정보 엿보기 | 교환 선택은 4명 모두 제출할 때까지 서버 보관, 완료 시 동시 반영(뷰에는 제출 여부만) |
| 덱 조작/예측 | 서버 CSPRNG로 셔플, 시드/덱은 클라이언트 전송 전까지 비공개(8장 배분 후 나머지 24장도 비공개) |
| 시간 조작(타이머) | 서버 시계 기준 턴 타이머. 클라이언트 시간은 표시용 |
| 봇/매크로 | 턴 시간 분포·입력 패턴 분석, 비정상 속도 제한(초당 액션 rate limit), Play Integrity API / App Attest(선택), 신고·반복 제재 |
| 다중 계정·담합(팀 승부조작) | 랭크전은 랜덤 팀 배정(같은 팀 반복 방지), IP/기기 지문 기반 매칭 제한(같은 기기·같은 IP는 상대 팀 금지 옵션), 승률·점수 이전 패턴 통계 모니터링, 신고 처리, 시즌 랭크 보상 상위자 수동 검토 |
| 치팅 신고/분쟁 | 매치 시드 해시 + 액션 로그 보관(예: 90일), 재현 도구 |
| 서버 권한 남용/DB 직접 쓰기 | 클라이언트는 Supabase에 랭크/전적/매치 결과를 직접 쓰지 못함(RLS + service role은 게임 서버·Edge Function만). JWT 검증 실패 시 연결 종료 |
| 악성 닉네임/채팅 | 닉네임 금칙어·유니크·길이 제한, 채팅(도입 시) 사전 필터/신고/차단, 1차 출시는 감정표현(이모트)만 제공 |
| 열람/로깅 유출 | 서버 로그에 카드·토큰 등 민감 정보 마스킹, Sentry PII 스크럽 |

**추가 권장 사항**

- 룸 입장은 좌석 예약 토큰(1회용, 60초 만료)으로만 가능. 재접속은 동일 계정 + `reconnectToken`으로 같은 좌석 복구.
- 관전 기능(출시 후)은 스펙테이터 전용 뷰(모든 손패 숨김, 진행 중 트릭만)로 별도 구현. 지연 관전(3턴 지연) 옵션.
- 보안 테스트: 2단계에서 액션 퍼징(임의 `cardIds`, 임의 `seat`, 순서 뒤바뀜) 자동 테스트 추가.

---

## 8. 랜덤 매칭 · 랭크전 설계

### 8.1 게임 모드

| 모드 | 매칭 | MMR 반영 | 비고 |
|---|---|---|---|
| 커스텀 룸(지인/커뮤니티) | 초대 코드 6자리 | 없음(친선) | 방장 설정: 룰셋 고정, 관전 허용 여부, AI 봇 추가 가능 |
| 캐주얼 랜덤 | 랜덤 4인, MMR 무시 | 없음 | 초기 유저 부족 시 봇 충원 적극 활용 |
| 랭크전 | MMR 기반 4인 | 있음(Elo) | 솔로 큐 원칙, 탈주 페널티 강화 |

### 8.2 Elo/MMR 계산식 (`rating.ts` 구현)

- 초기 레이팅 **1200**, 최소 100, 스케일 400.
- 개인 기대 승률: `E_i = 1 / (1 + 10^((상대 팀 평균 − 내 레이팅) / 400))`
- 변동: `Δ_i = round(K_i × (S − E_i))`
  - `S = 1`(승), `0`(패), `0.5`(무승부: 양 팀 1000점 동시 도달 동점 등)
  - `K_i = 64` (배치: 누적 10판 미만), `32` (이후). 상위권 콜드다운(예: 2400+ K=16)은 운영 옵션으로 확장 가능.
- 팀 승패는 4명 모두에게 각자의 `E_i` 기준으로 반영(같은 팀 동료의 레이팅이 높을수록 내 기대치도 소폭 상승).
- 최소 레이팅 하한(100)으로 클램프. 반올림 절댓값.

**검증 예시(엔진 테스트와 동일)**

| 상황 | 팀 A | 팀 B | 결과 |
|---|---|---|---|
| 동일 1200(정규) | +16 / +16 | −16 / −16 | 1216 / 1184 |
| 동일 1200(배치, K=64) | ±32 | ±32 | 1232 / 1168 |
| 1000 vs 1400, 약체 승 | +29 / +29 | −29 / −29 | 업셋 보상 |
| 1000 vs 1400, 무승부 | +13 / +13 | −13 / −13 | 약체 소폭 상승 |

- **시즌**: 2~3개월 단위, 소프트 리셋 `round(1200 + (old − 1200) × 0.5)`; 시즌 보상은 상위 티어(브론즈/실버/골드/플래티넘/마스터 등) 기준, 티어 경계는 분포 백분위로 조정.
- **매치 결과 반영**: `finalize-match` Edge Function/서버 RPC에서 멱등(`match_id` 유니크)으로 `match_players.mmr_before/after/delta`, `ratings`, `rating_history` 갱신.
- **부정 매치 보정**: 탈주 발생 매치·봇 포함 매치·항복 매치는 별도 플래그와 변동 계수(§8.5).

### 8.3 랜덤 매칭 큐 알고리즘 (랭크전)

```
enqueue(user):
  entry = { userId, mmr, enqueuedAt: now, region, recentTeammates: [...] }
  ZADD queue:ranked:{region}:{season} enqueuedAt userId
  HSET queue:entry:{userId} ...

tick() every 1s:
  entries = 대기 중 entry (enqueuedAt 오래된 순)
  for each 기준 entry e (아직 미배정):
     tolerance = matchmakingTolerance(now - e.enqueuedAt)
       // 기본 100, 대기 1초마다 +10, 최대 600  (§ matchmakingTolerance)
     candidates = [x | x 未배정 && |x.mmr - e.mmr| <= tolerance && !recentTeamConflict]
     if candidates.length >= 4:
        pool = e + 가까운 후보 3명 (mmr 차 최소)
        partition = pool의 3가지 2:2 분할 중 |avgA - avgB| 최소 (동률 시 랜덤)
        최근 팀메이트 반복(예: 최근 3매치) 조합은 페널티/제외
        room = createRoom(partition, mode='ranked')
        ZREM/HDEL 예약(원자적 Lua 또는 락) → roomToken 발급 푸시
```

- **신규 보호**: 배치(<10판) 플레이어는 우선 배치 풀에서 묶되, 대기 30초 초과 시 일반 풀로 확대.
- **큐 이탈**: 앱 백그라운드/연결 해제 시 30초 후 자동 제거. 재진입 시 대기 시간 유지(5분 내).
- **지역/언어**: `region`(ap-northeast-2 등) 우선 매칭, 40초 초과 시 인접 지역(도쿄/싱가포르)까지 확대(핑 150ms 이하).
- **동시성**: 매칭 워커는 리전당 1~2 인스턴스(리더 선출/Redis 락). 룸 생성 실패 시 큐 복구.

### 8.4 초기 유저 부족 시 AI 봇 대체 옵션

- **목적**: 초기 트래픽에서 대기 시간 폭증 방지. 랭크 신뢰도 훼손을 막기 위해 **명시적 표시 + 동의 기반**.
- **트리거(제안)**:
  - 캐주얼: 15초 대기 시 "봇과 빠르게 시작" 버튼 노출, 40초 대기 시 자동 충원(사용자 설정에서 끌 수 있음).
  - 랭크: 60초 대기 시 "봇 포함 매치 허용" 옵트인 버튼(기본 꺼짐). 옵트인 시 팀당 최대 1봇, 사람 3명 + 봇 1명 구성을 우선(가능하면 3명+1봇 → 2명+2봇 순).
- **봇 구성**: `apps/server/src/bot/` (2단계).
  - `heuristicBot`: 엔진의 `evaluatePlay`로 합법 수를 열거해 규칙적 선택(리드: 가장 낮은 싱글/페어 우선, 추종: 파트너가 이기고 있으면 패스, 폭탄은 상대 콜 시에만 등). 봉황/마작 소원은 단순 규칙.
  - 난이도 2~3단계(초급: 무작위 합법 수 중 최소값 / 중급: 휴리스틱 / 고급: 간단 MCTS는 3단계 이후).
  - 봇은 라지티츄/스몰티츄티츄을 하지 않음(또는 초급만 스몰티츄 고정 룰).
- **랭크 반영**:
  - 봇 포함 매치는 `matches.is_bot_match = true`. MMR 변동은 **사람 팀 기준으로 계산하되 변동 계수 ×0.5** (봇을 이겨서 랭크 상승하는 파밍 방지). 봇은 레이팅 없음(또는 고정 레이팅).
  - 봇전만 반복하는 계정은 랭크 상승이 느리도록 계수 제한(예: 봇 매치 하루 3회까지 랭크 반영).
- **UI**: 봇 이름 앞 `BOT` 배지, "봇 포함 매치" 라벨, 결과 화면에 표시.

### 8.5 탈주/잠수 시 AI 대리 플레이 및 페널티

| 상황 | 처리 |
|---|---|
| 연결 끊김 | 하트비트(5초) 미응답 3회 또는 소켓 close 감지 → 상태 `DISCONNECTED`, 30초 재접속 유예. 좌석·핸드·타이머는 서버가 유지 |
| 재접속 | JWT + reconnectToken → 같은 좌석/상태로 즉시 복원(PlayerView 전체 스냅샷 + 진행 중 타이머 남은 시간) |
| 턴 시간 초과(연결 상태) | 1회: 경고 + 자동 진행(리드: 가장 낮은 합법 수, 추종: 패스, 라지티츄/스몰티츄/교환: 기본값). 2회 누적(매치 내) 또는 60초 이상 끊김 지속: **AI 봇 대리 플레이 시작** |
| AI 대리 플레이 | 서버가 사람 대신 `heuristicBot` 액션 생성(엔진 검증 동일). 라지티츄/스몰티츄티츄·교환은 타임아웃 기본값으로 처리. 대리 중 상태를 팀원·상대 모두에게 표시("연결 끊김 — 봇 대리 중") |
| 복귀 | 언제든 재접속 시 즉시 조종권 회수 |
| 탈주 확정 기준 | 유예(30초) + 봇 대리 상태에서 매치 종료까지 미복귀, 또는 앱에서 명시적 이탈/항복 |
| 탈주자 본인 페널티 | 해당 매치 패배 처리 + Elo 패배 반영 + **추가 감점(예: −10 MMR 또는 팀 감소분 1.5배)**, 매칭 제재: 1회 10분 → 2회 1시간 → 3회 24시간 → 누적 7일 (주간 초기화). 반복 시 30일 |
| 팀원 보호 | 탈주 발생 팀의 남은 팀원: 패배 시 MMR 감소 **50% 완화**(최소 −1), 승리 시 정상 반영. (봇 대리 플레이로 끝까지 진행) |
| 상대 팀 | 승리 보상 정상 반영(상한 적용: 탈주 상대 매치에서 얻는 MMR은 최대 +16). 봇 대리 상대와의 파밍 방지 |
| 항복 투표 | 라운드 사이(ROUND_END)에만 가능. **4명 중 3명 이상** 동의 시 매치 종료(항복 팀 패배). Elo는 패배 반영(탈주 페널티 없음). 탈주자가 있으면 투표 없이 잔여 인원 과반으로 가능 |
| 조기 종료/중단 | 서버 장애 등으로 매치 무효화 시 `status='abandoned'`, `no_contest`로 MMR 변동 없음(보상/페널티 없음) |

**데이터 기록**: `match_players.abandoned`, `matches.status='abandoned'`, `matches.ended_at`, 액션 로그에 마지막 수신 시각·대리 전환 시각 저장 → 랭크 정산과 제재 근거로 사용.

---

## 9. 스토어 출시 체크리스트

> 정책은 수시로 바뀝니다. 제출 시점의 최신 공식 요건을 다시 확인하세요.

### 9.1 공통 준비물

- [ ] 앱 이름 **트릭포 / TrickFour**, 아이콘·스플래시·스토어 스크린샷 자체 제작(원작 요소 미사용)
- [ ] 스토어 설명(한국어/영어) — 원작 상표("Tichu") 키워드/설명 금지
- [ ] 개인정보처리방침 URL(공개 웹 페이지; 한국어·영어) + 앱 내 링크
- [ ] 이용약관 URL(게임 이용약관/커뮤니티 가이드라인)
- [ ] **계정 삭제 기능**: 앱 내 설정 → 계정 삭제(즉시/유예 선택) + 웹에서도 요청 가능한 URL(Google Play/Apple 모두 요구)
- [ ] 고객지원 이메일/문의 창구, 버전 표기, 릴리스 노트
- [ ] 오픈소스 라이선스 화면
- [ ] 테스트 계정(심사용) 또는 게스트 모드로 전체 기능 심사 가능하도록 구성
- [ ] 연령 등급 설문(폭력/성/언어/도박/소셜 등) — 채팅/감정표현 포함 여부 반영
- [ ] 접근성: 색 대비, 문양 아이콘 이중 표기, 글자 크기

### 9.2 Google Play

- [ ] Play Console 개발자 계정(등록비 25달러 1회), 본인 확인(개인 계정은 신원 확인 필요)
- [ ] 앱 서명: Play App Signing 사용(업로드 키 별도 보관)
- [ ] target API level: 제출 연도의 최신 정책 요건 확인(최근 몇 년간 매년 상향)
- [ ] 내부 테스트 → 비공개(알파) → 비공개 테스트(신규 개인 계정은 일정 인원·기간의 비공개 테스트 요건 존재) → 프로덕션
- [ ] **Data safety 양식**: 수집 데이터 유형(이메일, 사용자 ID, 게임 활동·전적, 기기/진단), 암호화 전송 여부, 삭제 요청 가능 여부 정확히 기재
- [ ] 개인정보처리방침 URL 등록
- [ ] 앱 콘텐츠: 광고 포함 여부(1차 무광고면 "광고 없음"), 인앱 결제 여부, 콘텐츠 등급 설문, 타깃 사용자 연령
- [ ] 계정 삭제 URL 등록
- [ ] 사전 등록(선택), 출시 트랙 단계적 배포(스테이징 %)
- [ ] Play Integrity API(부정행위/변조 기기 감지, 2단계 이후)
- [ ] 권한: 최소 권한만 요청(알림, 진동 등), 불필요 권한 제거

### 9.3 Apple App Store

- [ ] Apple Developer Program(연 99달러), App Store Connect 앱 등록, Bundle ID(`app.trickfour` 등) 확정
- [ ] Sign in with Apple 제공(다른 소셜 로그인을 제공하면 Guideline 4.8에 따라 필요) — 게스트 로그인만 제공해도 구현 권장
- [ ] 계정 삭제 in-app 제공(Guideline 5.1.1(v))
- [ ] App Privacy(개인정보 영양 정보): 수집 항목·목적·연결 여부·추적 여부(ATT 필요 시 구현)
- [ ] 앱 심사 정보: 테스트 계정, 데모 영상/설명, 비고(규칙 게임 설명)
- [ ] 가이드라인 4.2 최소 기능(웹 래퍼 아님), 2.1 완성도(크래시·빈 화면 없음), 5.1.1 데이터 수집·공유, 3.1.1 인앱 구매(유료 아이템 도입 시 Apple IAP 필수)
- [ ] 연령 등급, 스크린샷 규격(iPhone/iPad 각 필수 크기), 앱 미리보기(선택)
- [ ] TestFlight 외부 테스터 베타 → 심사 제출
- [ ] 수출 규정(암호화 사용 여부 설문: HTTPS 사용 시 표준 암호화 예외 해당 여부 확인)

### 9.4 한국(KR) 추가 고려사항

- [ ] **게임물 등급분류**: 모바일 앱스토어는 자체등급분류사업자(Google/Apple 등)를 통한 등급 분류 절차 확인 — 스토어 콘텐츠 등급 설문과 별개로 국내 등급 표시 요건 확인
- [ ] **확률형 아이템**: 1차 출시에는 확률형 아이템(가챠) 없음 → 확률형 아이템 정보 공개 의무 해당 없음. 도입 시 별도 요건 준수
- [ ] **개인정보보호법(PIPA)**: 처리방침에 수집 항목·목적·보유 기간·파기 방법·제3자 제공·처리위탁·국외 이전(Supabase/AWS 등 리전)·이용자 권리·보호책임자 기재
- [ ] 만 14세 미만 가입 시 법정대리인 동의 절차(또는 14세 미만 가입 제한 + 게스트 체험)
- [ ] 탈퇴 시 지체 없이 파기(법정 보존 항목 예외: 거래 기록 등)
- [ ] 유료 아이템/광고 도입 시: 통신판매업 신고, 청소년 결제 보호, 광고 표시·동의(맞춤형 광고)
- [ ] 로그인 방식: 카카오/네이버 로그인 도입 여부는 3단계에서 결정(Supabase OAuth provider)

### 9.5 출시 전 QA 체크(게임 기능)

- [ ] 4인 풀 라운드: 라지티츄/스몰티츄티츄, 교환, 소원, 개, 용, 폭탄, 더블 승리, 1000점 매치 종료
- [ ] 재접속/봇 대리/턴 타임아웃/항복 투표/탈주 페널티
- [ ] 교환 단계에서 앱 종료 후 재진입(제출 상태 복원)
- [ ] 저속 네트워크(3G 에뮬레이션)·패킷 손실에서 상태 불일치 없음
- [ ] 동시 접속 부하 테스트(룸 N개), 매칭 워커 동시성
- [ ] 계정 삭제 후 재가입/개인정보 삭제 확인

---

## 10. 2단계 실시간 서버 설계 초안 (프로토콜)

### 10.1 클라이언트 → 서버 메시지 (액션 의도)

```ts
type ClientAction =
  | { type: 'decideGrandCall'; actionId: string; call: boolean }
  | { type: 'submitExchange'; actionId: string; pick: { toNext: string; toPartner: string; toPrevious: string } }
  | { type: 'decideSmallCall'; actionId: string; call: boolean }
  | { type: 'playCards'; actionId: string; cardIds: string[]; wish?: number }
  | { type: 'pass'; actionId: string }
  | { type: 'chooseDragonGift'; actionId: string; targetSeat: 0 | 1 | 2 | 3 }
  | { type: 'beginNextRound'; actionId: string }     // ROUND_END에서 방장/서버가 트리거
  | { type: 'requestSurrender'; actionId: string }    // ROUND_END에서만
  | { type: 'emote'; emoteId: string };
```

### 10.2 서버 → 클라이언트 메시지

```ts
type ServerMessage =
  | { type: 'state'; stateVersion: number; view: PlayerView }
  | { type: 'actionRejected'; actionId: string; code: string; message: string }
  | { type: 'turnTimer'; seat: Seat; deadlineEpochMs: number; phase: GamePhase }
  | { type: 'connection'; seats: { seat: Seat; connected: boolean; botControlled: boolean }[] }
  | { type: 'bombWindow'; openedBy: Seat; deadlineEpochMs: number }   // 오프턴 폭탄 윈도우
  | { type: 'matchFinalized'; matchId: string; result: RoundResult | null; scores: [number, number]; mmr?: { seat: Seat; delta: number; after: number }[] }
  | { type: 'error'; code: string; message: string };
```

- `stateVersion`은 액션 성공마다 +1. 클라이언트는 `expectedStateVersion`을 보내 구버전/중복 액션을 거부.
- 좌석별 뷰가 각기 다르므로 서버는 4명에게 서로 다른 `state` 메시지를 보냅니다(Colyseus state sync 대신 커스텀 메시지 방식이 단순·안전).

### 10.3 서버 디렉터리(계획)

```
apps/server/
├── package.json          # @trickfour/server
├── src/
│   ├── index.ts          # HTTP health + Colyseus Server
│   ├── rooms/TableRoom.ts
│   ├── auth/verifyJwt.ts
│   ├── matchmaking/worker.ts
│   ├── bot/heuristicBot.ts, legalMoves.ts   # (엔진에 legal move 열거 추가 예정)
│   ├── persistence/matches.ts               # Supabase service role
│   └── timers/turnTimers.ts
└── test/                 # 룸 시나리오 통합 테스트
```

### 10.4 3단계 모바일 앱 디렉터리(계획)

```
apps/mobile/
├── package.json          # @trickfour/mobile (Expo)
├── app.json / app.config.ts
├── src/
│   ├── branding.ts
│   ├── navigation/
│   ├── screens/          # Home, Matchmaking, Table, RoundResult, MatchResult, Profile, Settings, CustomRoom, Legal
│   ├── components/       # Card, HandFan, TrickArea, PlayerBadge, CallButtons, WishPicker, DragonGiftPicker
│   ├── state/            # zustand stores (session, room)
│   ├── services/         # supabase, colyseus, analytics
│   └── theme/            # colors, card art assets
└── assets/
```

---

## 11. 로드맵과 리스크

### 11.1 단계별 로드맵

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| **1단계 (완료)** | 설계 문서(아키텍처·룰·출시 체크리스트), `@trickfour/game-engine` 구현, 단위 테스트, README, 공개 저장소 초기 커밋 | `npm run typecheck`·`npm test`(Vitest)·`npm run build` 통과 |
| **2단계** | Colyseus 실시간 서버, Supabase Auth/DB 스키마/RLS/Edge Functions, 랜덤·랭크 매칭 워커(Redis), 초대 코드 룸, 턴 타이머·재접속·봇 대리·탈주 페널티, Elo 정산, 통합/부하 테스트, 스테이징 배포 | 4인 봇/인간 혼합 풀매치가 서버에서 완주, 재접속·봇 대리 시나리오 통과, Elo 멱등 정산 |
| **3단계** | Expo 모바일 앱 UI(테이블·애니메이션·사운드), 소셜 로그인, 전적/리더보드/프로필, 개인정보처리방침·약관·계정 삭제 화면, EAS 빌드, 스토어 심사 제출 | iOS/Android TestFlight·내부 테스트 빌드, 스토어 체크리스트 완료 |
| **4단계 (출시 후)** | 시즌 보상·랭크 티어, 관전/리플레이, 친구·파티, 이모트 확장, 고급 봇, 다국어 | 운영 지표 기반 |

### 11.2 주요 리스크와 대응

| 리스크 | 영향 | 대응 |
|---|---|---|
| 룰 해석 혼선(마작 스트레이트 등) | 분쟁/버그 | `docs/RULES.md`를 단일 기준으로 고정, 엔진 테스트로 강제, 룰 화면에 동일 내용 게시 |
| 초기 유저 부족 → 매칭 대기 | 이탈 | 봇 충원(명시·동의), 커스텀 룸/초대 코드 중심 커뮤니티 공략, 캐주얼 모드 |
| 탈주·잠수 | 게임 경험 저하 | 타이머·봇 대리·페널티·팀원 보호(§8.5), 신고/제재 |
| 부정행위·담합 | 랭크 신뢰도 | 서버 권위 판정, 뷰 필터링, 랜덤 팀, 통계 모니터링, 시즌 리셋 |
| 상표/저작권 문제 | 스토어 반려/법적 분쟁 | 자체 브랜딩·문양·아트, 상표 검색·출원, 스토어 문구 점검(5장) |
| 스토어 심사 반려 | 출시 지연 | 계정 삭제·개인정보처리방침·Sign in with Apple 등 체크리스트 선반영, 테스트 계정 제공 |
| 네트워크 지연/끊김 | 상태 불일치 | 서버 권위 상태, 재접속 스냅샷, 시퀀스/버전 검증, 지역 서버 |
| 룰 버전 변경 | 진행 중 매치 오류 | `RULESET_VERSION` 고정, 구버전 병행 지원 |

---

## 부록 A. 엔진 테스트가 검증하는 범위(요약)

- 덱 56장 구성, 카드 점수 합계 100, 시드 셔플 결정성
- 싱글/페어/트리플/풀하우스/연속 페어/스트레이트/폭탄 판정과 비교, 봉황 와일드·단일 값, 용·개·마작 제약
- 소원 이행 판정(단일/페어/트리플/풀하우스/스트레이트/계단/폭탄, 봉황 예외, 실제 카드 규칙)
- 점수 정산(일반 이관, 더블 승리 200, 콜 ±200/±100, 파트너 승리 무관, 덱 100점 보존)
- 상태 머신: 라지티츄 → 6장 배분 → 교환(동시·검증) → 스몰티츄 → PLAY, 소원 유지/강제, 오프턴 폭탄, 개, 용 양도, 아웃/더블 승리/3아웃, 용 마지막 트릭, 1000점 매치 종료, 다음 라운드(딜러 회전·점수 유지)
- 뷰 필터링(타인 손패·덱·교환 선택 비노출, 라운드 종료 꼴찌 손패 비노출, 복사본)
- 팀 Elo(동일/업셋/무승부/배치 K/최소 레이팅/커스텀 설정), 매칭 허용 폭
