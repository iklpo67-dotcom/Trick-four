-- =============================================================================
-- 트릭포 (TrickFour) — Supabase PostgreSQL 6단계 규정 엔진·자동 매칭·명예의 전당
-- apps/server/sql/004_league_rules_and_hall_of_fame.sql
--
-- 001_init.sql → 002_leaderboard_and_account.sql → 003_clans_and_leagues.sql 적용 후 실행한다.
-- 재실행 안전(add column if not exists / create table if not exists / drop policy if exists).
--
-- 포함 내용
--   1. 리그 규정: clan_leagues.rules_json, draft_last_round_start_team_index, ends_at, removed_user_ids
--   2. 자동 매칭·판정: clan_league_matches 의 is_dex_match, status_type, started_at,
--      source, team_a_player_ids/team_b_player_ids, abandoned_team_id, disaster_score_diff
--   3. partner_pair_logs — 깐부 하루 2회 제한(KST) 감사·집계 로그
--   4. clan_hall_of_fame — 회차별 우승 조/조장 · MVP · 승점왕 · 조원 명단
--   5. RLS · 권한(authenticated 읽기 전용) 및 검증 쿼리 주석
--
-- 적용 방법
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/004_league_rules_and_hall_of_fame.sql
--   (또는 Supabase Dashboard → SQL Editor 에 001 → 002 → 003 → 004 순서로 붙여넣고 실행)
--
-- 기본 규정(rules_json 예시, 서버가 DEFAULT_LEAGUE_RULES 로 병합한다)
--   {
--     "winPoints": 3, "drawPoints": 1, "lossPoints": -1,
--     "dexBonusFull": 10, "dexBonusExcludingRemoved": 7,
--     "milestoneGames": 10, "milestoneBonus": 3,
--     "maxGamesPerPartnerPerDay": 2, "partnerLimitMode": "block",
--     "partnerPenaltyWinPoints": -8, "partnerPenaltyLossPoints": -5,
--     "maxGamesPerPlayer": 80, "maxGamesMode": "block", "maxGamesExcessPenalty": -10,
--     "priorityQueueMinutes": 15, "disasterScoreThreshold": 500
--   }
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 리그 규정 옵션
-- -----------------------------------------------------------------------------

alter table public.clan_leagues
  add column if not exists rules_json jsonb not null default '{}'::jsonb;

alter table public.clan_leagues
  add column if not exists draft_last_round_start_team_index int;

alter table public.clan_leagues
  add column if not exists ends_at timestamptz;

alter table public.clan_leagues
  add column if not exists removed_user_ids jsonb not null default '[]'::jsonb;

comment on column public.clan_leagues.rules_json is
  '6단계 실제 내전 규정(LeagueRules). 승/패/무 포인트, 도감 +10/+7, 10경기 마일스톤 +3, 깐부 하루 2회(차단/페널티), 최대 80판, 선대기 15분, 재난 기준 500점. 서버가 기본값과 병합해 해석한다.';
comment on column public.clan_leagues.draft_last_round_start_team_index is
  '마지막 드래프트 픽 라운드의 시작 조 슬롯(0-based). 예: 4조에서 마지막 픽을 3조부터 시작하려면 2. null 이면 기본 순서.';
comment on column public.clan_leagues.ends_at is
  '리그 종료 시각. 이 시각 이전에 시작된 경기(started_at <= ends_at)는 리그가 종료된 뒤에도 결과가 인정된다.';
comment on column public.clan_leagues.removed_user_ids is
  '탈주·강퇴 등으로 도감 완성 대상에서 제외된 인원 id 배열. 발생 시 해당 조원 제외 도감 완성 보너스(+7)를 적용한다.';

-- 시작 조 슬롯은 0 이상이어야 한다 (팀 수 상한은 기존 team_count >= 2 제약만 둔다)
alter table public.clan_leagues
  drop constraint if exists clan_leagues_last_round_start_nonneg;
alter table public.clan_leagues
  add constraint clan_leagues_last_round_start_nonneg
  check (draft_last_round_start_team_index is null or draft_last_round_start_team_index >= 0);

-- -----------------------------------------------------------------------------
-- 2. 자동 2:2 페어 매칭 · 탈주/재난 판정 컬럼
-- -----------------------------------------------------------------------------

alter table public.clan_league_matches
  add column if not exists started_at timestamptz;

alter table public.clan_league_matches
  add column if not exists is_dex_match boolean not null default false;

alter table public.clan_league_matches
  add column if not exists status_type text not null default 'normal';

alter table public.clan_league_matches
  add column if not exists source text not null default 'schedule';

alter table public.clan_league_matches
  add column if not exists abandoned_team_id uuid references public.clan_league_teams(id) on delete set null;

alter table public.clan_league_matches
  add column if not exists disaster_score_diff int;

