-- =============================================================================
-- 트릭포 (TrickFour) — Supabase PostgreSQL 5단계 클랜·내전 리그 마이그레이션
-- apps/server/sql/003_clans_and_leagues.sql
--
-- 001_init.sql → 002_leaderboard_and_account.sql 적용 후 이어서 실행한다
-- (재실행 안전: if not exists / or replace / drop policy if exists).
--
-- 포함 내용
--   1. 클랜: clans, clan_members, clan_join_requests
--   2. 기간제 내전 리그(조장 선정 · 드래프트 · 라운드 로빈):
--      clan_leagues, clan_league_participants, clan_league_teams,
--      clan_league_team_members, clan_league_draft_picks, clan_league_matches
--   3. 인덱스 · 체크 제약 (팀당 인원 상한 없음 / 팀 수는 2 이상 상한 없음 /
--      진행 중 새 클랜원 추가는 allow_mid_league_join 기본 false)
--   4. RLS 정책 — 쓰기는 게임 서버(service role)만, authenticated 는 읽기만
--   5. delete_account(계정 삭제) 시 클랜·리그 처리 안내 주석 + 검증 쿼리
--
-- 적용 방법
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/001_init.sql
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/002_leaderboard_and_account.sql
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/003_clans_and_leagues.sql
--   (또는 Supabase Dashboard → SQL Editor 에 001 → 002 → 003 순서로 붙여넣고 실행)
--
-- 게임 서버(@trickfour/server)는 SUPABASE_SERVICE_ROLE_KEY(s.service_role)로 쓰기를 수행한다.
-- 로컬 실행에서는 apps/server/src/clans/store.ts 의 InMemoryClanStore / JsonFileClanStore 를 쓴다.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 클랜
-- -----------------------------------------------------------------------------

