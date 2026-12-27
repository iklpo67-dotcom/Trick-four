-- =============================================================================
-- 트릭포 (TrickFour) — Supabase PostgreSQL 초기 스키마 (2단계)
-- apps/server/sql/001_init.sql
--
-- 포함 내용
--   1. profiles / matches / match_players / ratings / rating_events
--   2. RLS 정책 (클라이언트 직접 쓰기 차단, 공개 읽기/참가자 읽기만 허용)
--   3. 멱등 Elo 정산 함수 finalize_match(...)  — match_id 기준 1회만 반영
--   4. 계정 삭제 함수 delete_account(...) + 계정 삭제 체크리스트
--
-- 적용 방법 (Supabase SQL Editor 또는 supabase db push / psql)
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/001_init.sql
-- 게임 서버는 SUPABASE_SERVICE_ROLE_KEY(service role)로 접속해 쓰기를 수행한다.
-- 클라이언트(authenticated / anon)는 아래 RLS·권한에 따라 읽기만 가능하다.
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists citext;

-- -----------------------------------------------------------------------------
-- 1. 테이블
-- -----------------------------------------------------------------------------

-- 프로필 (auth.users와 1:1). 닉네임 2~12자, 유니크.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname citext unique not null check (char_length(nickname::text) between 2 and 12),
  avatar_key text,
  country text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

comment on table public.profiles is '트릭포 플레이어 공개 프로필 (auth.users 1:1). 쓰기는 서버(service role)만.';

-- 매치 기록 (1매치 = 1룸)
create table if not exists public.matches (
  id uuid primary key,
  mode text not null check (mode in ('custom', 'casual', 'ranked')),
  ruleset_version text not null,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'abandoned')),
  winner_team smallint check (winner_team in (0, 1)),
  score_team0 int not null default 0,
  score_team1 int not null default 0,
  rounds_played int not null default 0,
  is_bot_match boolean not null default false,
  seed_hash text,                       -- 시드 자체는 서버 보관(리플레이 감사용, 클라이언트 비공개)
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  finalized_at timestamptz              -- 멱등 정산 마커 (non-null = 정산 완료)
);

create index if not exists matches_status_idx on public.matches (status);
create index if not exists matches_finalized_idx on public.matches (finalized_at);

-- 매치 참가자 (좌석 0..3, 팀은 seat % 2)
create table if not exists public.match_players (
  match_id uuid not null references public.matches(id) on delete cascade,
  seat smallint not null check (seat between 0 and 3),
  profile_id uuid references public.profiles(id) on delete set null,  -- 봇/탈퇴자는 null
  nickname text not null,
  is_bot boolean not null default false,
  abandoned boolean not null default false,                          -- 탈주 여부
  mmr_before int,
  mmr_after int,
  mmr_delta int,
  primary key (match_id, seat)
);

create index if not exists match_players_profile_idx on public.match_players (profile_id);

-- 현재 시즌 레이팅 (초기 1200, 최소 100)
create table if not exists public.ratings (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  mmr int not null default 1200 check (mmr >= 100),
  games_played int not null default 0,
  wins int not null default 0,
  peak_mmr int not null default 1200,
  updated_at timestamptz not null default now()
);

create index if not exists ratings_mmr_idx on public.ratings (mmr desc);

-- 레이팅 변동 이력 (멱등 원장: (match_id, profile_id) 유니크)
create table if not exists public.rating_events (
  id bigserial primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  match_id uuid not null references public.matches(id) on delete cascade,
  mode text not null check (mode in ('custom', 'casual', 'ranked')),
  mmr_before int not null,
  mmr_after int not null,
  delta int not null,
  created_at timestamptz not null default now(),
  unique (match_id, profile_id)
);

