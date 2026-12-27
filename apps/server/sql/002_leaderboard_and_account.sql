-- =============================================================================
-- 트릭포 (TrickFour) — Supabase PostgreSQL 4단계 보강 마이그레이션
-- apps/server/sql/002_leaderboard_and_account.sql
--
-- 001_init.sql 적용 후 이어서 실행한다 (재실행 안전: if not exists / or replace).
--
-- 포함 내용
--   1. 리더보드 조회 RPC get_leaderboard(p_limit) — ratings + profiles 조인, 닉네임 포함
--   2. 리더보드/계정 조회용 보조 인덱스
--   3. RLS 검증 주석 (권한·정책 확인용 SQL과 기대 결과)
--
-- 적용 방법
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/001_init.sql
--   psql "$SUPABASE_DB_URL" -f apps/server/sql/002_leaderboard_and_account.sql
--   (또는 Supabase Dashboard → SQL Editor 에 001 → 002 순서로 붙여넣고 실행)
--
-- 게임 서버(@trickfour/server)는 SUPABASE_SERVICE_ROLE_KEY로 REST/RPC를 호출한다.
--   · 매치 정산      → POST /rest/v1/rpc/finalize_match   (001_init.sql)
--   · 리더보드 조회  → POST /rest/v1/rpc/get_leaderboard  (이 파일)
--   · 계정 삭제      → POST /rest/v1/rpc/delete_account   (001_init.sql)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 리더보드 RPC — 닉네임 포함 (GET /leaderboard 응답의 nickname 필드)
--    · 탈퇴(deleted_at is not null) 프로필은 제외
--    · 정렬: MMR 내림차순 → 승수 내림차순 → profile_id 오름차순 (서버 인메모리 저장소와 동일)
--    · p_limit 은 1~100 으로 보정한다 (기본 20)
--    · SECURITY DEFINER + 고정 search_path: anon/authenticated 에게도 공개 필드(닉네임·MMR·전적)만
--      노출하기 위해 ratings/profiles 의 RLS 를 우회하되 SELECT 결과는 아래 6개 열로 제한한다.
-- -----------------------------------------------------------------------------
create or replace function public.get_leaderboard(p_limit int default 20)
returns table (
  profile_id uuid,
  nickname text,
  mmr int,
  games_played int,
  wins int,
  peak_mmr int
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id as profile_id,
         p.nickname::text as nickname,
         r.mmr as mmr,
         r.games_played as games_played,
         r.wins as wins,
         r.peak_mmr as peak_mmr
  from public.ratings r
  join public.profiles p on p.id = r.profile_id
  where p.deleted_at is null
  order by r.mmr desc, r.wins desc, r.profile_id asc
  limit greatest(1, least(100, coalesce(p_limit, 20)));
$$;

comment on function public.get_leaderboard(int) is
  '트릭포 리더보드 상위 N명 (닉네임 포함, 탈퇴자 제외). 게임 서버(service_role)와 로그인 클라이언트가 조회한다.';

revoke all on function public.get_leaderboard(int) from public;
grant execute on function public.get_leaderboard(int) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. 보조 인덱스
--    · ratings_leaderboard_idx : get_leaderboard 의 ORDER BY (mmr desc, wins desc, profile_id) 커버
--    · profiles_active_idx     : 탈퇴자 제외(부분 인덱스) 프로필 조회 보조
--    · match_players_abandoned_idx : 부정행위/탈주 관리·통계용 (탈주 기록만)
-- -----------------------------------------------------------------------------
create index if not exists ratings_leaderboard_idx
  on public.ratings (mmr desc, wins desc, profile_id);

create index if not exists profiles_active_idx
  on public.profiles (id)
  where deleted_at is null;

create index if not exists match_players_abandoned_idx
  on public.match_players (profile_id, match_id)
  where abandoned = true;

-- -----------------------------------------------------------------------------
-- 3. RLS 검증 주석 (배포 후 Supabase SQL Editor에서 아래 쿼리로 확인)
-- -----------------------------------------------------------------------------
-- [3.1] 5개 테이블 모두 RLS 활성화 (rowsecurity = true 기대)
--   select relname, relrowsecurity
--   from pg_class
--   where relnamespace = 'public'::regnamespace
--     and relname in ('profiles','matches','match_players','ratings','rating_events')
--   order by relname;
--
-- [3.2] anon/authenticated 의 직접 쓰기 권한이 없어야 한다 (0행 기대)
--   select table_name, privilege_type
--   from information_schema.role_table_grants
--   where table_schema = 'public'
--     and grantee in ('anon','authenticated')
--     and privilege_type in ('INSERT','UPDATE','DELETE')
--     and table_name in ('profiles','matches','match_players','ratings','rating_events');
--   -- 기대: 0행. (profiles 의 컬럼 단위 UPDATE(nickname, avatar_key, country) 권한은 허용)
--
-- [3.3] anon 으로 직접 INSERT 시도 → RLS/권한 오류로 거부되어야 한다
--   set local role anon;
--   insert into public.ratings (profile_id, mmr) values (gen_random_uuid(), 9999);
--   -- 기대: ERROR: permission denied for table ratings
--   reset role;
--
-- [3.4] authenticated(일반 로그인 사용자)로 타인 레이팅 INSERT/UPDATE → 정책 없음으로 거부
--   -- (RLS enabled + 쓰기 정책 없음 = 0행/오류). service_role 만 쓰기 가능.
--
-- [3.5] get_leaderboard 는 anon/authenticated/service_role 모두 실행 가능, 결과는 6개 공개 열만
--   select * from public.get_leaderboard(20);
--
-- [3.6] finalize_match / delete_account 는 service_role 전용 (authenticated 실행 시 예외 기대)
--   select has_function_privilege('authenticated', 'public.finalize_match(uuid,text,text,smallint,int,int,int,boolean,text,timestamptz,timestamptz,jsonb,jsonb)', 'EXECUTE');
--   -- 기대: false
--   select has_function_privilege('authenticated', 'public.delete_account(uuid)', 'EXECUTE');
--   -- 기대: true (본인 계정만 auth.uid() 가드로 삭제)
--
-- [3.7] 프로필 비공개 열 확인: profiles 에는 이메일/비밀번호 같은 auth 전용 정보가 없어야 한다
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'profiles' order by ordinal_position;
--   -- 기대: id, nickname, avatar_key, country, created_at, updated_at, deleted_at
--
-- [3.8] 계정 삭제 후 확인 (DELETE /account → delete_account RPC)
--   select count(*) from public.ratings where profile_id = '<삭제한 uuid>';      -- 0
--   select count(*) from public.rating_events where profile_id = '<삭제한 uuid>'; -- 0
--   select count(*) from public.profiles where id = '<삭제한 uuid>';              -- 0
--   select count(*) from public.match_players
--   where nickname = '탈퇴한 사용자' and profile_id is null;                      -- 익명화된 행 수
-- -----------------------------------------------------------------------------
