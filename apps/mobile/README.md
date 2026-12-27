# `apps/mobile` — 트릭포(TrickFour) Expo 모바일 앱 (3단계 UI + 4단계 배포·출시 준비 완료)

> 상태: **3단계 모바일 UI 구현 + 4단계(브랜딩 에셋·EAS 빌드 설정·약관/정책 시트·계정 삭제 서버 연동) 완료** — `@trickfour/mobile` (Expo SDK 58 · React Native 0.88 · TypeScript · 버전 1.0.0)
> 1사람 + AI 봇 3명 **오프라인 연습 모드**로 서버 없이 바로 한 판을 플레이할 수 있고, `@trickfour/server`의 HTTP·WebSocket 프로토콜에 연결해 **친선 방(초대 코드) · 랜덤 매칭(일반/랭크) · 게임 테이블 · 랭킹**을 사용할 수 있습니다.
> 4단계에서 자체 제작 **앱 아이콘·적응형 아이콘·스플래시·파비콘**(해·달·별·구름 모티프), `eas.json`(development/preview/production), `app.json` 아이콘 연결·버전 1.0.0·권한 최소화, 앱 내 **이용약관·개인정보처리방침·오픈소스 라이선스 시트**, **계정 삭제(`DELETE /account`) 연동**, 리더보드 **닉네임 표시**, `EXPO_PUBLIC_SERVER_URL` 운영 주소 전환을 추가했습니다.
> 외부 클라우드 배포·앱스토어 제출·유료 계정 생성은 하지 않았으며(사용자 작업 — `docs/DEPLOY.md`, `docs/STORE_LISTING.md`), 상표/저작권 안전을 위해 **자체 문양(해·달·별·구름)** 과 **자체 특수패 표기(참새·개·봉황·용)** 만 사용합니다.

---

## 1. 빠른 시작

### 1.1 필요 환경
- Node.js ≥ 20 (개발 환경 v26.15.1, `/workspace/.tools/node/bin`)
- Expo Go 앱(실기기) 또는 Android 에뮬레이터 / iOS 시뮬레이터 / 웹 브라우저
- **오프라인 연습만 할 때는 서버가 필요 없습니다.** 온라인 기능은 같은 저장소의 `@trickfour/server`를 로컬에서 실행합니다.

```bash
# 저장소 루트에서
npm install
npm run build          # game-engine 빌드 → server 빌드
npm run dev:server     # http://0.0.0.0:2567 (health: /health)

# 다른 터미널에서 모바일 앱 실행
npm run dev:mobile     # = npm run start --workspace @trickfour/mobile (Expo 개발 서버)
```

Expo 개발 서버가 열리면 QR 코드를 Expo Go로 찍거나, 터미널에서 `a`(Android 에뮬레이터) / `i`(iOS 시뮬레이터) / `w`(웹)를 누릅니다.

### 1.2 접속 주소 (중요)

| 실행 환경 | 설정 화면의 서버 주소 | 비고 |
|---|---|---|
| **Android 에뮬레이터** | `http://10.0.2.2:2567` (기본값) | 에뮬레이터에서 호스트 PC의 `localhost`는 `10.0.2.2` |
| **iOS 시뮬레이터 / 웹** | `http://localhost:2567` (기본값) | 같은 기기에서 서버 실행 |
| **실기기 (Expo Go)** | `http://<PC의 LAN IP>:2567` | 예: `http://192.168.0.10:2567` — PC와 폰이 같은 Wi‑Fi, 방화벽에서 2567 포트 허용 |
| 운영(4단계) | `https://<도메인>` | 리버스 프록시 TLS 종료 → 앱이 자동으로 `wss://` 사용 |

- 앱의 **설정 → 서버 주소**에서 프리셋(Android 에뮬레이터 / iOS·웹 / 실기기 예시)을 고르거나 직접 입력하고 **연결 테스트**(`GET /health`)**·주소 저장**을 누릅니다.
- 주소를 바꾸면 기존 게스트 토큰은 초기화되고 새 서버에서 다시 발급됩니다.
- 개발 서버는 환경변수 없이 인메모리 저장소로 기동됩니다(자세한 내용은 [`apps/server/README.md`](../server/README.md)).