-- 클랜 — 이름/태그 2~24자·2~5자 유니크(대소문자 무시), 6자리 초대 코드 유니크
create table if not exists public.clans (
  id uuid primary key default gen_random_uuid(),
  name citext not null unique check (char_length(name::text) between 2 and 24),
  tag citext not null unique check (char_length(tag::text) between 2 and 5),
  description text not null default '' check (char_length(description) <= 200),
  notice text not null default '' check (char_length(notice) <= 120),
  join_policy text not null default 'open' check (join_policy in ('open', 'approval')),
  invite_code text not null unique check (invite_code ~ '^[A-Z0-9]{6}$'),
  leader_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.clans is
  '트릭포 클랜 (5단계). 쓰기는 게임 서버(service role)만. invite_code 는 클랜원에게만 서버가 내려준다.';

-- 클랜원 — 한 사용자는 한 클랜에만 소속(profile_id 유니크). 탈퇴 시 행 삭제
create table if not exists public.clan_members (
  clan_id uuid not null references public.clans(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null,
  role text not null default 'member' check (role in ('leader', 'officer', 'member')),
  mmr int not null default 1200,
  joined_at timestamptz not null default now(),
  primary key (clan_id, profile_id)
);

-- 한 사람은 최소 한 클랜에만! (서버도 ALREADY_IN_CLAN 으로 막지만 DB 에서도 보장)
create unique index if not exists clan_members_one_clan_per_user_idx
  on public.clan_members (profile_id);

-- 클랜 가입 신청 (승인제 클랜용)
create table if not exists public.clan_join_requests (
  id uuid primary key default gen_random_uuid(),
  clan_id uuid not null references public.clans(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  nickname text not null,
  mmr int not null default 1200,
  message text not null default '' check (char_length(message) <= 100),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);

-- 같은 클랜에 대기 중인 신청은 사용자당 1건
create unique index if not exists clan_join_requests_pending_uniq
  on public.clan_join_requests (clan_id, profile_id)
  where status = 'pending';

create index if not exists clan_join_requests_clan_status_idx
  on public.clan_join_requests (clan_id, status, created_at);

-- -----------------------------------------------------------------------------
-- 2. 내전 리그 (기간제 · 조장 선정 · 드래프트 · 라운드 로빈)
--    - 팀당 인원 상한 없음 (max_team_size 컬럼 없음)
--    - team_count 는 2 이상이면 상한 없음 (조장 수만큼)
--    - allow_mid_league_join 기본 false: ACTIVE 중 새 클랜원 팀 추가 허용 여부
-- -----------------------------------------------------------------------------

create table if not exists public.clan_leagues (
  id uuid primary key default gen_random_uuid(),
  clan_id uuid not null references public.clans(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  start_date date not null,
  end_date date not null,
  team_count int not null check (team_count >= 2),          -- 상한 없음
  draft_mode text not null default 'snake' check (draft_mode in ('snake', 'linear')),
  allow_mid_league_join boolean not null default false,      -- 기본 닫힘 (원할 때 켜는 옵션)
  status text not null default 'RECRUITING'
    check (status in ('RECRUITING', 'DRAFTING', 'ACTIVE', 'COMPLETED')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  activated_at timestamptz,
  completed_at timestamptz,
  champion_team_id uuid,
  check (end_date >= start_date)
);

comment on column public.clan_leagues.team_count is '팀 수 — 2 이상이면 상한 없음 (조장을 팀 수만큼 지정)';
comment on column public.clan_leagues.allow_mid_league_join is
  'ACTIVE(진행 중) 리그에 새 클랜원을 원하는 팀에 추가 배정할 수 있는지. 기본 false. 리그 생성 시 또는 PATCH /leagues/:id/settings 로 변경. false 면 팀 추가 API 가 409 MID_LEAGUE_JOIN_DISABLED.';

create index if not exists clan_leagues_clan_created_idx
  on public.clan_leagues (clan_id, created_at desc);
create index if not exists clan_leagues_status_end_idx
  on public.clan_leagues (status, end_date);

-- 리그 참가자 (모집 중 참가 신청)
-- profile_id 는 계정 삭제 시 NULL 로 남겨(탈퇴자) 리그 기록·닉네임 스냅샷을 보존한다.
create table if not exists public.clan_league_participants (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  nickname text not null,
  mmr int not null default 1200,
  joined_at timestamptz not null default now(),
  unique (league_id, profile_id)
);

-- 팀 (slot = 드래프트 순서 슬롯 0-based, 조장 지정 순서)
create table if not exists public.clan_league_teams (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  slot int not null check (slot >= 0),
  captain_id uuid references public.profiles(id) on delete set null,
  captain_nickname text not null,
  created_at timestamptz not null default now(),
  unique (league_id, slot),
  unique (league_id, id)
);

alter table public.clan_leagues
  drop constraint if exists clan_leagues_champion_team_fk;
alter table public.clan_leagues
  add constraint clan_leagues_champion_team_fk
  foreign key (champion_team_id) references public.clan_league_teams(id) on delete set null;

create index if not exists clan_league_teams_league_idx
  on public.clan_league_teams (league_id, slot);

-- 팀원 로스터 (드래프트 지명 · 진행 중 추가 배정) — 인원 상한 제약 없음
-- profile_id 는 계정 삭제 시 NULL 로 남겨(탈퇴자) 로스터·닉네임 스냅샷을 보존한다.
create table if not exists public.clan_league_team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.clan_league_teams(id) on delete cascade,
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  nickname text not null,
  is_captain boolean not null default false,
  pick_number int,                         -- 드래프트 지명 순번(1-based). 조장·중간 합류는 null
  added_at timestamptz not null default now(),
  unique (team_id, profile_id)
);

-- 한 리그에서 같은 사람은 한 팀에만 배정
create unique index if not exists clan_league_team_members_one_team_per_league_idx
  on public.clan_league_team_members (league_id, profile_id);
create index if not exists clan_league_team_members_team_idx
  on public.clan_league_team_members (team_id);

-- 드래프트 지명 기록 (픽 번호 1-based, 라운드 · 라운드 내 순서 · 대리 지명 여부)
create table if not exists public.clan_league_draft_picks (
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  pick_number int not null check (pick_number >= 1),
  round int not null check (round >= 1),
  pick_in_round int not null check (pick_in_round >= 1),
  team_id uuid not null references public.clan_league_teams(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  nickname text not null,
  picked_by uuid references public.profiles(id) on delete set null,
  proxy boolean not null default false,    -- 조장이 아닌 관리자(클랜장/부클랜장) 대리 지명
  picked_at timestamptz not null default now(),
  primary key (league_id, pick_number)
);

create index if not exists clan_league_draft_picks_team_idx
  on public.clan_league_draft_picks (league_id, team_id);

-- 라운드 로빈 경기 · 결과
create table if not exists public.clan_league_matches (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.clan_leagues(id) on delete cascade,
  round int not null check (round >= 1),
  team_a_id uuid not null references public.clan_league_teams(id) on delete cascade,
  team_b_id uuid not null references public.clan_league_teams(id) on delete cascade,
  status text not null default 'scheduled' check (status in ('scheduled', 'completed')),
  score_a int check (score_a is null or (score_a >= 0 and score_a <= 100000)),
  score_b int check (score_b is null or (score_b >= 0 and score_b <= 100000)),
  winner_team_id uuid references public.clan_league_teams(id) on delete set null,
  recorded_by uuid references public.profiles(id) on delete set null,
  recorded_at timestamptz,
  check (team_a_id <> team_b_id),
  check (status <> 'completed' or (score_a is not null and score_b is not null))
);

create index if not exists clan_league_matches_league_round_idx
  on public.clan_league_matches (league_id, round);
create index if not exists clan_league_matches_league_status_idx
  on public.clan_league_matches (league_id, status);

-- -----------------------------------------------------------------------------
-- 3. RLS 및 권한
--    - anon/authenticated: 직접 INSERT/UPDATE/DELETE 불가 (게임 서버 service role 만 쓰기)
--    - authenticated: 읽기만 (초대 코드 invite_code 는 컬럼 권한에서 제외)
-- -----------------------------------------------------------------------------
alter table public.clans enable row level security;
alter table public.clan_members enable row level security;
alter table public.clan_join_requests enable row level security;
alter table public.clan_leagues enable row level security;
alter table public.clan_league_participants enable row level security;
alter table public.clan_league_teams enable row level security;
alter table public.clan_league_team_members enable row level security;
alter table public.clan_league_draft_picks enable row level security;
alter table public.clan_league_matches enable row level security;

revoke all on
  public.clans, public.clan_members, public.clan_join_requests,
  public.clan_leagues, public.clan_league_participants, public.clan_league_teams,
  public.clan_league_team_members, public.clan_league_draft_picks, public.clan_league_matches
from anon, authenticated;

-- clans: invite_code 를 제외한 공개 컬럼만 읽기 허용 (초대 코드는 서버가 클랜원에게만 내려준다)
grant select (id, name, tag, description, notice, join_policy, leader_id, created_at, updated_at)
  on public.clans to authenticated;
grant select on
  public.clan_members, public.clan_join_requests,
  public.clan_leagues, public.clan_league_participants, public.clan_league_teams,
  public.clan_league_team_members, public.clan_league_draft_picks, public.clan_league_matches
to authenticated;

-- 클랜 관리자(클랜장/부클랜장) 판별 헬퍼 (RLS 자기 참조 재귀 방지)
create or replace function public.is_clan_manager(p_clan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.clan_members m
    where m.clan_id = p_clan_id
      and m.profile_id = auth.uid()
      and m.role in ('leader', 'officer')
  );
$$;
revoke all on function public.is_clan_manager(uuid) from public;
grant execute on function public.is_clan_manager(uuid) to authenticated;

drop policy if exists clans_select_authenticated on public.clans;
create policy clans_select_authenticated
  on public.clans for select
  to authenticated
  using (true);

drop policy if exists clan_members_select_authenticated on public.clan_members;
create policy clan_members_select_authenticated
  on public.clan_members for select
  to authenticated
  using (true);

-- 가입 신청은 본인 것 또는 해당 클랜 관리자만 읽기
drop policy if exists clan_join_requests_select_self_or_manager on public.clan_join_requests;
create policy clan_join_requests_select_self_or_manager
  on public.clan_join_requests for select
  to authenticated
  using (profile_id = auth.uid() or public.is_clan_manager(clan_id));

drop policy if exists clan_leagues_select_authenticated on public.clan_leagues;
create policy clan_leagues_select_authenticated
  on public.clan_leagues for select
  to authenticated
  using (true);

drop policy if exists clan_league_participants_select_authenticated on public.clan_league_participants;
create policy clan_league_participants_select_authenticated
  on public.clan_league_participants for select
  to authenticated
  using (true);

drop policy if exists clan_league_teams_select_authenticated on public.clan_league_teams;
create policy clan_league_teams_select_authenticated
  on public.clan_league_teams for select
  to authenticated
  using (true);

drop policy if exists clan_league_team_members_select_authenticated on public.clan_league_team_members;
create policy clan_league_team_members_select_authenticated
  on public.clan_league_team_members for select
  to authenticated
  using (true);

drop policy if exists clan_league_draft_picks_select_authenticated on public.clan_league_draft_picks;
create policy clan_league_draft_picks_select_authenticated
  on public.clan_league_draft_picks for select
  to authenticated
  using (true);

drop policy if exists clan_league_matches_select_authenticated on public.clan_league_matches;
create policy clan_league_matches_select_authenticated
  on public.clan_league_matches for select
  to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 4. 계정 삭제(delete_account) 시 탈퇴자 처리 안내
--    클라이언트 계정 삭제(DELETE /account → delete_account RPC, 001_init.sql)에 더해
--    아래 규칙을 서버 정리 루틴(또는 delete_account 확장)에서 함께 처리한다.
--
--    [4.1] 클랜원 행: clan_members.profile_id ON DELETE CASCADE → 프로필이 삭제되면 자동 제거.
--    [4.2] 클랜장이 탈퇴하는 경우 (leader_id 가 탈퇴자일 때):
--          a) 남은 클랜원이 있으면 role 우선순위(officer → member, joined_at 빠른 순)로 클랜장 위임
--             UPDATE public.clan_members SET role = 'leader'
--             WHERE clan_id = :clan AND profile_id = (
--               SELECT profile_id FROM public.clan_members
--               WHERE clan_id = :clan AND profile_id <> :deleted
--               ORDER BY (role = 'officer') DESC, joined_at ASC LIMIT 1);
--             UPDATE public.clans SET leader_id = (
--               SELECT profile_id FROM public.clan_members WHERE clan_id = :clan AND role = 'leader' LIMIT 1)
--             WHERE id = :clan;
--          b) 남은 클랜원이 없으면 클랜 해산:
--             DELETE FROM public.clans WHERE id = :clan;  (cascade 로 멤버·신청·리그 정리)
--    [4.3] 대기 중 가입 신청: clan_join_requests.profile_id ON DELETE CASCADE 로 자동 삭제.
--    [4.4] 리그 기록은 전적 무결성을 위해 남기고 프로필 참조만 NULL 처리(ON DELETE SET NULL):
--          - clan_league_participants / clan_league_teams.captain_id / clan_league_team_members.profile_id
--            / clan_league_draft_picks.profile_id · picked_by / clan_league_matches.recorded_by
--          닉네임 컬럼(nickname, captain_nickname)은 스냅샷으로 남는다.
--          필요 시 '탈퇴한 사용자'로 익명화:
--          UPDATE public.clan_league_team_members SET nickname = '탈퇴한 사용자' WHERE profile_id IS NULL;
--          UPDATE public.clan_league_participants SET nickname = '탈퇴한 사용자' WHERE profile_id IS NULL;
--          UPDATE public.clan_league_draft_picks SET nickname = '탈퇴한 사용자' WHERE profile_id IS NULL;
--          UPDATE public.clan_league_teams SET captain_nickname = '탈퇴한 사용자' WHERE captain_id IS NULL;
--    [4.5] 진행 중(DRAFTING) 리그에서 조장이 탈퇴하면 클랜장/부클랜장이 대리 지명(proxy)으로 마무리하거나
--          리그를 조기 종료(POST /leagues/:leagueId/complete)한다.
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- 5. RLS · 제약 검증 주석 (배포 후 Supabase SQL Editor에서 확인)
-- -----------------------------------------------------------------------------
-- [5.1] 9개 테이블 RLS 활성화 확인 (모두 rowsecurity = true 기대)
--   select relname, relrowsecurity from pg_class
--   where relnamespace = 'public'::regnamespace
--     and relname in ('clans','clan_members','clan_join_requests','clan_leagues',
--                     'clan_league_participants','clan_league_teams','clan_league_team_members',
--                     'clan_league_draft_picks','clan_league_matches')
--   order by relname;
--
-- [5.2] authenticated 의 직접 쓰기 권한이 없어야 한다 (0행 기대)
--   select table_name, privilege_type from information_schema.role_table_grants
--   where table_schema = 'public' and grantee in ('anon','authenticated')
--     and privilege_type in ('INSERT','UPDATE','DELETE')
--     and table_name like 'clan%';
--
-- [5.3] authenticated 가 clans.invite_code 를 읽을 수 없어야 한다 (0행 기대)
--   select column_name from information_schema.column_privileges
--   where table_schema = 'public' and table_name = 'clans'
--     and grantee = 'authenticated' and column_name = 'invite_code';
--
-- [5.4] 팀당 인원 상한 컬럼이 없어야 한다 (0행 기대)
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name like 'clan_league%'
--     and column_name like '%max%size%';
--
-- [5.5] 팀 수 1 이하는 DB 체크 제약으로 거부된다
--   insert into public.clan_leagues (clan_id, title, start_date, end_date, team_count)
--   values ('<clan uuid>', '테스트', current_date, current_date, 1);
--   -- 기대: ERROR: new row ... violates check constraint "clan_leagues_team_count_check"
--
-- [5.6] allow_mid_league_join 기본값은 false
--   select column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'clan_leagues'
--     and column_name = 'allow_mid_league_join';
--   -- 기대: false
-- -----------------------------------------------------------------------------
