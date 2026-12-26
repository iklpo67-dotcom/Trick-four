# `apps/server` — 실시간 게임 서버 (2단계 스캐폴딩 계획)

> 상태: **계획/스캐폴딩 문서만 존재(2단계에서 구현)**. 1단계에서는 엔진(`packages/game-engine`)만 구현되어 있습니다.

## 책임

- Colyseus(권장) 기반 **테이블 룸**(1매치 = 1룸, 좌석 0..3)
- `@trickfour/game-engine`의 순수 함수를 이용한 **서버 권위 판정**
- 좌석별 `getPlayerView()`만 전송(치트 방지)
- JWT(Supabase Auth) 검증, 좌석 예약/재접속 토큰
- 턴 타이머(서버 시계), 하트비트, 연결 해제 유예, **AI 봇 대리 플레이**
- 오프턴 폭탄 윈도우(예: 2초) 처리
- 매칭 워커: Redis 큐 → 4인 그룹핑 → 팀 밸런싱 → 룸 생성
- 매치 종료 시 `finalize-match`(멱등)로 점수·Elo·전적 저장, 액션 로그/시드 보관

## 예정 구조

```
apps/server/
├── package.json              # name: @trickfour/server, private
├── tsconfig.json
├── src/
│   ├── index.ts              # HTTP(health) + Colyseus WebSocket 서버
│   ├── rooms/TableRoom.ts    # GameState 보관, 액션 라우팅, 뷰 브로드캐스트
│   ├── auth/verifyJwt.ts     # Supabase JWT 검증, roomToken 발급/검증
│   ├── matchmaking/
│   │   ├── queue.ts          # Redis Sorted Set 큐 (enqueue/leave)
│   │   └── worker.ts         # 1초 틱: 허용 폭 확대, 4인 그룹핑, 팀 밸런싱
│   ├── bot/
│   │   ├── heuristicBot.ts   # 탈주 대리 + 캐주얼 봇 (그랜드/스몰 콜 없음)
│   │   └── legalMoves.ts     # 합법 수 열거(엔진에 추가 예정 or 서버 보조)
│   ├── timers/turnTimers.ts  # 턴 제한 시간, 자동 진행, 봇 전환
│   ├── persistence/
│   │   ├── matches.ts        # matches / match_players / rating_history
│   │   └── finalize.ts       # 멱등 Elo 정산 호출
│   └── config.ts             # 환경변수 로딩 (zod 검증)
└── test/                     # 룸 통합 테스트(4인 시나리오, 재접속, 봇 대리)
```

## 예정 환경 변수 (`.env.example`)

```
PORT=2567
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=       # 서버 전용 (절대 클라이언트 노출 금지)
SUPABASE_JWT_SECRET=             # 또는 JWKS URL
REDIS_URL=
MATCH_TICK_MS=1000
BOMB_WINDOW_MS=2000
TURN_TIME_LEAD_MS=25000
TURN_TIME_FOLLOW_MS=20000
DISCONNECT_GRACE_MS=30000
BOT_TAKEOVER_AFTER_TIMEOUTS=2
```

## 예정 메시지 프로토콜

`docs/ARCHITECTURE.md` 10장 참고:
- 클라 → 서버: `decideGrandCall`, `submitExchange`, `decideSmallCall`, `playCards`, `pass`, `chooseDragonGift`, `beginNextRound`, `requestSurrender`, `emote` (각 `actionId` + `expectedStateVersion`)
- 서버 → 클라: `state`(좌석별 `PlayerView`), `actionRejected {code,message}`, `turnTimer`, `bombWindow`, `connection`, `matchFinalized`, `error`

## 2단계 완료 기준

- [ ] 봇 3 + 사람 1 혼합 풀매치가 서버에서 1000점까지 완주
- [ ] 재접속: 끊김 → 30초 유예 → 복귀 시 상태/타이머 복원
- [ ] 탈주: 타임아웃 누적 → 봇 대리 → 종료 시 패널티·팀원 보호·Elo 정산(멱등)
- [ ] 매칭 워커: 동시 다수 큐 엔트리에서 중복 배정 없음, 팀 밸런싱
- [ ] 액션 퍼징(임의 카드/좌석/순서)에서 상태 불변·적절한 오류 코드
- [ ] RLS: 클라이언트가 `ratings`/`matches`를 직접 조작 불가

## 실행 방법 (2단계 이후)

```bash
# 저장소 루트에서
npm install
npm run dev --workspace @trickfour/server
npm run test --workspace @trickfour/server
```