create index if not exists rating_events_profile_idx on public.rating_events (profile_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 2. 신규 auth.users → profiles 자동 생성 트리거 (닉네임은 이후 앱에서 설정)
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nick text;
begin
  v_nick := nullif(trim(coalesce(new.raw_user_meta_data->>'nickname', '')), '');
  if v_nick is null or char_length(v_nick) < 2 or char_length(v_nick) > 12 then
    v_nick := 'p-' || substr(replace(new.id::text, '-', ''), 1, 6);  -- 8자 기본 닉네임
  end if;
  insert into public.profiles (id, nickname)
  values (new.id, v_nick)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 3. RLS 및 권한
--    - anon/authenticated: 직접 INSERT/UPDATE/DELETE 불가 (쓰기는 게임 서버 service role만)
--    - authenticated: 프로필 공개 필드·리더보드·본인 참가 매치·본인 레이팅 이력만 SELECT
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
alter table public.ratings enable row level security;
alter table public.rating_events enable row level security;

revoke all on public.profiles, public.matches, public.match_players, public.ratings, public.rating_events from anon, authenticated;
grant select on public.profiles, public.matches, public.match_players, public.ratings, public.rating_events to authenticated;
-- 본인 프로필의 표시 필드만 수정 허용 (닉네임/아바타/국가). 랭크·전적은 서버만 수정.
grant update (nickname, avatar_key, country) on public.profiles to authenticated;

-- match_players RLS 자기 참조 재귀를 피하기 위한 SECURITY DEFINER 헬퍼
create or replace function public.is_match_participant(p_match_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.match_players mp
    where mp.match_id = p_match_id and mp.profile_id = auth.uid()
  );
$$;
revoke all on function public.is_match_participant(uuid) from public;
grant execute on function public.is_match_participant(uuid) to authenticated;

-- profiles: 공개 프로필 읽기(탈퇴자 제외), 본인 행 수정
drop policy if exists profiles_select_public on public.profiles;
create policy profiles_select_public
  on public.profiles for select
  to authenticated
  using (deleted_at is null or id = auth.uid());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ratings: 로그인 사용자 공개 읽기 (리더보드/상대 레이팅 표시)
drop policy if exists ratings_select_authenticated on public.ratings;
create policy ratings_select_authenticated
  on public.ratings for select
  to authenticated
  using (true);

-- matches: 참가자만 읽기
drop policy if exists matches_select_participant on public.matches;
create policy matches_select_participant
  on public.matches for select
  to authenticated
  using (public.is_match_participant(id));

-- match_players: 같은 매치의 참가자만 읽기
drop policy if exists match_players_select_participant on public.match_players;
create policy match_players_select_participant
  on public.match_players for select
  to authenticated
  using (public.is_match_participant(match_id));

-- rating_events: 본인 이력만 읽기
drop policy if exists rating_events_select_self on public.rating_events;
create policy rating_events_select_self
  on public.rating_events for select
  to authenticated
  using (profile_id = auth.uid());

-- service role은 RLS를 우회한다 (Supabase 기본). 추가로 함수 실행 권한만 부여.
-- (anon/authenticated는 finalize_match / delete_account를 직접 호출할 수 없다)

-- -----------------------------------------------------------------------------
-- 4. 멱등 Elo 정산 함수
--    게임 서버(service role)가 매치 종료 시 1회 호출한다.
--    - matches.finalized_at 이 이미 있으면 아무것도 바꾸지 않고 already_finalized=true 반환
--    - rating_events(match_id, profile_id) 유니크 + ON CONFLICT DO NOTHING 으로 이중 반영 차단
--    - p_players: [{seat, profile_id, nickname, is_bot, abandoned, mmr_before, mmr_after, mmr_delta}]
--    - p_events : [{profile_id, mmr_before, mmr_after, delta, won}]
-- -----------------------------------------------------------------------------
create or replace function public.finalize_match(
  p_match_id uuid,
  p_mode text,
  p_ruleset_version text,
  p_winner_team smallint,
  p_score_team0 int,
  p_score_team1 int,
  p_rounds_played int,
  p_is_bot_match boolean,
  p_seed_hash text,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_players jsonb,
  p_events jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_finalized_at timestamptz;
  v_player record;
  v_event record;
  v_event_id bigint;
begin
  -- 서버(service role / postgres)만 실행 가능
  if coalesce(auth.role(), '') not in ('service_role') and current_user not in ('postgres', 'service_role') then
    raise exception 'FORBIDDEN: finalize_match는 게임 서버만 호출할 수 있습니다.' using errcode = '42501';
  end if;

  -- 1) 멱등 가드: 동시 호출도 직렬화하기 위해 매치 행 잠금
  select finalized_at into v_finalized_at
  from public.matches
  where id = p_match_id
  for update;

  if found and v_finalized_at is not null then
    return jsonb_build_object(
      'already_finalized', true,
      'match_id', p_match_id,
      'finalized_at', v_finalized_at
    );
  end if;

  -- 2) 매치 확정 (없으면 생성)
  insert into public.matches (
    id, mode, ruleset_version, status, winner_team, score_team0, score_team1,
    rounds_played, is_bot_match, seed_hash, started_at, ended_at, finalized_at
  ) values (
    p_match_id, p_mode, p_ruleset_version, 'completed', p_winner_team, p_score_team0, p_score_team1,
    p_rounds_played, coalesce(p_is_bot_match, false), p_seed_hash, p_started_at, p_ended_at, now()
  )
  on conflict (id) do update set
    status = excluded.status,
    winner_team = excluded.winner_team,
    score_team0 = excluded.score_team0,
    score_team1 = excluded.score_team1,
    rounds_played = excluded.rounds_played,
    is_bot_match = excluded.is_bot_match,
    seed_hash = coalesce(excluded.seed_hash, public.matches.seed_hash),
    started_at = coalesce(public.matches.started_at, excluded.started_at),
    ended_at = excluded.ended_at,
    finalized_at = excluded.finalized_at
  where public.matches.finalized_at is null;

  -- 3) 참가자 기록
  for v_player in
    select * from jsonb_to_recordset(coalesce(p_players, '[]'::jsonb)) as x(
      seat smallint, profile_id uuid, nickname text, is_bot boolean, abandoned boolean,
      mmr_before int, mmr_after int, mmr_delta int
    )
  loop
    insert into public.match_players (
      match_id, seat, profile_id, nickname, is_bot, abandoned, mmr_before, mmr_after, mmr_delta
    ) values (
      p_match_id, v_player.seat, v_player.profile_id, v_player.nickname,
      coalesce(v_player.is_bot, false), coalesce(v_player.abandoned, false),
      v_player.mmr_before, v_player.mmr_after, v_player.mmr_delta
    )
    on conflict (match_id, seat) do update set
      profile_id = excluded.profile_id,
      nickname = excluded.nickname,
      is_bot = excluded.is_bot,
      abandoned = excluded.abandoned,
      mmr_before = excluded.mmr_before,
      mmr_after = excluded.mmr_after,
      mmr_delta = excluded.mmr_delta;
  end loop;

  -- 4) 레이팅 반영 (이력 유니크 충돌 = 이미 반영됨 → 스킵)
  for v_event in
    select * from jsonb_to_recordset(coalesce(p_events, '[]'::jsonb)) as x(
      profile_id uuid, mmr_before int, mmr_after int, delta int, won boolean
    )
  loop
    v_event_id := null;
    insert into public.rating_events (profile_id, match_id, mode, mmr_before, mmr_after, delta)
    values (v_event.profile_id, p_match_id, p_mode, v_event.mmr_before, v_event.mmr_after, v_event.delta)
    on conflict (match_id, profile_id) do nothing
    returning id into v_event_id;

    if v_event_id is not null then
      insert into public.ratings (profile_id, mmr, games_played, wins, peak_mmr, updated_at)
      values (
        v_event.profile_id,
        v_event.mmr_after,
        1,
        case when coalesce(v_event.won, false) then 1 else 0 end,
        greatest(1200, v_event.mmr_after),
        now()
      )
      on conflict (profile_id) do update set
        mmr = excluded.mmr,
        games_played = public.ratings.games_played + 1,
        wins = public.ratings.wins + excluded.wins,
        peak_mmr = greatest(public.ratings.peak_mmr, excluded.mmr),
        updated_at = now();
    end if;
  end loop;

  return jsonb_build_object(
    'already_finalized', false,
    'match_id', p_match_id,
    'finalized_at', (select finalized_at from public.matches where id = p_match_id)
  );
