# 트릭포(TrickFour) 웹 배포 가이드 — 5~10분 만에 공개 URL 만들기

> 대상: **웹 우선 출시(Web-first)** — GitHub 저장소만 클라우드에 연결하면 별도 앱 설치 없이 브라우저에서 바로 플레이할 수 있는 공개 URL이 만들어집니다.
> **서버가 없어도 AI 3명 연습 모드는 즉시 플레이 가능**하고, 온라인 멀티플레이·랭크전은 게임 서버를 붙인 뒤 환경변수 한 줄(`EXPO_PUBLIC_SERVER_URL`)만 추가하면 됩니다.
> 스토어 빌드(EAS)·Supabase·게임 서버 상세 절차는 기존 [`docs/DEPLOY.md`](DEPLOY.md)를 그대로 사용합니다.

```
[브라우저 / 홈 화면 PWA]
        │  HTTPS (정적 파일: apps/mobile/dist)
        ▼
[Vercel · Cloudflare Pages · Netlify]  ← GitHub Trick-four push 시 자동 빌드·배포
        │  (온라인 기능을 켤 때만) HTTPS/WSS
        ▼
[게임 서버 Fly.io / Render] ──▶ [Supabase PostgreSQL]
```

---

## 1. 먼저 알아 두기 — 서버 없이 되는 것 / 서버가 필요한 것

| 기능 | 서버 없이 | 비고 |
|---|---|---|
| **혼자 연습 (AI 3명)** | ✅ 바로 플레이 | 웹 배포만 하면 끝. 게임 로직이 브라우저 안에서 실행됩니다 |
| **클랜·드래프트 체험 모드** (샘플 멤버 8명) | ✅ 바로 체험 | 클랜 탭 → “클랜·드래프트 체험 모드 시작” — 조장 선정 → 스네이크 드래프트 → 대진표·결과 → 순위표. 서버 없이 100% 로컬 동작 |
| MMR·전적 저장 | ✅ 브라우저 `localStorage` | 기기·브라우저별로 저장(서버 동기화 아님) |
| 홈 화면에 추가(PWA) | ✅ 배포만 하면 가능 | iOS Safari / Android Chrome |
| 친선 방(초대 코드)·일반/랭크 랜덤 매칭·리더보드 | ❌ 게임 서버 필요 | 4장 참고 (`docs/DEPLOY.md` 1~5장) |
| 온라인 클랜·내전 리그 (초대 코드·가입 승인·드래프트·순위표·자동 매칭·포스트시즌 엔트리/에결/베네핏) | ❌ 게임 서버 필요 | 4장 + `003`→`004`→`005` SQL 적용 |

저장소에는 웹 배포 설정이 이미 들어 있습니다.

| 파일 | 역할 |
|---|---|
| `vercel.json` | Vercel용: 빌드 명령 `npm run build:web`, 출력 `apps/mobile/dist`, SPA fallback(`/(.*)` → `/index.html`), 보안 헤더 |
| `netlify.toml` | Netlify용: 같은 빌드 명령·출력 디렉터리, `/*` → `/index.html` 200 redirect, 보안 헤더 |
| `apps/mobile/public/_redirects` | Cloudflare Pages용 SPA fallback (`/* /index.html 200`) |
| `apps/mobile/public/manifest.json` | PWA 매니페스트 (이름 `트릭포`, 테마/배경 `#12233D`, `standalone`, 192/512 아이콘) |
| `apps/mobile/public/index.html` | 웹 `index.html` 템플릿 (한국어, viewport-fit, 매니페스트·apple-touch-icon·iOS 홈 화면 메타) |
| `apps/mobile/public/icons/` | PWA 아이콘 192·512·apple-touch-icon(180) |
| `.github/ci/deploy-web.yml` | push 시 타입체크·테스트·빌드·웹 export·산출물 검증(CI) + 아티팩트 업로드. **워크플로 템플릿** — GitHub에서 `.github/workflows/deploy-web.yml` 로 복사(또는 `workflows` 권한이 있는 계정으로 `git mv`)하면 push마다 자동 실행됩니다 |

공통 빌드 값:

- **Build command**: `npm run build:web` (= `@trickfour/game-engine` 빌드 → `@trickfour/mobile` Expo 웹 export `apps/mobile/dist`)
- **Output / Publish directory**: `apps/mobile/dist`
- **Node.js**: 20 이상 (22 권장)