### 1.3 스크립트

```bash
npm run dev:mobile                       # Expo 개발 서버 (workspace @trickfour/mobile)
npm run typecheck --workspace @trickfour/mobile
npm run test --workspace @trickfour/mobile    # Vitest 105개 (아래 7장)
npm run export:mobile:web                # expo export --platform web → apps/mobile/dist (정적 웹 빌드 · 웹 우선 출시 산출물)
python3 apps/mobile/scripts/generate_brand_assets.py   # 4단계: 아이콘/적응형/스플래시/파비콘 재생성 (Pillow)
```

> 참고: 이 개발 컨테이너(메모리 4GB·다중 워커 제약)에서는 `expo export --platform web`을 기본 워커 수로 실행하면 Metro 워커 스레드가 `Fatal process out of memory (CodeRange)`로 종료되는 현상이 있었습니다.
> `--max-workers 1` + `NODE_OPTIONS=--max-old-space-size=1024`로 실행하면 정상 번들링됩니다(`export:web` 스크립트에 `--max-workers 1` 포함, `dist/`는 `.gitignore` 제외). 결과: `Web Bundled … apps/mobile/index.ts (261 modules)`, JS 627KB.
> 웹 우선 출시용 `public/` 파일(`manifest.json`, `_redirects`, `index.html` 템플릿, `icons/`)이 `dist/`로 함께 복사됩니다. 배포 절차는 [`docs/WEB_DEPLOY.md`](../../docs/WEB_DEPLOY.md).
> 일반 PC에서는 기본 설정으로도 동작합니다.

---

## 2. 구현된 화면

| 화면 | 파일 | 주요 내용 |
|---|---|---|
| **홈 / 로비** | `src/screens/HomeScreen.tsx` | 브랜드(트릭포/TrickFour), 게스트 세션·닉네임·연결 상태, MMR/티어 요약(티어 배지·진행 바·판수/승/승률/최고 MMR), **혼자 연습 (AI 3명)**, **일반 랜덤 매칭**, **랭크 랜덤 매칭**, **친선 방 만들기**, **초대 코드 6자리 참가**, 하단 내비게이션(홈/랭킹·전적/설정) |
| **매칭 대기** | `src/screens/MatchmakingScreen.tsx` | `queued.position`(대기 순서), 경과 시간(로컬 ticker), **AI 봇 충원 허용** 토글(일반 기본 ON / 랭크 옵트인), 옵션 변경 시 취소→재등록, 대기 취소, 재접속 유예 안내 |
| **친선 방 대기실** | `src/screens/RoomLobbyScreen.tsx` | 6자리 **초대 코드 크게 표시 + 복사(expo-clipboard) + 공유(Share)**, 4좌석 그리드(방장 👑/나/BOT/준비 완료/연결 끊김/봇 대리/탈주), 방장의 **빈 자리 AI 봇 추가·봇 제거·전체 채우기·게임 시작**, 참가자의 **준비 토글**, 나가기 |
| **게임 테이블 (핵심)** | `src/screens/TableScreen.tsx` | 상·좌·우 상대(팀원/적) 좌석 배지 · 내 좌석, **점수 헤더**(우리/상대 팀 점수·라운드·트릭·목표 점수), **중앙 트릭 영역**(제출된 카드·현재 족보/마지막 제출자·소원 배지·연속 패스·폭탄 윈도우 배지), **하단 손패**(선택 토글·합법 수 하이라이트 `getLegalPlays`·좌/팀원/우 교환 슬롯), **턴 타이머 카운트다운**(`deadlineEpochMs`), 페이즈별 컨트롤, 라운드 종료 요약, 매치 종료 결과 오버레이(승패·최종 점수·`mmr` 변동·로비 복귀) |
| **랭킹 / 전적** | `src/screens/RankingScreen.tsx` | 내 로컬 랭크 전적 카드(MMR·티어·판수·승률·최고 MMR), 서버 `GET /leaderboard?limit=20` 리더보드(순위·**닉네임(없으면 ID 축약)**·MMR·전적·승률), 로딩/빈 상태/오프라인 오류 안내 + 새로고침 |
| **설정** | `src/screens/SettingsScreen.tsx` | 서버 주소 입력 + 프리셋 + WS URL 표시 + **연결 테스트** + 저장, 닉네임 저장·**게스트 세션 재발급**, **진동/효과 옵션**, **룰 요약 카드**(펼치기), **약관·정책 시트**(이용약관 / 개인정보처리방침 / 오픈소스 라이선스 — `src/components/LegalSheet.tsx`), **계정 삭제**(서버 세션이 있으면 `DELETE /account` 후 로컬 삭제, 오프라인/게스트 모드 안내 유지), 버전/저장소 정보 |