alter table public.clan_league_matches
  add column if not exists team_a_player_ids jsonb not null default '[]'::jsonb;

alter table public.clan_league_matches
  add column if not exists team_b_player_ids jsonb not null default '[]'::jsonb;

alter table public.clan_league_matches
  drop constraint if exists clan_league_matches_status_type_check;
alter table public.clan_league_matches
  add constraint clan_league_matches_status_type_check
  check (status_type in ('normal', 'forfeit', 'void_disaster'));

alter table public.clan_league_matches
  drop constraint if exists clan_league_matches_source_check;
alter table public.clan_league_matches
  add constraint clan_league_matches_source_check
  check (source in ('schedule', 'auto'));

alter table public.clan_league_matches
  drop constraint if exists clan_league_matches_disaster_diff_check;
alter table public.clan_league_matches
  add constraint clan_league_matches_disaster_diff_check
  check (disaster_score_diff is null or disaster_score_diff >= 0);

comment on column public.clan_league_matches.started_at is
  '경기 시작 시각. 리그 ends_at 이전에 시작된 경기(started_at <= ends_at)는 종료 후에도 결과 반영을 인정한다.';
comment on column public.clan_league_matches.is_dex_match is
  '도감/양해 목적 경기 태그. 자동 2:2 페어 매칭에서 한쪽이라도 요청하면 true.';
comment on column public.clan_league_matches.status_type is
  '경기 판정 종류: normal(일반) | forfeit(탈주 몰수패) | void_disaster(재난/버그 무효). void_disaster 는 순위표·개인 승점·도감 계산에서 제외한다.';
comment on column public.clan_league_matches.source is
  'schedule = 라운드 로빈 대진표, auto = 리그 전용 자동 2:2 페어 매칭.';
comment on column public.clan_league_matches.team_a_player_ids is
  '자동 매칭 2:2 경기의 팀 A 실제 참가자 profile id 배열(2명). 비어 있으면 팀 로스터 전체를 사용한다.';
comment on column public.clan_league_matches.team_b_player_ids is
  '자동 매칭 2:2 경기의 팀 B 실제 참가자 profile id 배열(2명).';
comment on column public.clan_league_matches.abandoned_team_id is
  'forfeit 판정에서 탈주한 팀 id. 해당 팀 패 처리.';
comment on column public.clan_league_matches.disaster_score_diff is
  '재난/버그 판정의 점수 차. 규정 disasterScoreThreshold(기본 500) 미만이면 void_disaster, 이상이면 우세팀 승리.';

create index if not exists clan_league_matches_league_source_idx
  on public.clan_league_matches (league_id, source, started_at);

-- -----------------------------------------------------------------------------
-- 3. 깐부(파트너) 반복 로그 — 하루 제한(KST 00:00 리셋) 집계·감사용
--    서버는 경기 기록에서도 계산하지만, 운영 감사·통계를 위해 같은 2인 편의
--    경기마다 행을 남길 수 있게 한다. (profile id 는 계정 삭제 시 null 허용)
-- -----------------------------------------------------------------------------

create table if not exists public.partner_pair_logs (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  match_id uuid references public.clan_league_matches(id) on delete cascade,
  team_id uuid references public.clan_league_teams(id) on delete set null,
  profile_id_a uuid references public.profiles(id) on delete set null,
  profile_id_b uuid references public.profiles(id) on delete set null,
  partner_date date not null,                -- KST(UTC+9) 기준 날짜. 00:00 리셋
  created_at timestamptz not null default now(),
  check (profile_id_a is null or profile_id_b is null or profile_id_a <> profile_id_b)
);

comment on table public.partner_pair_logs is
  '6단계 깐부(파트너) 하루 제한 감사 로그. 같은 2인 편으로 치른 경기마다 1행. partner_date 는 KST 날짜이며 maxGamesPerPartnerPerDay(기본 2) 초과 여부를 판정·집계한다.';
comment on column public.partner_pair_logs.partner_date is
  'KST(Asia/Seoul, UTC+9) 기준 날짜. 매일 00:00(KST) 에 깐부 횟수가 리셋된다.';