> **CI 워크플로 참고**: Pickle의 GitHub 연결(GitHub App)에는 `workflows` 쓰기 권한이 없어 `.github/workflows/deploy-web.yml` 경로를 직접 push할 수 없었습니다. 같은 내용을 `.github/ci/deploy-web.yml` 에 템플릿으로 커밋해 두었으니, GitHub 웹 → **Add file → Create new file** 로 경로를 `.github/workflows/deploy-web.yml` 로 바꿔 붙여넣고 커밋하거나, 로컬에서 workflows 권한이 있는 계정으로 `git mv .github/ci/deploy-web.yml .github/workflows/deploy-web.yml && git commit && git push` 하면 활성화됩니다. (Vercel·Cloudflare·Netlify 자동 배포에는 이 워크플로가 없어도 무관합니다.)

---

## 2. Option A (추천 · 가장 쉬움): Vercel — 약 5분

1. <https://vercel.com/signup> → **Continue with GitHub** → GitHub 로그인·권한 승인.
2. Dashboard → **Add New… → Project** → **Import Git Repository** 에서 `iklpo67-dotcom/Trick-four` → **Import**.
3. 프로젝트 설정 화면에서 아래처럼 확인합니다. `vercel.json` 이 저장소 루트에 있어 대부분 자동으로 채워집니다.

| 항목 | 입력/확인 값 |
|---|---|
| Framework Preset | **Other** (자동 감지 사용 안 함) |
| Root Directory | `./` (저장소 루트, 기본값) |
| Build Command | `npm run build:web` |
| Output Directory | `apps/mobile/dist` |
| Install Command | `npm ci` |
| Environment Variables | **지금은 비워 둠** (온라인 서버를 붙일 때만 4장에서 추가) |

4. **Deploy** 클릭 → 첫 빌드는 2~5분 정도 걸립니다(Expo 웹 번들). 완료되면 `https://<프로젝트>.vercel.app` 형태의 공개 URL이 나옵니다.
5. 휴대폰·PC 브라우저로 URL을 열고 **혼자 연습 (AI 3명)** 을 누르면 바로 플레이됩니다.
6. 이후 `main` 브랜치에 push할 때마다 자동 재배포됩니다. 커스텀 도메인은 Project → Settings → Domains 에서 연결(선택).

> Vercel Hobby(무료) 플랜은 개인 프로젝트에 쓸 수 있습니다. 빌드 실패 시 Project → Deployments 로그에서 원인을 확인하세요(7장 참고).

---

## 3. Option B: Cloudflare Pages / Netlify

### 3.1 Cloudflare Pages (무료 플랜·트래픽 여유)

1. <https://dash.cloudflare.com> 로그인 → 좌측 **Workers & Pages → Create → Pages → Connect to Git** → GitHub `iklpo67-dotcom/Trick-four` 선택.
2. 프로젝트 이름(예: `trickfour`) → Production branch: `main`.
3. 빌드 설정:
   - Framework preset: **None**
   - Build command: `npm run build:web`
   - Build output directory: `apps/mobile/dist`
   - Environment variables(선택, 권장): `NODE_VERSION` = `22`
4. **Save and Deploy** → `https://<프로젝트>.pages.dev` 공개 URL 생성.
5. `apps/mobile/public/_redirects` 가 빌드 산출물에 복사되어 새로고침·직접 링크도 `index.html` 로 200 응답합니다.

### 3.2 Netlify (대안)

1. <https://app.netlify.com> → **Add new site → Import an existing project** → GitHub `iklpo67-dotcom/Trick-four` 선택.
2. 저장소 루트의 `netlify.toml` 이 자동 적용됩니다.
   - Build command: `npm run build:web`
   - Publish directory: `apps/mobile/dist`
   - Redirect: `/*` → `/index.html` **200**
3. **Deploy** → `https://<사이트>.netlify.app` 생성.
4. 환경변수가 필요하면 Site configuration → Environment variables 에서 추가한 뒤 **Trigger deploy** 로 다시 배포합니다.

---

## 4. 온라인 멀티플레이·랭크전 붙이기 (원할 때)

서버 없이도 연습 모드는 이미 동작합니다. 온라인 기능을 열려면 아래 순서로 진행합니다(세부 명령은 [`docs/DEPLOY.md`](DEPLOY.md) 참고).