### 2.1 게임 테이블 페이즈별 컨트롤

| `PlayerView.status` | UI |
|---|---|
| `GRAND_DECISION` / `GRAND_WAITING` | “그랜드 콜!” / “안 함”(±200 안내), 다른 좌석 결정 진행도(n/4) |
| `EXCHANGE_PICK` / `EXCHANGE_WAITING` | **왼쪽(이전)·팀원·오른쪽(다음)** 3슬롯 선택 → 손패 카드 탭으로 배정(슬롯 탭으로 해제) → “교환 제출”, 제출된 3장 요약 |
| `SMALL_DECISION` / `SMALL_WAITING` | “스몰 콜!” / “안 함”(±100 안내), 결정 진행도 |
| `YOUR_LEAD` / `YOUR_TURN` | 합법 카드 하이라이트(초록 테두리), 선택 카드 조합 판정(족보명 표시), **내기**, **패스**(`legal.canPass`), 소원 이행 강제 경고, PLAY 중 **스몰 콜!** 버튼(`legal.canCallSmall`) |
| `WAITING` | 상대 차례 표시, **오프턴 폭탄**(`legal.canPlayOutOfTurnBomb`) 카드 선택 → “폭탄!” 버튼 |
| `OUT` | 관전 안내 |
| `DRAGON_GIFT_DECISION` / `DRAGON_GIFT_WAITING` | **용 트릭 양도 모달**(상대 팀 좌석만 선택) |
| 마작(참새) 포함 플레이 | **소원 랭크 모달**(2~10, J, Q, K, A / 소원 없음 / 취소) |
| `ROUND_END` | 라운드 요약 모달(카드 점수·콜 보너스·라운드 변동·누적 점수·콜 이벤트·아웃 순서·꼴찌 이관) + **다음 라운드** |
| `MATCH_END` | 결과 모달(승리/패배/무승부, 최종 점수, MMR 변동 또는 “오프라인 연습 — 반영 없음”, 좌석별 MMR 표) + **로비로 돌아가기** |

- 중간에 나가기는 확인 모달을 거치며, 진행 중 나가기는 **탈주**임을 안내합니다(서버가 봇 대리로 완주·페널티 정산).
- 앱이 백그라운드로 가도 서버 상태·타이머는 유지되며, 같은 토큰으로 재접속하면 서버가 같은 좌석을 복원합니다(자동 재접속: 1s → 2s → 4s → 8s → 10s 백오프).

---

## 3. 오프라인 연습 모드 (서버 불필요)

- 홈의 **혼자 연습 (AI 3명)** → `@trickfour/game-engine`의 `createMatch` · `getPlayerView` · `chooseBotAction` · `chooseTimeoutAction`을 앱 안에서 직접 실행합니다.
- 좌석 0 = 나, 좌석 1·2·3 = AI 봇 3명(팀은 마주보는 0·2 vs 1·3). AI는 서버의 봇 대리·타임아웃과 같은 휴리스틱을 사용합니다.
- 온라인과 **똑같은 `PlayerView` 모양**을 화면에 흘려보내므로 테이블 UI·합법 수 힌트·타이머·모달이 완전히 동일하게 동작합니다.
- 사람 입력 대기 중에는 서버 기본 제한 시간과 같은 값(그랜드/교환/스몰 20초, 플레이 25초, 용 양도 15초)의 카운트다운이 표시되고, 시간이 지나면 `chooseTimeoutAction`으로 자동 진행합니다.
- 오프라인 연습 결과는 랭크·전적(MMR)에 반영되지 않습니다. 중간에 종료해도 페널티가 없습니다.

---

## 4. 디렉터리 구조