create unique index if not exists partner_pair_logs_match_pair_uniq
  on public.partner_pair_logs (
    league_id,
    coalesce(match_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(profile_id_a, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(profile_id_b, '00000000-0000-0000-0000-000000000000'::uuid)
  );

create index if not exists partner_pair_logs_league_date_idx
  on public.partner_pair_logs (league_id, partner_date);

create index if not exists partner_pair_logs_players_date_idx
  on public.partner_pair_logs (profile_id_a, profile_id_b, partner_date);

-- -----------------------------------------------------------------------------
-- 4. 명예의 전당 — 회차별 우승 조/조장 · MVP · 승점왕 · 조원 명단
-- -----------------------------------------------------------------------------

create table if not exists public.clan_hall_of_fame (
  id uuid primary key default gen_random_uuid(),
  clan_id uuid not null references public.clans(id) on delete cascade,
  league_id uuid references public.clan_leagues(id) on delete set null,
  season text not null check (char_length(season) between 1 and 40),
  champion_team_id uuid references public.clan_league_teams(id) on delete set null,
  champion_team_name text not null check (char_length(champion_team_name) between 1 and 40),
  champion_captain_id uuid references public.profiles(id) on delete set null,
  champion_captain_nickname text not null default '',
  mvp_user_id uuid references public.profiles(id) on delete set null,
  mvp_nickname text not null default '',
  points_king_user_id uuid references public.profiles(id) on delete set null,
  points_king_nickname text not null default '',
  points_king_points int,
  members_json jsonb not null default '[]'::jsonb,  -- [{ userId, nickname, teamName? }]
  recorded_by uuid references public.profiles(id) on delete set null,
  recorded_at timestamptz not null default now()
);

comment on table public.clan_hall_of_fame is
  '6단계 명예의 전당. 회차별 우승 조/조장·MVP·승점왕·조원 명단을 클랜 관리자가 등록한다. 공개 저장소에는 실제 개인 닉네임 원문을 시드하지 않고 클랜이 직접 등록한 기록만 보관한다.';
comment on column public.clan_hall_of_fame.members_json is
  '조원 명단 JSON 배열. 예: [{"userId":"...","nickname":"...","teamName":"..."}]';

create index if not exists clan_hall_of_fame_clan_recorded_idx
  on public.clan_hall_of_fame (clan_id, recorded_at desc);

-- -----------------------------------------------------------------------------
-- 5. RLS 및 권한 — authenticated 는 읽기만, 쓰기는 게임 서버(service role)만
-- -----------------------------------------------------------------------------

alter table public.partner_pair_logs enable row level security;
alter table public.clan_hall_of_fame enable row level security;

revoke all on public.partner_pair_logs, public.clan_hall_of_fame from anon, authenticated;

grant select on public.partner_pair_logs, public.clan_hall_of_fame to authenticated;

drop policy if exists partner_pair_logs_select_authenticated on public.partner_pair_logs;
create policy partner_pair_logs_select_authenticated
  on public.partner_pair_logs for select
  to authenticated
  using (true);

drop policy if exists clan_hall_of_fame_select_authenticated on public.clan_hall_of_fame;
create policy clan_hall_of_fame_select_authenticated
  on public.clan_hall_of_fame for select
  to authenticated
  using (true);

-- 6단계에서 추가된 컬럼은 기존 select 권한 범위에 포함되므로 별도 컬럼 grant 는 필요 없다.
-- (clans.invite_code 예외는 003_clans_and_leagues.sql 그대로 유지)

-- -----------------------------------------------------------------------------
-- 6. RLS · 제약 검증 주석 (적용 후 Supabase SQL Editor에서 확인)
-- -----------------------------------------------------------------------------
-- [6.1] 새 테이블 2개 RLS 활성화 확인 (모두 rowsecurity = true 기대)
--   select relname, relrowsecurity from pg_class
--   where relnamespace = 'public'::regnamespace
--     and relname in ('partner_pair_logs','clan_hall_of_fame')
--   order by relname;
--
-- [6.2] authenticated 직접 쓰기 권한이 없어야 한다 (0행 기대)
--   select table_name, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public' and grantee in ('anon','authenticated')
--     and privilege_type in ('INSERT','UPDATE','DELETE')
--     and table_name in ('partner_pair_logs','clan_hall_of_fame');
--
-- [6.3] 6단계 컬럼 존재 확인
--   select table_name, column_name, data_type, column_default
--   from information_schema.columns
--   where table_schema = 'public'
--     and ((table_name = 'clan_leagues' and column_name in ('rules_json','draft_last_round_start_team_index','ends_at','removed_user_ids'))
--       or (table_name = 'clan_league_matches' and column_name in ('is_dex_match','status_type','started_at','source','team_a_player_ids','team_b_player_ids','abandoned_team_id','disaster_score_diff')))
--   order by table_name, column_name;
--
-- [6.4] status_type 은 normal/forfeit/void_disaster 만 허용된다
--   select pg_get_constraintdef(oid) from pg_constraint
--   where conname = 'clan_league_matches_status_type_check';
--
-- [6.5] 깐부 하루 제한 확인 예시 — 리그 A, KST 오늘 같은 두 선수의 경기 수
--   select profile_id_a, profile_id_b, count(*)
--   from public.partner_pair_logs
--   where league_id = '<league uuid>'
--     and partner_date = (now() at time zone 'Asia/Seoul')::date
--   group by profile_id_a, profile_id_b;
