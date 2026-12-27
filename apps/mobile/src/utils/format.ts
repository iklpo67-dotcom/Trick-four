/** 표시용 포맷 유틸 (순수 함수 — 단위 테스트 대상) */

export interface TierInfo {
  key: 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'master';
  label: string;
  color: string;
  /** 이 티어의 최소 MMR (포함) */
  min: number;
  /** 다음 티어 최소 MMR (최고 티어는 null) */
  next: number | null;
}

export const TIERS: readonly TierInfo[] = [
  { key: 'bronze', label: '브론즈', color: '#CD7F32', min: 0, next: 1100 },
  { key: 'silver', label: '실버', color: '#C0C0C0', min: 1100, next: 1250 },
  { key: 'gold', label: '골드', color: '#F2C14E', min: 1250, next: 1400 },
  { key: 'platinum', label: '플래티넘', color: '#7DD3FC', min: 1400, next: 1600 },
  { key: 'diamond', label: '다이아', color: '#A78BFA', min: 1600, next: 1800 },
  { key: 'master', label: '마스터', color: '#F472B6', min: 1800, next: null },
];

/** MMR → 티어 (초기 1200 = 실버) */
export function tierForMmr(mmr: number): TierInfo {
  let current = TIERS[0]!;
  for (const tier of TIERS) {
    if (mmr >= tier.min) current = tier;
    else break;
  }
  return current;
}

/** 현재 티어 내 진행도 0..1 (최고 티어는 1) */
export function tierProgress(mmr: number): number {
  const tier = tierForMmr(mmr);
  if (tier.next === null) return 1;
  const span = tier.next - tier.min;
  if (span <= 0) return 1;
  const value = (mmr - tier.min) / span;
  return Math.max(0, Math.min(1, value));
}

/** 남은 밀리초 → "M:SS" (음수는 0:00) */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** 경과 시간(ms) → "12초" / "1분 05초" */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}초`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}분 ${String(seconds).padStart(2, '0')}초`;
}

/** 승률 표시 ("0%" ~ "100%") */
export function winRateLabel(gamesPlayed: number, wins: number): string {
  if (gamesPlayed <= 0) return '—';
  const pct = (wins / gamesPlayed) * 100;
  return `${Math.round(pct)}%`;
}

/** 긴 ID를 짧게 (앞 6자리 … 끝 4자리) */
export function shortId(id: string, head = 6, tail = 4): string {
  if (id.length <= head + tail + 1) return id;
  return `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/**
 * 리더보드 행의 표시 이름 — 서버가 준 nickname이 있으면 그것을, 없으면 profileId 축약을 보여준다.
 * (로컬 저장소·구버전 서버처럼 닉네임이 없는 응답의 fallback)
 */
export function leaderboardDisplayName(row: { profileId: string; nickname?: string | null }): string {
  const nickname = typeof row.nickname === 'string' ? row.nickname.trim() : '';
  return nickname.length > 0 ? nickname : shortId(row.profileId, 8, 4);
}

/** 팀 라벨 (시청자 기준) */
export function teamRelation(youSeat: number, seat: number): 'self' | 'partner' | 'opponent' {
  if (seat === youSeat) return 'self';
  if (seat % 2 === youSeat % 2) return 'partner';
  return 'opponent';
}

/** 우호적 표시 이름: "나" / "팀원" / "상대" */
export function seatRelationLabel(youSeat: number, seat: number): string {
  const relation = teamRelation(youSeat, seat);
  if (relation === 'self') return '나';
  if (relation === 'partner') return '팀원';
  return '상대';
}