```
apps/mobile/
├── package.json              # @trickfour/mobile (Expo SDK 58, RN 0.88, React 19.3, version 1.0.0)
├── app.json                  # Expo 설정: 트릭포, slug trickfour, scheme trickfour, app.trickfour,
│                             #   icon/splash/android.adaptiveIcon/web.favicon 연결, version 1.0.0, 권한 최소화(카메라·마이크·위치·연락처 차단)
├── eas.json                  # 4단계: EAS Build/Submit 프로필 (development / preview / production)
├── assets/                   # 4단계: icon.png(1024) · adaptive-icon.png · splash-icon.png · favicon.png(48)
├── scripts/generate_brand_assets.py  # 4단계: Pillow로 브랜딩 에셋 생성 (재현 가능)
├── tsconfig.json             # expo/tsconfig.base + strict + noUnused* + verbatimModuleSyntax
├── babel.config.js           # babel-preset-expo
├── metro.config.js           # npm workspaces 모노레포 (watchFolders/nodeModulesPaths)
├── vitest.config.mts         # Vitest (엔진·서버 소스 alias, react-native → react-native-web)
├── index.ts / App.tsx        # registerRootComponent, SafeAreaProvider·StatusBar·AppNavigator
├── src/
│   ├── theme.ts              # 디자인 토큰: 색·간격·타이포, 4문양·특수패 테마, 카드 표시 스타일, 족보 라벨 (BRAND.version 1.0.0)
│   ├── legal/documents.ts    # 4단계: 앱 내 이용약관·개인정보처리방침·오픈소스 라이선스 문서
│   ├── utils/
│   │   ├── format.ts         # 티어(MMR 구간)·진행도·시간·승률·좌석 관계·리더보드 표시 이름(닉네임 fallback) 포맷
│   │   └── codes.ts          # actionId(UUID v4 fallback)·requestId·초대 코드 정규화/검증
│   ├── net/
│   │   ├── protocol.ts       # 서버 프로토콜 타입 미러 (PROTOCOL_VERSION = 1.0.0, LeaderboardRow.nickname)
│   │   ├── config.ts         # 서버 주소 정규화(http/ws), HTTP·WS URL, 플랫폼별 기본 주소, EXPO_PUBLIC_SERVER_URL
│   │   ├── session.ts        # POST /auth/guest, GET /health, GET /leaderboard(닉네임), DELETE /account
│   │   ├── storageCore.ts    # 저장소 어댑터 코어(SecureStore/Web/메모리) + JSON 헬퍼
│   │   ├── storage.ts        # expo-secure-store → 웹 localStorage → 메모리 fallback 팩토리
│   │   └── socket.ts         # WebSocket 클라이언트(?token=, 자동 재접속, ping, actionId+expectedStateVersion)
│   ├── state/
│   │   ├── createStore.ts    # 의존성 없는 최소 외부 스토어 (useSyncExternalStore용)
│   │   ├── appState.ts       # AppState 모델 + 서버 메시지 순수 리듀서 + MMR/전적 반영
│   │   ├── appController.ts  # 스토어 ↔ HTTP/WS ↔ 오프라인 엔진 연결, 액션·로비 메서드, deleteAccount(), 저장소 영속화
│   │   ├── offlineMatch.ts   # 오프라인 1인+AI 3명 컨트롤러 (봇 진행·타임아웃·다음 라운드)
│   │   ├── legal.ts          # PlayerView → 합법 수(getLegalPlays), 카드 선택/교환 슬롯 헬퍼
│   │   └── useAppStore.ts    # useAppState() 훅
│   ├── components/
│   │   ├── PlayingCard.tsx   # 카드 1장(md/sm/xs/lg, 뒷면, 선택·합법·비활성, 점수 칩, 접근성 라벨)
│   │   ├── HandFan.tsx       # 손패 줄바꿈 배치(14장=7×2), 선택·슬롯 라벨
│   │   ├── SeatBadge.tsx     # 좌석 배지(나/팀원/상대·카드 수·차례·콜·AI·봇 대리·연결 끊김·탈주·딜러)
│   │   ├── TurnTimerBar.tsx  # deadlineEpochMs 카운트다운 + 진행 바(5초 이하 빨강)
│   │   ├── ScoreHeader.tsx   # 상단 점수판(우리/상대 팀·라운드·트릭·목표·연결 상태·나가기)
│   │   ├── TrickArea.tsx     # 중앙 트릭(제출 카드·현재 족보·마지막 제출자·소원·패스·폭탄 배지)
│   │   ├── WishModal.tsx     # 마작 소원 랭크(2~A / 소원 없음)
│   │   ├── DragonGiftModal.tsx # 용 트릭 양도(상대 선택)
│   │   ├── ModalSheet.tsx    # 공용 모달 시트(배경 닫기 옵션, 스크롤, 푸터)
│   │   ├── LegalSheet.tsx    # 4단계: 약관·개인정보·오픈소스 라이선스 보기 시트(+ 본문 컴포넌트)
│   │   ├── Button.tsx        # 변형(primary/secondary/ghost/gold/danger)·로딩·44pt 최소 높이
│   │   ├── Toast.tsx         # 전역 공지(자동 4.2초 후 사라짐, 탭 닫기)
│   │   └── BottomNav.tsx     # 홈/랭킹·전적/설정 하단 탭
│   ├── navigation/AppNavigator.tsx  # 상태 기반 내비게이터 (React Navigation 미사용 — 의존성 최소화)
│   └── screens/              # Home · Matchmaking · RoomLobby · Table · Ranking · Settings
└── test/                     # Vitest 105개 (7장 아래 참고)
```