1. **Supabase 프로젝트 생성 + SQL 적용**
   - `docs/DEPLOY.md` 1장 → 프로젝트 생성
   - `docs/DEPLOY.md` 2장 → SQL Editor에서 **순서대로** 실행:
     1. [`apps/server/sql/001_init.sql`](../apps/server/sql/001_init.sql)
     2. [`apps/server/sql/002_leaderboard_and_account.sql`](../apps/server/sql/002_leaderboard_and_account.sql)
     3. [`apps/server/sql/003_clans_and_leagues.sql`](../apps/server/sql/003_clans_and_leagues.sql) — 5단계 클랜·내전 리그 9개 테이블(팀당 인원 상한 없음 · 팀 수 2 이상 자유 · `allow_mid_league_join` 기본 false) · RLS · 계정 삭제 처리 안내
     4. [`apps/server/sql/004_league_rules_and_hall_of_fame.sql`](../apps/server/sql/004_league_rules_and_hall_of_fame.sql) — 6단계 리그 규정(`rules_json`), 자동 매칭·판정 컬럼(`is_dex_match`, `status_type`, `started_at`, `source`, `team_a_player_ids`/`team_b_player_ids`, `abandoned_team_id`, `disaster_score_diff`), `partner_pair_logs`(깐부 하루 제한 로그), `clan_hall_of_fame`(명예의 전당) · RLS
     5. [`apps/server/sql/005_postseason.sql`](../apps/server/sql/005_postseason.sql) — 7단계 포스트시즌: `clan_leagues` 포스트시즌 상태·설정·베네핏/패널티 컬럼, `clan_postseason_series`(시리즈), `clan_postseason_sets`(세트 결과·지각·보정), `clan_postseason_lineups`(조장 엔트리) · 체크 제약 · RLS
   - 값 확보: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`(서버 전용, 절대 앱/저장소에 노출 금지), `SUPABASE_JWT_SECRET`
2. **게임 서버 배포 (Fly.io 또는 Render)**
   - `docs/DEPLOY.md` 4장(Fly.io) 또는 5장(Render) 그대로 진행 → 시크릿 등록 → 배포.
   - 확인: `curl -s https://trickfour-server.fly.dev/health` → `200` + `"status":"ok"`.
3. **웹 호스팅에 환경변수 한 줄 추가**
   - 변수 이름(Key): `EXPO_PUBLIC_SERVER_URL`
   - 값(Value): `https://trickfour-server.fly.dev` (본인 서버 주소, `https://` 권장 — 앱이 자동으로 `wss://` 사용)

   | 호스팅 | 추가 위치 | 반영 방법 |
   |---|---|---|
   | **Vercel** | Project → Settings → Environment Variables → Production(필요 시 Preview도) | Deployments → 최신 배포 ⋯ → **Redeploy** |
   | **Cloudflare Pages** | Settings → Environment variables | 배포 목록 → **Retry deployment** |
   | **Netlify** | Site configuration → Environment variables | **Trigger deploy** |

   > Expo는 `EXPO_PUBLIC_` 환경변수를 **빌드 시점**에 번들에 넣습니다. 값을 추가·변경한 뒤에는 반드시 **재배포**해야 반영됩니다.
4. **동작 확인**: 홈의 **일반 랜덤 매칭 / 랭크 랜덤 매칭 / 친선 방**이 연결되고, **랭킹/전적** 탭에서 리더보드가 보입니다.
   - **클랜** 탭(하단 4개 탭 중 🛡️)에서 클랜 생성 → 초대 코드 공유 → 가입 승인 → 내전 리그(기간·팀 수 2 이상 자유·스네이크 드래프트·진행 중 새 클랜원 추가 허용 여부·6단계 규정)를 생성·진행합니다. 서버가 아직 연결되지 않았을 때도 클랜 탭의 **클랜·드래프트 체험 모드**로 전체 흐름을 바로 체험할 수 있습니다.
   - **리그 화면(6단계)**: 진행 중이면 **🤝 자동 2:2 페어 매칭**에서 혼자 대기/2인 페어 대기·도감 경기 태그를 선택하고 선대기 큐 현황·남은 개인 판수·오늘 깐부 잔여 횟수를 확인합니다. **🏅 개인 승점·도감 현황**, **📜 규정 & 포스트시즌** 카드에서 자동 계산된 승점·포스트시즌 포맷·운영진 규정을 보고, 클랜장/부클랜장은 **규정 수정**으로 규칙을 바꿀 수 있습니다.
   - **리그 화면(7단계 포스트시즌)**: 정규 리그가 종료(`COMPLETED`)되면 **🔥 포스트시즌** 카드에서 클랜장/부클랜장이 포스트시즌을 시작합니다(인원별 자동 포맷: 19명+ 9판5선 / 17~18 9판5선+에결 / 15~16 7판4선 / 13~14 7판4선+에결 / 13명 미만 커스텀 5판3선). **조장 엔트리 선별**로 세트별 2인 페어·에결 멤버를 제출하고(자격 ✅/⚠️ 배지, 최소 7판 기준), **시리즈 스코어보드**(예: `1조 3 : 2 2조 (7판 4선 + 에결 O)`)·**화공 필수** 안내를 확인합니다. **세트 결과 입력**에서는 점수 + 지각(없음 / 5분 -100점 / 15분 탈주패) + 베네핏/패널티(±100점)를 적용하고, **🎁 순위별 베네핏/패널티** 카드(1등조 2개 조합 금지 + 랜덤 2게임 +100 / 3등조 랜덤 3게임 -100 / 4개 조 이상 꼴등조 전 경기 -100)를 관리자가 확인·수정해 적용합니다. 체험 모드에서도 포스트시즌 전체 흐름을 시뮬레이션할 수 있습니다.
   - **명예의 전당**: 클랜 화면 아래 **🏆 명예의 전당**에서 회차별 우승 조/조장·MVP·승점왕·조원 명단을 조회하고 관리자가 등록합니다. 체험 모드에는 예시 기록 2건이 들어 있습니다.
   - **SQL 004·005**를 적용하지 않으면 6단계 컬럼·테이블(`rules_json`, `partner_pair_logs`, `clan_hall_of_fame`)과 7단계 테이블(`clan_postseason_series`, `clan_postseason_sets`, `clan_postseason_lineups`)이 DB에 없습니다. 온라인 배포 시 001→002→003→004→005 순서로 반드시 적용하세요.
   - `/health` 응답의 `clanStore`(`kind`, `clans`, `leagues`)로 클랜 저장소 상태를 확인합니다. 서버 환경변수 `CLAN_STORE_PATH` 를 지정하면 클랜·리그가 JSON 파일에 영속화됩니다(로컬 실행용).

