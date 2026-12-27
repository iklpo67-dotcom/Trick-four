-- =============================================================================
-- 트릭포 (TrickFour) — Supabase PostgreSQL 7단계 포스트시즌
--   조장 엔트리(라인업) 선별 · 세트/에결 시리즈 · 최소 판수 자격 · 지각/베네핏/패널티
-- apps/server/sql/005_postseason.sql
--
-- 적용 순서: 001_init.sql → 002_leaderboard_and_account.sql →
--            003_clans_and_leagues.sql → 004_league_rules_and_hall_of_fame.sql → 005_postseason.sql
-- 재실행 안전(add column if not exists / create table if not exists / drop policy if exists).
--
-- 포함 내용
--   1. clan_leagues 확장: 포스트시즌 상태·설정·베네핏/패널티 초안·포스트시즌 우승 조
--      (postseason_status, postseason_settings_json, postseason_modifiers_json, ...)
--   2. clan_postseason_series  — 시리즈 (준결승/결승, 포맷, 세트 승수, 에결 여부, 화공 필수)
--   3. clan_postseason_sets    — 세트 결과 (점수 · ±100 보정 · 지각 5분/15분 · 에결 세트)
--   4. clan_postseason_lineups — 조장이 제출한 세트별 2인 페어 + 에결 멤버 엔트리
--   5. 인덱스 · 체크 제약 · RLS(authenticated 읽기 전용, 쓰기는 게임 서버 service role)
--   6. 검증 쿼리 주석
--   7. 일정·체크인·자동 지각 · 블라인드 엔트리 동시 공개 · 사다리/핀볼 추첨 확장 컬럼
--      - clan_postseason_series.scheduled_at / revealed_at / draw_method / draw_seed / draw_result_json
--      - clan_postseason_sets.scheduled_at / team_a_checkin_at / team_b_checkin_at /
--        actual_started_at / auto_late_source
--
-- 적용 방법
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/005_postseason.sql
--   (또는 Supabase Dashboard → SQL Editor 에 001 → 002 → 003 → 004 → 005 순서로 붙여넣고 실행)
--
-- postseason_settings_json 예시 (서버가 기본값을 병합해 해석한다)
--   {
--     "formatKey": "seven-four-ace", "formatLabel": "7판 4선 + 에결 O",
--     "maxSets": 7, "winsRequired": 4, "hasAceMatch": true, "regularSets": 6,
--     "minGamesForPostseason": 7,
--     "allowIneligiblePlayers": false, "allowDuplicateSetPlayers": false,
--     "voiceChatRequired": true
--   }
--
-- postseason_modifiers_json 예시 (순위별 베네핏/패널티 자동 초안 + 관리자 수정)
--   {
--     "applied": true, "appliedAt": "...", "appliedBy": "<profile uuid>",
--     "teams": [
--       { "teamId": "...", "teamName": "1조", "rank": 1,
--         "benefitSetNumbers": [2, 5], "benefitPoints": 100,
--         "penaltySetNumbers": [], "penaltyPoints": 0,
--         "allGamesPenalty": 0, "bannedCombosMemo": "2개 조합 금지", "note": "..." },
--       { "teamId": "...", "teamName": "3조", "rank": 3,
--         "benefitSetNumbers": [], "benefitPoints": 0,
--         "penaltySetNumbers": [1, 3, 6], "penaltyPoints": -100,
--         "allGamesPenalty": 0, "bannedCombosMemo": "", "note": "..." },
--       { "teamId": "...", "teamName": "4조", "rank": 4,
--         "benefitSetNumbers": [], "benefitPoints": 0,
--         "penaltySetNumbers": [], "penaltyPoints": 0,
--         "allGamesPenalty": -100, "bannedCombosMemo": "", "note": "..." }
--     ],
--     "notes": ["..."]
--   }
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. clan_leagues 확장 — 리그별 포스트시즌 상태 (ClanStore 스냅샷 postseason[leagueId])
-- -----------------------------------------------------------------------------

alter table public.clan_leagues
  add column if not exists postseason_status text;

alter table public.clan_leagues
  add column if not exists postseason_started_by uuid references public.profiles(id) on delete set null;

alter table public.clan_leagues
  add column if not exists postseason_started_at timestamptz;

alter table public.clan_leagues
  add column if not exists postseason_settings_json jsonb not null default '{}'::jsonb;

alter table public.clan_leagues
  add column if not exists postseason_modifiers_json jsonb;