### 4.1 기술 선택 요약

| 항목 | 선택 | 이유 |
|---|---|---|
| 내비게이션 | **간단한 상태 기반 내비게이터** (`route: 'home'\|'matchmaking'\|'room'\|'table'\|'ranking'\|'settings'`) | 화면 6개뿐이라 React Navigation·react-native-screens 의존성/충돌/용량을 줄이고, 서버 메시지가 화면 전환을 직접 구동(예: `matchStarted` → 테이블) |
| 상태 스토어 | **자체 최소 스토어**(`useSyncExternalStore`) | zustand 없이 의존성 0, 리듀서(`applyServerMessage`)를 순수 함수로 분리해 단위 테스트 가능 |
| 토큰 저장 | **expo-secure-store** → 웹 `localStorage` → 메모리 fallback | 네이티브는 키체인/키스토어 암호화 저장, 웹 미리보기에서는 SecureStore가 비활성이라 자동 대체 |
| HTTP/WS | 표준 `fetch` + 내장 `WebSocket` | 별도 SDK 불필요, 프로토콜은 `apps/server/src/protocol.ts`와 1:1 미러(`src/net/protocol.ts`) |
| 카드 아트 | 코드 기반(색 + 유니코드 기호 + 한국어 라벨) | 에셋·폰트 의존 없이 모든 화면에서 선명, 색약 접근성(색만으로 구분하지 않음) 확보 |
| 클립보드 | expo-clipboard | 초대 코드 복사 |
| 진동 | React Native 내장 `Vibration` | 추가 의존성 없이 진동 옵션 구현 |

---

## 5. 서버 통신 · 상태 흐름

1. **세션**: 앱 시작 시 저장된 토큰을 불러오고, 없으면 `POST /auth/guest`(닉네임) → `{ token, user }`를 저장소에 보관 → `ws://<host>:2567/ws?token=...` 연결. 서버가 `welcome`을 보냅니다.
2. **로비**: `createRoom` / `joinRoom` / `fillBots` / `addBot` / `removeBot` / `setReady` / `startMatch` / `enqueue` / `cancelQueue` / `leaveRoom` → 서버의 `roomCreated`·`joined`·`roomInfo`·`queued`·`matched` 등을 `applyServerMessage` 리듀서로 반영.
3. **게임**: `matchStarted` → `state { stateVersion, view }` 수신. 화면은 **항상 `view`(PlayerView)만 렌더링**하며, 합법 수 힌트는 `getLegalPlays`를 뷰의 부분 상태(phase·turnSeat·wish·currentPlay·내 손패)에 적용해 로컬 계산합니다(`src/state/legal.ts`, 서버 테스트 헬퍼와 같은 방식 — 통합 테스트에서 엔진 원본과 완전 일치 확인).
4. **액션 전송**: `{ type:'action', actionId: UUID, expectedStateVersion: 마지막 state.version, action }`.
   - `actionRejected` 수신 시 공지로 표시하고, `STALE_STATE`면 `requestState`로 최신 스냅샷을 재요청합니다.
   - `turnTimer { deadlineEpochMs, remainingMs, ... }` → `TurnTimerBar` 카운트다운. `bombWindow` → 폭탄 기회 배지.
   - `connection` → 좌석 배지의 연결 끊김/봇 대리 표시.