**재빌드 없이 서버 주소만 바꾸고 싶을 때**: 배포된 앱 → **설정 → 서버 주소** 에 `https://...` 입력 → **연결 테스트** → **주소 저장**. (브라우저 `localStorage` 에 기기별로 저장됩니다.)

> 참고: 현재 게스트 세션 ID(`guest_...`)는 UUID가 아니어서 Supabase DB에 영구 저장되지 않고 서버 메모리에 유지됩니다. 영구 전적·랭크 저장은 Supabase Auth(JWT) 사용자 연동 후 가능합니다(`docs/DEPLOY.md` 3장 각주).

---

## 5. 스마트폰 홈 화면에 추가 (PWA)

### Android · Chrome
1. Chrome에서 배포 URL을 엽니다.
2. 오른쪽 위 **⋮ → 홈 화면에 추가**(또는 **앱 설치**) → **설치/추가**.
3. 홈 화면에 **트릭포** 아이콘이 생기고, 누르면 브라우저 주소창 없이 전체 화면(standalone)으로 열립니다.

### iPhone · Safari
1. **반드시 Safari** 로 배포 URL을 엽니다(인앱 브라우저·타사 브라우저에서는 메뉴가 없을 수 있음).
2. 하단 **공유(⬆) → 홈 화면에 추가** → 이름이 `트릭포` 인지 확인 → **추가**.
3. 홈 화면의 **트릭포** 아이콘으로 실행하면 전체 화면으로 열립니다.

### PC (Chrome / Edge)
- 주소창 오른쪽의 **설치** 아이콘(⊕ 또는 모니터 모양) → 설치.

> 홈 화면 추가 후 첫 실행에는 인터넷 연결이 필요합니다(서비스 워커 기반 오프라인 캐시는 아직 포함하지 않았습니다). 한 번 로드된 뒤의 **혼자 연습(AI 3명)** 은 서버 없이 동작합니다.

---

## 6. 배포 후 확인 체크리스트