end;
$$;

revoke all on function public.finalize_match(
  uuid, text, text, smallint, int, int, int, boolean, text, timestamptz, timestamptz, jsonb, jsonb
) from public, anon, authenticated;
grant execute on function public.finalize_match(
  uuid, text, text, smallint, int, int, int, boolean, text, timestamptz, timestamptz, jsonb, jsonb
) to service_role;

-- -----------------------------------------------------------------------------
-- 5. 계정 삭제 함수 (스토어 요구사항: 앱 내 계정 삭제 + 웹 요청 경로)
--    - 본인(auth.uid()) 또는 게임 서버/서비스(service_role, postgres)만 실행 가능
--    - 매치 참가 기록은 익명화(profile_id null, 닉네임 '탈퇴한 사용자')하여 전적 무결성 유지
--    - 레이팅/이력/프로필/auth.users 는 즉시 삭제 (profiles → auth.users on delete cascade)
-- -----------------------------------------------------------------------------
create or replace function public.delete_account(p_profile_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid;
begin
  v_uid := coalesce(p_profile_id, auth.uid());
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if v_uid <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
     and coalesce(auth.role(), '') <> 'service_role'
     and current_user not in ('postgres', 'service_role') then
    raise exception 'FORBIDDEN: 다른 사용자의 계정은 삭제할 수 없습니다.' using errcode = '42501';
  end if;

  -- 1) 매치 참가 기록 익명화 (전적 통계의 무결성 유지, 개인 식별 불가)
  update public.match_players
     set profile_id = null,
         nickname = '탈퇴한 사용자'
   where profile_id = v_uid;

  -- 2) 레이팅·이력 삭제
  delete from public.rating_events where profile_id = v_uid;
  delete from public.ratings where profile_id = v_uid;

  -- 3) 프로필 익명화 (이후 auth.users 삭제로 cascade)
  update public.profiles
     set nickname = ('del-' || substr(replace(v_uid::text, '-', ''), 1, 8))::citext,
         avatar_key = null,
         country = null,
         deleted_at = now(),
         updated_at = now()
   where id = v_uid;

  -- 4) Supabase Auth 사용자 삭제 (profiles ON DELETE CASCADE)
  delete from auth.users where id = v_uid;

  return jsonb_build_object('deleted', true, 'profile_id', v_uid, 'deleted_at', now());