5. **정산**: `MATCH_END` 뷰 + `matchFinalized` → 결과 오버레이. 랭크전이면 `mmr`에서 내 좌석의 `before/after/delta`로 로컬 프로필(MMR·판수·승·최고 MMR)을 갱신하고 기기에 저장합니다(이미 정산된 매치는 중복 반영하지 않음).
6. **재접속**: 연결이 끊기면 지수 백오프로 재접속하고, 같은 토큰이면 서버가 같은 방/좌석/큐를 복원합니다. 연결 복구 시 방/게임 중이면 `requestState`를 보내 최신 상태를 받습니다.

---

## 6. 디자인 · 상표 안전

- **표시명**: 트릭포 / TrickFour (`src/theme.ts`의 `BRAND`), 저장소·패키지 식별자 `@trickfour/mobile`, `app.trickfour`.
- **브랜딩 에셋(4단계, 자체 제작)**: 딥 네이비 `#12233D` + 골드/코랄/민트/스카이 포인트, **해·달·별·구름** 모티프의 카드 3장 팬(fan) 엠블럼. `assets/icon.png`(1024×1024, 불투명), `assets/adaptive-icon.png`(투명, 안전 영역 66% 안), `assets/splash-icon.png`(엠블럼 + “트릭포 / TRICKFOUR” 워드마크), `assets/favicon.png`(48×48 단순화). 생성 스크립트 `scripts/generate_brand_assets.py`(Pillow, 4× 슈퍼샘플링)로 재현 가능하며, 원작 요소를 사용하지 않습니다.
- **문양 4종**: 해(☀ · 주황) · 달(☾ · 파랑) · 별(★ · 보라) · 구름(☁ · 청록) — 색·기호·한글 라벨을 함께 표시.
- **특수패 4종**: 참새(마작 🐦) · 개(🐕) · 봉황(🕊) · 용(🐉) — 자체 아이콘/색/짧은 설명(예: “리드 전용 · 0점”).
- 카드 점수 칩: 5 = +5, 10·K = +10, 용 = +25, 봉황 = −25.
- 원작의 상표·문양 명칭·일러스트·카드 뒷면 디자인은 사용하지 않았습니다. 카드 뒷면은 자체 패턴(✦ 모노그램)입니다.
- 터치 타깃: 주요 버튼 최소 높이 44~46pt, 카드 터치 영역 50×72(md) / 38×54(sm, 좁은 화면용).
- 화면 폭 < 380dp이면 손패 카드를 `sm` 크기로 전환합니다.

---

## 7. 자동 검증 결과 (3~4단계 완료 기준)

| 검증 | 명령 | 결과 |
|---|---|---|
| 전체 타입체크 | `npm run typecheck` (game-engine + server + mobile) | ✅ 오류 0 |
| 전체 테스트 | `npm test` | ✅ **294개 통과** = 엔진 117 + 서버 72 + **모바일 105** |
| 엔진·서버 빌드 | `npm run build` | ✅ 통과 |
| Expo 웹 번들 스모크 | `npm run export:mobile:web` (= `NODE_OPTIONS=--max-old-space-size=1024 expo export --platform web --output-dir dist --max-workers 1`) | ✅ `Web Bundled …`, JS 번들 + `index.html`(한국어·manifest 링크) + `favicon.ico` + `manifest.json` + `_redirects` + `icons/` 생성 |
| UI 렌더 스모크(SSR) | `test/ui.render.test.tsx` · `test/account.test.tsx` | ✅ 핵심 컴포넌트 9개 + 약관 문서 본문(`LegalDocumentBody`) 렌더 |
| 실제 서버 통합 | `test/server.integration.test.ts` | ✅ 임시 서버 기동 → 게스트 발급 → 방 생성 → 봇 3명 → 준비/시작 → **뷰만으로 매치 완주** → 정산 → 나가기 (STALE_STATE 거부 처리 포함) |
| 브랜딩 에셋 확인 | `python3 apps/mobile/scripts/generate_brand_assets.py` + `read_file` 육안 확인 | ✅ 아이콘/적응형/스플래시/파비콘 — 48px·32px 축소에서도 식별 가능, 적응형 안전 영역 통과 |

