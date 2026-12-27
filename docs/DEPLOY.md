# 트릭포(TrickFour) 배포 가이드 (4단계)

> 대상: Supabase 프로젝트 생성 → SQL 적용 → 게임 서버를 Fly.io 또는 Render에 배포 → 앱의 운영 URL 전환까지.
> 아래 명령의 `<...>` 자리만 본인 값으로 바꿔 실행하세요. **계정 생성·결제·시크릿 입력은 사용자가 직접 합니다.**

```
[Expo 앱] ── HTTPS/WSS ──▶ [게임 서버 @trickfour/server: Fly.io / Render]
                                   │ REST + RPC (service_role key)
                                   ▼
                         [Supabase PostgreSQL + Auth]
```

- 게임 서버는 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 가 **둘 다** 있으면 자동으로 `SupabaseMatchStore`(실 DB)를,
  없으면 `MATCH_STORE_PATH`(JSON 파일) → 인메모리 저장소 순으로 선택합니다 (`apps/server/src/server.ts`).
- 서버는 HTTP `GET /health`, `POST /auth/guest`, `GET /leaderboard`, `DELETE /account` 와 WebSocket `/ws?token=` 을 제공합니다.
- 앱은 설정 화면의 **서버 주소** 또는 빌드 환경변수 **`EXPO_PUBLIC_SERVER_URL`** 로 서버 주소를 정합니다.

---

## 0. 준비물과 비용 개요

| 항목 | 용도 | 비용(2026년 기준, 변동 가능) |
|---|---|---|
| Supabase 프로젝트 | PostgreSQL DB·Auth | 무료 플랜 존재 (일정 기간 미사용 시 일시정지) |
| Fly.io (권장) | 게임 서버 Docker 호스팅 | 종량제, 소형 머신 1대 월 수 달러 수준 (무료 크레딧 정책 변동 있음) |
| Render (대안) | 게임 서버 Docker 호스팅 | 무료 플랜 존재 (15분 미사용 시 잠듦) |
| 도메인 (선택) | `api.trickfour.app` 같은 주소 | 연 수만 원 |