end;
$$;

revoke all on function public.delete_account(uuid) from public, anon;
grant execute on function public.delete_account(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. 계정 삭제 체크리스트 (출시 전 확인 — Google Play Data safety / Apple 5.1.1(v))
-- -----------------------------------------------------------------------------
-- [ ] 앱 내 "설정 → 계정 삭제" 버튼 → Supabase RPC delete_account() 호출 + 확인 다이얼로그
-- [ ] 삭제 완료 안내(즉시 삭제/유예 선택 시 유예 기간 명시) 및 클라이언트 세션 토큰 폐기
-- [ ] 웹에서도 계정 삭제를 요청할 수 있는 공개 URL 제공 (앱·스토어 메타데이터·개인정보처리방침에 링크)
-- [ ] 진행 중 매치가 있으면 게임 서버에 통보(탈주 처리) 후 삭제 — 서버는 GameState를 메모리에서만 보관
-- [ ] profiles / ratings / rating_events 즉시 파기, match_players는 익명화(profile_id null, 닉네임 '탈퇴한 사용자')
-- [ ] 현재 유료 결제·확률형 아이템 없음 → 전자상거래법상 거래 기록 보존 대상 없음 (도입 시 재검토)
-- [ ] 삭제 요청·완료 로그는 개인 식별 불가 형태(해시/카운트)로만 보관
-- [ ] 재가입은 새 계정·초기 레이팅(1200)으로 시작함을 안내
-- [ ] Google Play "계정 삭제 URL" / App Store Connect 개인정보 영양 정보·앱 심사 정보에 삭제 경로 기재
-- [ ] 삭제 후 30일 이내 백업(있는 경우)에서도 파기되도록 Supabase 백업 보존 정책 확인
-- -----------------------------------------------------------------------------