alter table public.clan_leagues
  add column if not exists postseason_champion_team_id uuid references public.clan_league_teams(id) on delete set null;

alter table public.clan_leagues
  add column if not exists postseason_champion_team_name text;

alter table public.clan_leagues
  drop constraint if exists clan_leagues_postseason_status_check;
alter table public.clan_leagues
  add constraint clan_leagues_postseason_status_check
  check (postseason_status is null or postseason_status in ('ACTIVE', 'COMPLETED'));

comment on column public.clan_leagues.postseason_status is
  '7단계 포스트시즌 상태: null(미시작) | ACTIVE(진행 중) | COMPLETED(종료). 정규 리그가 COMPLETED 된 뒤 클랜 관리자가 POST /leagues/:leagueId/postseason/start 로 시작한다.';
comment on column public.clan_leagues.postseason_settings_json is
  '포스트시즌 포맷·자격 설정(PostseasonState 중 설정부). 참가 인원 기준 자동 포맷(19+ 9판5선 / 17~18 9판5선+에결 / 15~16 7판4선 / 13~14 7판4선+에결 / 13명 미만 커스텀 5판3선)과 minGamesForPostseason(기본 7), allowIneligiblePlayers, allowDuplicateSetPlayers, voiceChatRequired(기본 true) 를 보관한다.';
comment on column public.clan_leagues.postseason_modifiers_json is
  '순위별 베네핏/패널티 초안·적용본(PostseasonModifiers): 1등조 2개 조합 금지 + 랜덤 2게임 +100점, 3등조 랜덤 3게임 -100점(2등조와 100점 차이당 +1게임), 4개 조 이상 꼴등조 전 경기 -100점.';
comment on column public.clan_leagues.postseason_champion_team_id is
  '포스트시즌 우승 조 id (결승 시리즈 완료 시 확정).';

-- -----------------------------------------------------------------------------
-- 2. 포스트시즌 시리즈 — 정규 순위 기반 대진 · 자동 포맷 · 세트 승수 · 에결 여부
-- -----------------------------------------------------------------------------