필요 도구: [Fly CLI(`flyctl`)](https://fly.io/docs/flyctl/) 또는 Render 계정, `psql`(선택 — Supabase SQL Editor로 대체 가능).

---

## 1. Supabase 프로젝트 생성

1. <https://supabase.com> 로그인 → **New project**
   - 이름 예: `trickfour-prod`, 리전: **Northeast Asia (Tokyo)** 또는 **Southeast Asia (Singapore)**
   - 데이터베이스 비밀번호는 안전하게 보관
2. 프로젝트 생성 후 **Project Settings → API** 에서 값 확인:

| 값 | 사용처 | 비고 |
|---|---|---|
| **Project URL** (`https://xxxx.supabase.co`) | `SUPABASE_URL` | 서버 환경변수 |
| **service_role secret key** | `SUPABASE_SERVICE_ROLE_KEY` | **서버 전용**. 절대 앱·공개 저장소·클라이언트에 넣지 않습니다 |
| **JWT Secret** (Legacy API keys → JWT Settings) | `SUPABASE_JWT_SECRET` | Supabase Auth JWT(HS256) 검증용 |
| **anon public key** | (향후 앱 Supabase Auth 연동 시) | 4단계 서버에는 불필요 |

> Supabase가 새 **Publishable / Secret key** 체계를 쓰는 경우에도, 게임 서버의 REST/RPC 쓰기에는 **service_role 권한의 secret key**가 필요합니다.

---

## 2. SQL 스키마 적용 (001 → 002 순서)

**Supabase Dashboard → SQL Editor** 에서 아래 파일을 **순서대로** 붙여넣고 실행합니다.

1. [`apps/server/sql/001_init.sql`](../apps/server/sql/001_init.sql) — 테이블(`profiles`, `matches`, `match_players`, `ratings`, `rating_events`), RLS, `finalize_match`, `delete_account`, 신규 사용자 트리거
2. [`apps/server/sql/002_leaderboard_and_account.sql`](../apps/server/sql/002_leaderboard_and_account.sql) — `get_leaderboard` RPC(닉네임 포함), 보조 인덱스, RLS 검증 쿼리 주석

또는 `psql`:

```bash
psql "$SUPABASE_DB_URL" -f apps/server/sql/001_init.sql
psql "$SUPABASE_DB_URL" -f apps/server/sql/002_leaderboard_and_account.sql
```

적용 후 **002 파일 3장의 RLS 검증 쿼리**로 확인하세요(5개 테이블 `rowsecurity = true`, anon/authenticated 쓰기 권한 0행).

---

## 3. 로컬에서 실 DB로 검증

`apps/server/.env`(gitignore 대상)에 값을 넣거나 쉘 환경변수로 지정합니다.

```bash
export PATH=/workspace/.tools/node/bin:$PATH   # 이 개발 환경 기준 (일반 PC는 생략)
cd <저장소 루트>
npm run build

SUPABASE_URL="https://xxxx.supabase.co" \
SUPABASE_SERVICE_ROLE_KEY="<service_role>" \
SUPABASE_JWT_SECRET="<jwt secret>" \
SESSION_SECRET="$(openssl rand -hex 32)" \
ALLOW_GUESTS=true \
npm run start:server
```

기동 로그에 `store: supabase` 가 보이면 실 DB 저장소가 선택된 것입니다.

```bash
curl -s http://localhost:2567/health
# → "store":{"kind":"supabase","matches":0} ... "auth":{"guests":true,"supabaseJwt":true}

# 게스트 세션 발급
curl -s -X POST http://localhost:2567/auth/guest -H 'content-type: application/json' -d '{"nickname":"길현"}'
# → {"token":"tf1....","user":{"userId":"guest_...","nickname":"길현","isGuest":true}}

# 리더보드 (닉네임 포함, get_leaderboard RPC)
curl -s http://localhost:2567/leaderboard?limit=5

# 본인 계정 삭제 (Bearer 토큰)
curl -s -X DELETE http://localhost:2567/account -H "authorization: Bearer <토큰>"
# → {"deleted":true,"profileId":"...","deletedAt":"...","anonymizedMatches":0}
```

> **중요 — 게스트 ID와 UUID**: 로컬 게스트 토큰(`POST /auth/guest`)의 `userId`는 `guest_xxxx` 형태라 Postgres `uuid` 컬럼에 들어가지 않습니다.
> `SupabaseMatchStore`는 이런 비UUID 게스트의 레이팅·매치를 **프로세스 메모리에만** 유지하고 DB에는 쓰지 않습니다(매치 참가 기록은 `profile_id = null`로 저장).
> 운영에서 전적이 DB에 영구 저장되려면 **Supabase Auth 사용자(JWT `sub` = UUID)** 로 접속해야 합니다.
> - 앱/서버를 Supabase Auth와 연결하기 전까지는 `ALLOW_GUESTS=true` 로 두어도 되며, 이 기간 랭크는 서버 인스턴스 재시작 시 초기화됩니다.
> - Supabase Auth 연동 후에는 앱이 Supabase JWT를 받아 WebSocket `?token=`으로 보내면 `SupabaseJwtVerifier`가 검증하고, `DELETE /account`도 같은 JWT로 동작합니다.

---

## 4. Fly.io 배포

설정 파일: [`apps/server/fly.toml`](../apps/server/fly.toml) · 이미지: [`apps/server/Dockerfile`](../apps/server/Dockerfile)

```bash
# 1) CLI 설치·로그인 (최초 1회)
curl -L https://fly.io/install.sh | sh
fly auth signup        # 또는 fly auth login

# 2) 앱 생성 (저장소 루트에서, 배포는 아직 안 함)
fly launch --config apps/server/fly.toml --no-deploy --copy-config --name trickfour-server

# 3) 시크릿(환경변수) 등록 — 값은 화면에 남지 않게 한 줄씩
fly secrets set SESSION_SECRET="$(openssl rand -hex 32)"
fly secrets set SUPABASE_URL="https://xxxx.supabase.co"
fly secrets set SUPABASE_SERVICE_ROLE_KEY="<service_role>"
fly secrets set SUPABASE_JWT_SECRET="<jwt secret>"

# 4) 배포 (빌드 컨텍스트 = 저장소 루트)
fly deploy . --config apps/server/fly.toml

# 5) 확인
fly status
curl -s https://trickfour-server.fly.dev/health
```

- 접속 주소: `https://trickfour-server.fly.dev` (WebSocket은 자동으로 `wss://trickfour-server.fly.dev/ws?token=...`).
- 커스텀 도메인: `fly certs add api.<내도메인>` → 안내되는 DNS 레코드 추가.
- `fly.toml`의 `min_machines_running = 1` 은 WebSocket 콜드 스타트를 줄이기 위한 값입니다(비용을 줄이려면 0으로).
- 리전을 싱가포르로 바꾸려면 `primary_region = "sin"`.

---

## 5. Render 배포 (대안)

설정 파일: [`render.yaml`](../render.yaml) (Blueprint)

1. Render Dashboard → **New → Blueprint** → GitHub 저장소 `iklpo67-dotcom/Trick-four` 연결 → `render.yaml` 자동 인식 → Apply.
2. 생성된 `trickfour-server` 서비스 → **Environment** 에서 시크릿 입력:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`
   - `SESSION_SECRET` 은 Blueprint에서 자동 생성(`generateValue: true`)됩니다.
3. 배포 완료 후 확인: `curl -s https://<서비스>.onrender.com/health` → `"status":"ok"`, `"store":{"kind":"supabase",...}`

> 무료 플랜은 15분간 요청이 없으면 잠들고, 첫 연결에 수십 초 걸립니다. 앱은 자동 재접속(1s→2s→4s→8s→10s)으로 복구되며,
> 상시 운영에는 Starter 플랜 이상을 권장합니다. (수동 배포를 골랐다면 Dockerfile Path `./apps/server/Dockerfile`, Docker Context `.`, Health Check Path `/health`)

---

## 6. 환경변수 정리

| 변수 | 필수 | 설명 |
|---|---|---|
| `PORT` | ☐ | 서버 포트 (기본 2567, Fly는 `PORT=2567`, Render는 자동 주입) |
| `HOST` | ☐ | 바인딩 주소 (기본 `0.0.0.0`) |
| `SESSION_SECRET` | ✅ 운영 | 로컬 세션 토큰(`tf1.*`) HMAC 비밀값. **운영에서는 반드시 랜덤 값** |
| `ALLOW_GUESTS` | ☐ | 게스트 로그인 허용 (기본 `true`) |
| `SUPABASE_URL` | 실DB | 예: `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | 실DB | service_role secret (서버 전용) |
| `SUPABASE_JWT_SECRET` | Supabase Auth | Supabase JWT(HS256) 검증 시크릿 |
| `SUPABASE_JWT_AUDIENCE` | ☐ | 기본 `authenticated` |
| `MATCH_STORE_PATH` | ☐ | Supabase 미설정 시 JSON 파일 저장 경로 |
| `PUBLIC_URL` | ☐ | 공개 주소 표기용 |
| 그 외 타이머·매칭 설정 | ☐ | `apps/server/.env.example` 참고 |

전체 예시: [`apps/server/.env.example`](../apps/server/.env.example)

---

## 7. 앱의 운영 URL 전환

앱은 다음 우선순위로 서버 주소를 정합니다.

1. 빌드 시 주입된 **`EXPO_PUBLIC_SERVER_URL`** (없으면 2번)
2. 플랫폼 기본값 — Android 에뮬레이터 `http://10.0.2.2:2567`, iOS/웹 `http://localhost:2567`
3. 사용자가 **설정 → 서버 주소** 에 직접 저장한 값이 있으면 그 값

### EAS 빌드에 운영 URL 넣기

`apps/mobile/eas.json`의 프로필 `env`에 추가하고 빌드합니다(또는 `eas secret:create`):

```jsonc
"production": {
  "channel": "production",
  "env": { "EXPO_PUBLIC_SERVER_URL": "https://trickfour-server.fly.dev" }
}
```

```bash
cd apps/mobile
npx eas-cli login            # Expo 계정 (최초 1회)
npx eas-cli build --platform android --profile preview     # 내부 테스트 APK
npx eas-cli build --platform android --profile production  # 스토어 제출용 AAB
npx eas-cli build --platform ios --profile production      # TestFlight/심사용 (Apple 계정 필요)
npx eas-cli submit --platform android --profile production
```

- `https://` 주소면 앱이 자동으로 `wss://` WebSocket·HTTPS API를 사용합니다.
- 개발 중에는 설정 화면에서 서버 주소를 직접 바꿔 운영 서버를 붙여볼 수 있습니다(주소를 바꾸면 기존 세션은 초기화됩니다).
- 앱 아이콘/스플래시/파비콘은 `apps/mobile/assets/` 에 있으며, `python3 apps/mobile/scripts/generate_brand_assets.py` 로 다시 만들 수 있습니다.

---

## 8. 운영 체크리스트

- [ ] Supabase SQL 001 → 002 적용 및 RLS 검증 쿼리 통과
- [ ] `SUPABASE_SERVICE_ROLE_KEY` 가 저장소·앱 번들·공개 채널에 노출되지 않음
- [ ] `SESSION_SECRET` 랜덤 값으로 교체 (`trickfour-dev-session-secret-change-me` 금지)
- [ ] `/health` 가 외부 URL에서 200 + `store.kind = "supabase"` 반환
- [ ] 두 기기(또는 에뮬레이터 2대)에서 랭크전 1판 완료 → Supabase `matches` / `match_players` / `ratings` / `rating_events` 행 확인
- [ ] `GET /leaderboard` 에 `nickname` 이 표시됨
- [ ] 설정 → 계정 삭제 → `DELETE /account` 200 → `ratings` / `profiles` 삭제, `match_players` 익명화 확인
- [ ] 앱 빌드에 `EXPO_PUBLIC_SERVER_URL` 적용, 스토어 빌드는 운영 서버만 가리킴
- [ ] 스토어 메타데이터에 개인정보처리방침·계정 삭제 웹 요청 URL 등록 (아래 9장)

---

## 9. 스토어가 요구하는 공개 URL

- **개인정보처리방침 URL**: `docs/PRIVACY_POLICY.md` 내용을 공개 웹 페이지(예: GitHub Pages / Notion 공개 페이지 / 티스토리)에 올리고 그 URL을 등록합니다.
- **계정 삭제 요청 URL**: Google Play와 Apple 모두 앱 밖에서도 계정 삭제를 요청할 수 있는 URL을 요구합니다.
  - 앱 내 삭제: 설정 → 계정 삭제 (구현됨)
  - 웹 요청: 공개 페이지에 `[연락처 이메일]` 로 계정 삭제 요청 안내를 올리거나, 간단한 요청 폼/이메일 링크를 올려 그 URL을 등록합니다.
- **이용약관 URL**: `docs/TERMS_OF_SERVICE.md` 공개 페이지 URL.

---

## 10. 트러블슈팅

| 증상 | 원인·해결 |
|---|---|
| `/health` 의 `store.kind` 가 `memory`/`json` | `SUPABASE_URL` 과 `SUPABASE_SERVICE_ROLE_KEY` 둘 다 설정됐는지 확인 (하나만 있으면 미사용) |
| `GET /leaderboard` 가 빈 배열 | DB에 `ratings` 행이 아직 없음. 또는 `get_leaderboard` RPC 미적용(002 SQL 실행) — 서버 로그 `leaderboard fetch failed` 확인 |
| Supabase 로그 `permission denied` / `relation does not exist` | 001·002 SQL 적용 순서 확인, service_role 키로 Authorization 헤더가 붙는지 확인 |
| 게스트 랭크가 서버 재시작 뒤 사라짐 | 위 3장 각주 — 게스트 ID는 UUID가 아니라 DB에 저장되지 않음. Supabase Auth(JWT) 사용자로 이용하거나 `ALLOW_GUESTS=false` |
| 앱에서 연결 실패 | 서버 주소가 `https://...` 인지 확인(앱이 `wss://`로 변환), 서버 `/health` 200 확인, 무료 호스팅이 잠들어 있으면 첫 요청에 수십 초 대기 |
| Docker 빌드 실패 (`npm ci`) | 빌드 컨텍스트가 저장소 루트인지 확인: `docker build -f apps/server/Dockerfile .` |
| 계정 삭제 401 | 토큰 만료/다른 서버의 토큰. 설정에서 세션 재발급 후 다시 시도 |