### 7.1 모바일 테스트 105개 구성 (`apps/mobile/test/`)

| 파일 | 개수 | 검증 내용 |
|---|---|---|
| `offlineMatch.test.ts` | 9 | 오프라인 매치 초기 뷰(8장·덱 24), 봇 그랜드 콜 선행, 교환 검증(중복·손에 없는 카드)·버전 불변, PLAY 규칙 거부 코드(`CANNOT_PASS_ON_LEAD`·`CARD_NOT_IN_HAND`·`INVALID_COMBO`), 시드 결정성, 타임아웃 기본 동작, **1000점 매치 완주**, `beginNextRound` 거부, 사람 좌석 변경 |
| `legal.test.ts` | 5 | 매치 진행 중 사람 차례마다 **뷰 기반 합법 수 == 엔진 원본**(20회+ 비교), 비PLAY 빈 배열, 선택 카드 순서 무관 매칭, 선택 토글, 교환 슬롯 3장 완성/이동/해제 |
| `appState.test.ts` | 17 | welcome·프로토콜 불일치, roomCreated/roomInfo/좌석·시작 가능 판정, 내 좌석 추정, queued/queueLeft/matched, matchStarted/state(뷰·버전·타이머·폭탄 정리), actionRejected, turnTimer/bombWindow/connection, **matchFinalized 랭크 MMR·전적(승/패/무/이미 정산/비랭크)**, MATCH_END finalize 유지, 공지, 오프라인 결과, error |
| `utils.test.ts` | 15 | 티어 경계·진행도, 시간/경과/승률 포맷, 좌석 관계, actionId UUID v4 형식·고유성, requestId, 초대 코드 정규화/검증, 서버 주소 정규화/오류, HTTP·WS URL·토큰 인코딩, 플랫폼 기본 주소, 문양/특수패 테마·카드 면·점수 표시, **4문양 색 대비(WCAG AA 4.5:1)** |
| `net.test.ts` | 13 | guest 세션 요청/오류, health, leaderboard 파싱/빈/오류, 저장소 어댑터(SecureStore/웹/메모리 fallback·예외 처리), JSON 헬퍼, 최소 스토어 구독/부분 갱신/무알림 |
| `socket.test.ts` | 6 | 연결 상태 전이, `sendAction`(actionId·expectedStateVersion), 메시지 파싱(잘못된 프레임 무시), **최초 연결 실패 시 재시도 없음**, 연결 후 끊김 시 **1s→2s 지수 백오프 재접속**, close 후 재시도 중단 |
| `server.integration.test.ts` | 1 | 실제 서버 + 모바일 HTTP/WS/리듀서/합법 수로 친선 방 풀매치 완주·정산 (위 표 참고) |
| `ui.render.test.tsx` | 11 | PlayingCard(일반·특수 4종·뒷면·선택/합법 라벨), HandFan(손패 수·슬롯 라벨), SeatBadge(관계·콜·AI·봇 대리·연결 끊김·탈주·아웃), TurnTimerBar, ScoreHeader, TrickArea(빈 트릭 안내·실제 제출 카드·족보 라벨·폭탄 배지), **RuleSummary(콜·특수패 4종·폭탄·원투 렌더)** |
| `webDeploy.test.ts` | 18 | **웹 우선 출시**: 배포 도메인 초기 서버 주소(미설정 안내) · `app.json` web/PWA 값 · `public/manifest.json`·`icons`·`_redirects`·`index.html` 템플릿 · 루트 `vercel.json`/`netlify.toml`/`deploy-web.yml` · 룰 요약 데이터(그랜드/스몰 콜·특수패 4종·폭탄·원투·상표 안전) |
| `account.test.tsx` | 10 | **4단계**: 리더보드 nickname 파싱·표시 이름 fallback, `DELETE /account` 요청·401/404/405/네트워크 오류 구분, `EXPO_PUBLIC_SERVER_URL` 우선순위, 약관·개인정보·라이선스 3종 존재·내용·원작 상표 미포함·`LegalDocumentBody` 렌더 |