- [ ] `https://<도메인>/` → 탭 제목이 **트릭포**, 한국어 화면, 깨끗한 홈
- [ ] 홈 배너에 **“혼자 연습(AI 3명)으로 바로 플레이 가능 / 온라인 멀티플레이는 서버 주소 연결 후 이용”** 안내가 보이고 `localhost:2567` 연결 오류가 없음
- [ ] **혼자 연습 (AI 3명)** → 그랜드 콜부터 한 라운드 진행
- [ ] 온라인 버튼(일반/랭크 매칭·친선 방)을 눌렀을 때 빨간 연결 오류 대신 안내 토스트가 뜸
- [ ] `https://<도메인>/manifest.json` 200 → `"name": "트릭포"`, `"theme_color": "#12233D"`, `"display": "standalone"`
- [ ] `https://<도메인>/favicon.ico` 200, `https://<도메인>/icons/icon-192.png` 200
- [ ] 아무 하위 경로(예: `/room/ABC123`)로 새로고침해도 404가 아니라 앱이 뜸(SPA fallback)
- [ ] 홈 화면에 추가 후 standalone 창으로 실행됨
- [ ] (온라인 설정 시) 설정 → 서버 주소 → **연결 테스트** 성공, 랭킹 탭 리더보드 로드
- [ ] 클랜 탭 → (서버 미설정 시) “클랜·드래프트 체험 모드 시작” → 조장 3명 지정 → 드래프트 → 결과 입력 → 순위표 확인
- [ ] 리그 진행 중 화면(체험 모드 포함)에서 **🤝 자동 2:2 페어 매칭** → 혼자 대기 시작 → 자동 매칭 경기 생성 → 결과 입력 → **🏅 개인 승점·도감 현황**·**📜 규정 & 포스트시즌** 카드 갱신 확인
- [ ] 클랜 화면 **🏆 명예의 전당**에 체험 예시 2건이 보이고, 관리자 **명예의 전당 등록** 모달로 1건 추가되는지 확인
- [ ] (온라인 설정 시) 클랜 탭에서 클랜 생성/초대 코드 가입/리그 생성이 동작하고, `/health` 의 `clanStore` 가 `json` 또는 `supabase` 로 표시됨
- [ ] (온라인 설정 시) `004_league_rules_and_hall_of_fame.sql` 적용 후 `POST /leagues/:id/queue/join`·`GET /clans/:id/hall-of-fame` 이 정상 동작함
- [ ] 리그 종료 후 **🔥 포스트시즌** 카드에서 포스트시즌 시작 → 조장 엔트리 선별(자격 ✅/⚠️ 배지) → 세트 결과(지각 5분 -100 / 15분 탈주패·±100 보정) → **🎁 순위별 베네핏/패널티** 적용 → 시리즈 우승·포스트시즌 우승 확정까지 체험 모드에서 동작함
- [ ] (온라인 설정 시) `005_postseason.sql` 적용 후 `POST /leagues/:id/postseason/start`·`GET /leagues/:id/postseason` 이 정상 동작함

---

## 7. 문제 해결

| 증상 | 원인 · 해결 |
|---|---|
| 빌드가 `apps/mobile/dist` 를 못 찾음 | Output/Publish Directory 가 `apps/mobile/dist` 인지, Build command 가 `npm run build:web` 인지 확인 |
| 빌드 중 메모리 부족(OOM, exit 137) | 빌드 명령을 `NODE_OPTIONS=--max-old-space-size=1024 npm run build:web` 로 지정(로컬도 동일). 로컬은 `NODE_OPTIONS=--max-old-space-size=1024 npm run build:web` |
| 페이지는 뜨는데 새로고침하면 404 | SPA fallback 미적용 — `vercel.json` 의 rewrites, `netlify.toml` 의 redirect, `_redirects` 가 산출물에 있는지 확인 |
| 배포 사이트에서 `localhost:2567` 연결 오류 | `EXPO_PUBLIC_SERVER_URL` 이 없거나 환경변수 추가 후 재배포하지 않음. 값 확인 후 Redeploy. 또는 설정 → 서버 주소에 직접 입력 |
| 환경변수를 넣었는데 예전 화면이 보임 | Expo는 빌드 시점 인라인 — 최신 배포가 새 빌드인지 확인하고 브라우저 새로고침(캐시 무시) |
| Node 버전 오류 | Vercel: Project → Settings → General → Node.js Version `22.x` / Cloudflare·Netlify: `NODE_VERSION=22` |
| Vercel URL이 비밀번호·로그인을 요구 | Project → Settings → Deployment Protection → Production 에서 Vercel Authentication 비활성화(또는 공개 도메인 사용) |
| iPhone에서 “홈 화면에 추가”가 없음 | Safari로 열었는지 확인(인앱 브라우저·타사 브라우저 불가) |
| 홈 화면 아이콘이 바뀌지 않음 | 기존 아이콘을 삭제하고 다시 추가(브라우저 아이콘 캐시) |
| 로컬에서 웹 빌드 확인 | `NODE_OPTIONS=--max-old-space-size=1024 npm run build:web` → `apps/mobile/dist/index.html` 등을 확인. `npx serve apps/mobile/dist` 등으로 정적 서버 실행 |

---

## 8. 비용 메모

- **Vercel Hobby / Cloudflare Pages / Netlify 무료 플랜**으로 개인 공개·테스트는 충분합니다(정책·한도는 각 서비스 변동 가능).
- 커스텀 도메인은 선택(연 수만 원 수준).
- Supabase·게임 서버 비용은 [`docs/DEPLOY.md`](DEPLOY.md) 0장 참고.
