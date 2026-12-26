# `apps/mobile` — Expo 모바일 앱 (3단계 스캐폴딩 계획)

> 상태: **계획/스캐폴딩 문서만 존재(3단계에서 구현)**. 1단계에서는 엔진(`packages/game-engine`)만 구현되어 있습니다.

## 기술 스택

- **Expo**(React Native, TypeScript), iOS/Android 동시 빌드, EAS Build/Submit
- React Navigation, Zustand(세션·룸 상태), TanStack Query(Supabase 조회)
- `colyseus.js`(WebSocket), `@trickfour/game-engine`(로컬 미리보기·합법 수 힌트)
- `expo-secure-store`(토큰), `expo-haptics`, Reanimated(카드 애니메이션)
- `@supabase/supabase-js`(Auth: 게스트/Apple/Google)

## 예정 구조

```
apps/mobile/
├── package.json              # name: @trickfour/mobile, private
├── app.config.ts             # Expo 설정 (bundleIdentifier: app.trickfour 등)
├── eas.json                  # EAS Build/Submit 프로필
├── assets/                   # 자체 제작 아이콘·스플래시·카드 아트·사운드
└── src/
    ├── branding.ts           # 표시명 "트릭포 / TrickFour", 색상, 문양 매핑
    ├── navigation/           # Stack/Tab 네비게이터
    ├── screens/
    │   ├── OnboardingScreen.tsx     # 게스트 시작 / 소셜 로그인 / 닉네임
    │   ├── HomeScreen.tsx           # 랜덤 매칭, 랭크전, 커스텀 룸, 전적 요약
    │   ├── MatchmakingScreen.tsx    # 대기 시간, 허용 폭, "봇과 시작" 옵션
    │   ├── TableScreen.tsx          # 게임 테이블 (핵심)
    │   ├── RoundResultScreen.tsx    # 라운드 점수 내역(콜 이벤트 포함)
    │   ├── MatchResultScreen.tsx    # 매치 결과, Elo 변동
    │   ├── ProfileScreen.tsx        # 전적·랭크·시즌·아바타
    │   ├── SettingsScreen.tsx       # 사운드/진동/언어/계정 삭제/약관
    │   └── LegalScreen.tsx          # 이용약관, 개인정보처리방침, 오픈소스 라이선스
    ├── components/
    │   ├── CardView.tsx             # 자체 문양(해·달·별·구름) + 특수 카드 아트
    │   ├── HandFan.tsx              # 손패 부채꼴, 선택, 합법 수 하이라이트
    │   ├── TrickArea.tsx            # 트릭 출연, 현재 top, 패스 표시
    │   ├── PlayerBadge.tsx          # 좌석·팀·카드 수·연결/봇 대리 배지·콜 표시
    │   ├── ExchangePicker.tsx       # toNext/toPartner/toPrevious 3장 선택
    │   ├── CallButtons.tsx          # 그랜드/스몰 콜
    │   ├── WishPicker.tsx           # 마작 소원 랭크 2~A
    │   └── DragonGiftPicker.tsx     # 상대 선택 양도
    ├── state/                # zustand: sessionStore, roomStore
    ├── services/             # supabase.ts, gameSocket.ts, analytics.ts
    └── theme/                # 색상·타이포·스페이싱
```

## TableScreen 상태 매핑 (`PlayerView.status`)

| status | UI |
|---|---|
| `GRAND_DECISION` / `GRAND_WAITING` | 그랜드 콜 버튼 + 다른 좌석 결정 표시 |
| `EXCHANGE_PICK` / `EXCHANGE_WAITING` | 3장 교환 선택(다음/파트너/이전) + 제출 여부 |
| `SMALL_DECISION` / `SMALL_WAITING` | 스몰 콜 버튼 |
| `YOUR_LEAD` / `YOUR_TURN` | 손패 활성화, 합법 카드 하이라이트, 패스 버튼(`legal.canPass`) |
| `WAITING` | 상대 차례 표시, 폭탄 인터럽트 버튼(`legal.canPlayOutOfTurnBomb`) |
| `OUT` | 관전 모드(내 손패 없음) |
| `DRAGON_GIFT_DECISION` / `DRAGON_GIFT_WAITING` | 상대 좌석 선택 모달 |
| `ROUND_END` / `MATCH_END` | 결과 화면 전환 |

## 접근성/디자인 원칙

- 카드 문양은 색만으로 구분하지 않고 문양 아이콘 형태로 이중 구분
- 터치 타깃 44pt 이상, 카드 확대 미리보기, 8개 이상 카드는 정렬 토글
- 60fps 목표(카드 애니메이션은 Reanimated, 큰 이미지 최소화)

## 예정 환경 변수 (`.env` / EAS secrets)

```
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
EXPO_PUBLIC_GAME_SERVER_URL=wss://...
EXPO_PUBLIC_APP_ENV=staging|production
```

> `SUPABASE_SERVICE_ROLE_KEY` 등 비밀 키는 앱에 절대 포함하지 않습니다.

## 3단계 완료 기준

- [ ] 게스트 로그인 → 랜덤 매칭(봇 충원) → 풀매치 → 결과 → 전적 표시
- [ ] 소셜 로그인(Apple/Google) + 계정 연동 + **앱 내 계정 삭제**
- [ ] 개인정보처리방침·이용약관·오픈소스 라이선스 화면
- [ ] Android/iOS 내부 테스트 빌드(EAS) 및 스토어 심사 체크리스트(`docs/ARCHITECTURE.md` 9장) 반영