> 환경 제약으로 **실기기/에뮬레이터 UI 직접 조작 테스트와 실제 기기 빌드(EAS)는 수행하지 않았습니다.** Expo 웹 번들 생성·SSR 렌더·실서버 통합까지는 자동 검증했습니다.

---

## 8. 알려진 한계와 4단계(배포·실 DB·스토어 준비) 반영 현황

### 8.1 현재 한계 (4단계 반영 후)
- 인증은 로컬 게스트 세션(`POST /auth/guest`)만 지원합니다. Supabase Auth(Apple/Google/익명) 앱 로그인 연동은 아직 없습니다 — 서버는 Supabase JWT(HS256) 검증을 지원합니다.
- **계정 삭제**는 4단계에서 서버 연동되었습니다: 서버 세션이 있으면 `DELETE /account`(Bearer 토큰) → 서버가 레이팅·이력 파기 + 매치 기록 익명화 → 앱이 로컬 데이터 삭제. 오프라인/미연결 상태에서는 이 기기의 게스트 데이터만 삭제합니다. 구버전 서버(404/405)·만료 토큰(401)은 로컬 정리로 이어집니다.
- 아이콘·적응형·스플래시·파비콘은 4단계에서 제작·연결했습니다(`assets/`, `scripts/generate_brand_assets.py`). 카드 일러스트·사운드·애니메이션(Reanimated)은 여전히 코드 기반 카드(색+기호+라벨)와 기본 전환입니다.
- 항복 투표, 관전/리플레이, 이모트, 채팅, 딥링크 초대(`trickfour://room/CODE`), 오프라인 매치 이어하기(저장)는 미구현입니다.
- 기본 서버 주소는 개발용이며, 운영 URL은 `EXPO_PUBLIC_SERVER_URL`(빌드 환경변수) 또는 설정 화면에서 입력합니다. `eas.json` production 프로필의 `env`에 운영 URL을 넣어 빌드하세요.
- 리더보드는 서버가 닉네임을 알면(`get_leaderboard` RPC / Supabase) 닉네임을, 모르면 `profileId` 축약을 표시합니다.
- 로컬 게스트 토큰의 `userId`(`guest_...`)는 UUID가 아니므로 Supabase DB에는 영구 저장되지 않습니다(메모리 유지). 운영 전적 저장은 Supabase Auth(JWT) 사용자 또는 `ALLOW_GUESTS=false` 정책이 필요합니다(`docs/DEPLOY.md` 3장).

### 8.2 4단계 반영 현황
1. **인증·DB 실연결** — ✅ `SupabaseMatchStore`(REST/RPC `finalize_match`·`get_leaderboard`·`delete_account`), `DELETE /account`, `GET /leaderboard` 닉네임. ⏳ Supabase Auth 앱 로그인 연동은 후속.
2. **서버 배포** — ✅ `Dockerfile`, `.dockerignore`, `render.yaml`, `apps/server/fly.toml`, `docs/DEPLOY.md`. ⏳ 실제 배포는 사용자 작업.
3. **브랜딩 에셋·스토어 준비** — ✅ 아이콘/적응형/스플래시/파비콘, `app.json` 연결·버전 1.0.0, `eas.json`, 앱 내 약관·개인정보·오픈소스 라이선스 시트, `docs/PRIVACY_POLICY.md`·`docs/TERMS_OF_SERVICE.md`·`docs/STORE_LISTING.md`.
4. **빌드·제출** — ⏳ `eas build`/`eas submit`(production 프로필), 스토어 개발자 계정 가입·심사는 사용자 작업 (`docs/STORE_LISTING.md` 7장).
5. **품질 보강(선택)** — 실기기 테스트, Reanimated 카드 애니메이션, 오프라인 매치 저장, 다국어.