create table if not exists public.clan_postseason_series (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  round int not null default 1 check (round >= 1),
  total_rounds int not null default 1 check (total_rounds >= 1),
  stage text not null default 'final' check (stage in ('semifinal', 'final')),
  title text not null default '' check (char_length(title) <= 60),
  team_a_id uuid not null references public.clan_league_teams(id) on delete cascade,
  team_b_id uuid not null references public.clan_league_teams(id) on delete cascade,
  team_a_rank int not null check (team_a_rank >= 1),
  team_b_rank int not null check (team_b_rank >= 1),
  team_a_name text not null default '',
  team_b_name text not null default '',
  format_key text not null default 'custom'
    check (format_key in ('grand-final', 'grand-final-ace', 'seven-four', 'seven-four-ace', 'custom')),
  format_label text not null default '',
  max_sets int not null check (max_sets between 1 and 15),
  wins_required int not null check (wins_required >= 1),
  has_ace_match boolean not null default false,
  regular_sets int not null check (regular_sets >= 1),
  voice_chat_required boolean not null default true,   -- 포스트시즌 화공 필수 안내
  status text not null default 'SCHEDULED'
    check (status in ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED')),
  wins_a int not null default 0 check (wins_a >= 0),
  wins_b int not null default 0 check (wins_b >= 0),
  winner_team_id uuid references public.clan_league_teams(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  scheduled_at timestamptz,                                 -- 시리즈 기본 예정 시각 (KST 입력 → UTC 저장)
  revealed_at timestamptz,                                  -- 양 팀 엔트리 동시 공개 시각 (양 팀 제출 순간 자동 기록)
  draw_method text check (draw_method is null or draw_method in ('ladder', 'pinball')),
  draw_seed text check (draw_seed is null or char_length(draw_seed) <= 64),
  draw_result_json jsonb,                                   -- 사다리/핀볼 시드 기반 추첨 결과 (재생 검증용)
  check (team_a_id <> team_b_id),
  check (wins_required <= regular_sets),
  check (regular_sets = case when has_ace_match then max_sets - 1 else max_sets end),
  check (winner_team_id is null or winner_team_id = team_a_id or winner_team_id = team_b_id)
);

comment on table public.clan_postseason_series is
  '7단계 포스트시즌 시리즈. 정규 리그 COMPLETED 후 순위로 대진을 만든다(2조: 결승 1시리즈 / 3조: 준결승 2위vs3위→결승 1위vs승자 / 4조 이상: 준결승 1위vs4위·2위vs3위→결승). wins_required 선승 시 자동 COMPLETED.';
comment on column public.clan_postseason_series.format_label is
  '자동 포맷 라벨 예: 9판 5선 / 9판 5선 + 에결 O / 7판 4선 / 7판 4선 + 에결 O / 커스텀 5판 3선.';
comment on column public.clan_postseason_series.has_ace_match is
  '에결(에이스 결정전) 여부. true 면 마지막 세트(max_sets)가 에결 세트이며, 정규 세트(regular_sets = max_sets - 1)가 동점으로 끝났을 때만 진행한다.';
comment on column public.clan_postseason_series.voice_chat_required is
  '포스트시즌 화공(화상·음성 공유) 필수 안내 플래그. 기본 true.';
comment on column public.clan_postseason_series.wins_a is
  '정규 세트 승수 (에결 세트 승리는 포함하지 않는다).';
comment on column public.clan_postseason_series.winner_team_id is
  '시리즈 우승 조. 준결승이 모두 끝나면 다음 라운드(결승) 시리즈가 자동 생성된다.';

create index if not exists clan_postseason_series_league_round_idx
  on public.clan_postseason_series (league_id, round, created_at);

-- -----------------------------------------------------------------------------
-- 3. 포스트시즌 세트 결과 — 점수 + 베네핏/패널티 보정(±100) + 지각 판정
--    · 지각 5분 이상: 해당 조 -100점
--    · 지각 15분 이상: 해당 조 탈주패(late_forfeit = true)
--    · 세트 승자 = effective_score_a / effective_score_b 비교 (탈주패면 반대 조 승)
-- -----------------------------------------------------------------------------

create table if not exists public.clan_postseason_sets (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.clan_postseason_series(id) on delete cascade,
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  set_number int not null check (set_number >= 1),
  is_ace_match boolean not null default false,
  status text not null default 'scheduled' check (status in ('scheduled', 'completed')),
  score_a int check (score_a is null or (score_a >= 0 and score_a <= 100000)),
  score_b int check (score_b is null or (score_b >= 0 and score_b <= 100000)),
  adjustment_a int not null default 0,                  -- 관리자 수동 보정 (예: +100 / -100)
  adjustment_b int not null default 0,
  modifier_adjustment_a int not null default 0,         -- 적용된 순위별 베네핏/패널티 자동 보정
  modifier_adjustment_b int not null default 0,
  late_minutes int check (late_minutes is null or (late_minutes >= 0 and late_minutes <= 300)),
  late_team_id uuid references public.clan_league_teams(id) on delete set null,
  late_adjustment int not null default 0,               -- 5분 이상 15분 미만: -100
  late_forfeit boolean not null default false,          -- 15분 이상 지각: 탈주패
  effective_score_a int,
  effective_score_b int,
  winner_team_id uuid references public.clan_league_teams(id) on delete set null,
  recorded_by uuid references public.profiles(id) on delete set null,
  recorded_at timestamptz,
  note text not null default '' check (char_length(note) <= 120),
  scheduled_at timestamptz,                                 -- 세트 예정 시각 (없으면 시리즈 scheduled_at)
  team_a_checkin_at timestamptz,                            -- 팀 A 체크인 시각
  team_b_checkin_at timestamptz,                            -- 팀 B 체크인 시각
  actual_started_at timestamptz,                            -- 실제 세트 시작 시각 (양 팀 체크인 중 더 늦은 시각)
  auto_late_source text check (auto_late_source is null or auto_late_source in ('checkin', 'manual')),
  unique (series_id, set_number),
  check (status <> 'completed' or (score_a is not null and score_b is not null)),
  check (not late_forfeit or (late_team_id is not null and late_minutes is not null and late_minutes >= 15)),
  check (late_adjustment = 0 or (late_minutes is not null and late_minutes >= 5 and late_minutes < 15))
);

comment on table public.clan_postseason_sets is
  '7단계 포스트시즌 세트 결과. 원점수 + 수동 보정(adjustment_*) + 자동 베네핏/패널티 보정(modifier_adjustment_*) + 지각 보정(late_adjustment)을 합산한 effective_score_* 로 세트 승자를 정한다.';
comment on column public.clan_postseason_sets.is_ace_match is
  '에결 세트 여부. max_sets 번째 세트가 에결이며 정규 세트 동점일 때만 입력할 수 있다.';
comment on column public.clan_postseason_sets.adjustment_a is
  '관리자가 입력한 수동 베네핏/패널티 보정(예: +100 / -100).';
comment on column public.clan_postseason_sets.modifier_adjustment_a is
  '순위별 베네핏/패널티 적용값. 1등조 랜덤 2게임 +100, 3등조 랜덤 3게임 -100, 4개 조 이상 꼴등조 전 경기 -100.';
comment on column public.clan_postseason_sets.late_minutes is
  '지각 시간(분). 5분 이상이면 late_adjustment = -100, 15분 이상이면 late_forfeit = true (해당 조 탈주패).';
comment on column public.clan_postseason_sets.effective_score_a is
  '보정 합산 점수(score_a + adjustment_a + modifier_adjustment_a + 지각 보정).';
comment on column public.clan_postseason_sets.winner_team_id is
  '세트 승리 조. effective_score 동점이면 null(무승부). late_forfeit 면 지각한 조의 상대 조.';

create index if not exists clan_postseason_sets_series_number_idx
  on public.clan_postseason_sets (series_id, set_number);
create index if not exists clan_postseason_sets_league_idx
  on public.clan_postseason_sets (league_id, status);

-- -----------------------------------------------------------------------------
-- 4. 포스트시즌 조장 엔트리(라인업) — 세트별 2인 페어 + 에결 멤버
--    sets_json 예: [{ "setNumber": 1, "playerIds": ["u1","u2"], "playerNames": ["불꽃전기","접지요정"] }]
--    한 시리즈에서 조별 1건(unique series_id, team_id). 최신 제출이 덮어쓴다.
-- -----------------------------------------------------------------------------

create table if not exists public.clan_postseason_lineups (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.clan_postseason_series(id) on delete cascade,
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  team_id uuid not null references public.clan_league_teams(id) on delete cascade,
  sets_json jsonb not null default '[]'::jsonb,
  ace_player_ids jsonb not null default '[]'::jsonb,
  ace_player_names jsonb not null default '[]'::jsonb,
  submitted_by uuid references public.profiles(id) on delete set null,
  submitted_by_name text not null default '',
  proxy boolean not null default false,                  -- 조장이 아닌 클랜 관리자(클랜장/부클랜장) 대리 제출
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (series_id, team_id),
  check (jsonb_typeof(sets_json) = 'array'),
  check (jsonb_typeof(ace_player_ids) = 'array'),
  check (jsonb_array_length(ace_player_ids) <= 2)
);

comment on table public.clan_postseason_lineups is
  '7단계 포스트시즌 조장 엔트리(라인업). 각 조 조장(또는 클랜장/부클랜장 대리)이 세트별 2인 페어와 에결 멤버를 제출한다. 같은 조 소속만, 같은 세트 중복 불가, 시리즈 내 동일 멤버 중복 출전은 allowDuplicateSetPlayers=false(기본)면 차단.';
comment on column public.clan_postseason_lineups.sets_json is
  '세트별 2인 페어 JSON 배열. 예: [{"setNumber":1,"playerIds":["...","..."],"playerNames":["...","..."]}]';
comment on column public.clan_postseason_lineups.ace_player_ids is
  '에결 멤버 profile id 배열(최대 2명). has_ace_match=true 인 시리즈에서만 지정할 수 있다.';
comment on column public.clan_postseason_lineups.proxy is
  '조장 본인이 아닌 클랜 관리자(클랜장/부클랜장)가 대리 제출했는지 여부.';

create index if not exists clan_postseason_lineups_series_team_idx
  on public.clan_postseason_lineups (series_id, team_id);
create index if not exists clan_postseason_lineups_league_idx
  on public.clan_postseason_lineups (league_id);

-- -----------------------------------------------------------------------------
-- 5. RLS 및 권한 — authenticated 는 읽기만, 쓰기는 게임 서버(service role)만
-- -----------------------------------------------------------------------------

alter table public.clan_postseason_series enable row level security;
alter table public.clan_postseason_sets enable row level security;
alter table public.clan_postseason_lineups enable row level security;

revoke all on
  public.clan_postseason_series, public.clan_postseason_sets, public.clan_postseason_lineups
from anon, authenticated;

grant select on
  public.clan_postseason_series, public.clan_postseason_sets, public.clan_postseason_lineups
to authenticated;

drop policy if exists clan_postseason_series_select_authenticated on public.clan_postseason_series;
create policy clan_postseason_series_select_authenticated
  on public.clan_postseason_series for select
  to authenticated
  using (true);

drop policy if exists clan_postseason_sets_select_authenticated on public.clan_postseason_sets;
create policy clan_postseason_sets_select_authenticated
  on public.clan_postseason_sets for select
  to authenticated
  using (true);

drop policy if exists clan_postseason_lineups_select_authenticated on public.clan_postseason_lineups;
create policy clan_postseason_lineups_select_authenticated
  on public.clan_postseason_lineups for select
  to authenticated
  using (true);

-- 7단계에서 clan_leagues 에 추가된 컬럼은 기존 select 권한 범위에 포함되므로 별도 컬럼 grant 는 필요 없다.
-- (clans.invite_code 예외는 003_clans_and_leagues.sql 그대로 유지)

-- -----------------------------------------------------------------------------
-- 7. 일정·체크인·자동 지각 · 블라인드 엔트리 동시 공개 · 사다리/핀볼 추첨 확장
--    (기존 005 가 이미 적용된 DB 에도 안전하게 컬럼을 더한다. 재실행 안전)
-- -----------------------------------------------------------------------------

alter table public.clan_postseason_series
  add column if not exists scheduled_at timestamptz;
alter table public.clan_postseason_series
  add column if not exists revealed_at timestamptz;
alter table public.clan_postseason_series
  add column if not exists draw_method text;
alter table public.clan_postseason_series
  add column if not exists draw_seed text;
alter table public.clan_postseason_series
  add column if not exists draw_result_json jsonb;

alter table public.clan_postseason_series
  drop constraint if exists clan_postseason_series_draw_method_check;
alter table public.clan_postseason_series
  add constraint clan_postseason_series_draw_method_check
  check (draw_method is null or draw_method in ('ladder', 'pinball'));
alter table public.clan_postseason_series
  drop constraint if exists clan_postseason_series_draw_seed_check;
alter table public.clan_postseason_series
  add constraint clan_postseason_series_draw_seed_check
  check (draw_seed is null or char_length(draw_seed) <= 64);

alter table public.clan_postseason_sets
  add column if not exists scheduled_at timestamptz;
alter table public.clan_postseason_sets
  add column if not exists team_a_checkin_at timestamptz;
alter table public.clan_postseason_sets
  add column if not exists team_b_checkin_at timestamptz;
alter table public.clan_postseason_sets
  add column if not exists actual_started_at timestamptz;
alter table public.clan_postseason_sets
  add column if not exists auto_late_source text;

alter table public.clan_postseason_sets
  drop constraint if exists clan_postseason_sets_auto_late_source_check;
alter table public.clan_postseason_sets
  add constraint clan_postseason_sets_auto_late_source_check
  check (auto_late_source is null or auto_late_source in ('checkin', 'manual'));

comment on column public.clan_postseason_series.scheduled_at is
  '시리즈 기본 예정 시각(UTC 저장). POST /leagues/:leagueId/postseason/:seriesId/schedule 의 scheduledAt(KST 또는 ISO 8601)을 정규화해 저장한다. 세트에 별도 scheduled_at 이 있으면 세트 값이 우선.';
comment on column public.clan_postseason_series.revealed_at is
  '블라인드 엔트리 동시 공개 시각. 양 팀 엔트리가 모두 제출되는 순간 자동 기록되며, 그 전까지 상대 팀 조회자에게는 sets/ace_player_ids 를 빈 배열로 마스킹해 응답한다.';
comment on column public.clan_postseason_series.draw_method is
  '베네핏/패널티 세트 추첨 방식: ladder(사다리타기) | pinball(핀볼). POST .../modifiers/draw 로 저장.';
comment on column public.clan_postseason_series.draw_seed is
  '추첨 시드(1~64자 영문·숫자·-·_). 같은 시드·같은 방식이면 항상 같은 세트가 나와 누구나 재생 검증할 수 있다.';
comment on column public.clan_postseason_series.draw_result_json is
  '사다리 가로줄(ladderData) / 핀볼 핀·경로(pinballData) · 팀별 당첨 세트(benefitSetNumbers, penaltySetNumbers) · drawnAt/drawnBy JSON.';
comment on column public.clan_postseason_sets.scheduled_at is
  '세트 예정 시각(UTC). 없으면 시리즈 scheduled_at 을 기본값으로 사용한다.';
comment on column public.clan_postseason_sets.team_a_checkin_at is
  '팀 A 체크인 시각. POST .../sets/:setNumber/checkin 으로 해당 조 조장/멤버(또는 관리자)가 기록한다 (첫 체크인 유지).';
comment on column public.clan_postseason_sets.team_b_checkin_at is
  '팀 B 체크인 시각.';
comment on column public.clan_postseason_sets.actual_started_at is
  '실제 세트 시작 시각 — 양 팀 체크인 시 더 늦은 체크인 시각으로 자동 기록. 자동 지각 계산의 도착 시각 기준.';
comment on column public.clan_postseason_sets.auto_late_source is
  '지각 산출 출처: checkin(예정 시각 + 체크인/실제 시작 시각 자동 계산) | manual(관리자 수동 입력 우선). NULL 이면 지각 산정 없음.';

-- -----------------------------------------------------------------------------
-- 8. RLS · 제약 검증 주석 (적용 후 Supabase SQL Editor에서 확인)
-- -----------------------------------------------------------------------------
-- [6.1] 새 테이블 3개 RLS 활성화 확인 (모두 rowsecurity = true 기대)
--   select relname, relrowsecurity from pg_class
--   where relnamespace = 'public'::regnamespace
--     and relname in ('clan_postseason_series','clan_postseason_sets','clan_postseason_lineups')
--   order by relname;
--
-- [6.2] authenticated 직접 쓰기 권한이 없어야 한다 (0행 기대)
--   select table_name, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public' and grantee in ('anon','authenticated')
--     and privilege_type in ('INSERT','UPDATE','DELETE')
--     and table_name in ('clan_postseason_series','clan_postseason_sets','clan_postseason_lineups');
--
-- [6.3] 7단계 컬럼 존재 확인
--   select table_name, column_name, data_type, column_default
--   from information_schema.columns
--   where table_schema = 'public'
--     and ((table_name = 'clan_leagues' and column_name in (
--             'postseason_status','postseason_started_by','postseason_started_at',
--             'postseason_settings_json','postseason_modifiers_json',
--             'postseason_champion_team_id','postseason_champion_team_name'))
--       or (table_name = 'clan_postseason_series' and column_name in (
--             'format_key','format_label','max_sets','wins_required','has_ace_match',
--             'regular_sets','voice_chat_required','wins_a','wins_b','winner_team_id',
--             'scheduled_at','revealed_at','draw_method','draw_seed','draw_result_json'))
--       or (table_name = 'clan_postseason_sets' and column_name in (
--             'set_number','is_ace_match','adjustment_a','adjustment_b',
--             'modifier_adjustment_a','modifier_adjustment_b','late_minutes','late_team_id',
--             'late_adjustment','late_forfeit','effective_score_a','effective_score_b',
--             'scheduled_at','team_a_checkin_at','team_b_checkin_at','actual_started_at','auto_late_source'))
--       or (table_name = 'clan_postseason_lineups' and column_name in (
--             'sets_json','ace_player_ids','ace_player_names','submitted_by','proxy')))
--   order by table_name, column_name;
--
-- [6.4] 체크 제약 확인 — 선승 수 ≤ 정규 세트 수, regular_sets = max_sets(-1 if 에결)
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conname in (
--     'clan_postseason_series_check',
--     'clan_postseason_sets_check',
--     'clan_postseason_sets_status_check',
--     'clan_postseason_sets_auto_late_source_check',
--     'clan_postseason_series_draw_method_check',
--     'clan_leagues_postseason_status_check'
--   );
--
-- [6.5] 리그별 포스트시즌 현황 확인 예시
--   select l.id as league_id, l.title, l.postseason_status,
--          s.stage, s.format_label, s.status, s.wins_a, s.wins_b,
--          s.voice_chat_required, s.winner_team_id
--   from public.clan_leagues l
--   left join public.clan_postseason_series s on s.league_id = l.id
--   where l.id = '<league uuid>'
--   order by s.round, s.created_at;
--
-- [6.6] 세트별 보정·지각·체크인 반영 확인 예시
--   select set_number, is_ace_match, score_a, score_b,
--          adjustment_a, modifier_adjustment_a, late_minutes, late_forfeit, auto_late_source,
--          scheduled_at, team_a_checkin_at, team_b_checkin_at, actual_started_at,
--          effective_score_a, effective_score_b, winner_team_id
--   from public.clan_postseason_sets
--   where series_id = '<series uuid>'
--   order by set_number;
--
-- [6.7] 블라인드 엔트리 공개·추첨 결과 확인 예시
--   select id, scheduled_at, revealed_at, draw_method, draw_seed, draw_result_json
--   from public.clan_postseason_series
--   where league_id = '<league uuid>'
--   order by round, created_at;
