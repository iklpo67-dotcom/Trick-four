import { StyleSheet, Text, View } from 'react-native';

import type { Seat } from '@trickfour/game-engine';

import { colors, font, radius, spacing } from '../theme';

export interface SeatBadgeProps {
  seat: Seat;
  nickname: string;
  relation: 'self' | 'partner' | 'opponent';
  handCount: number;
  isTurn: boolean;
  isBot?: boolean;
  connected?: boolean;
  botControlled?: boolean;
  abandoned?: boolean;
  call?: 'GRAND' | 'SMALL' | null;
  /** 카드를 다 내고 아웃함 */
  finished?: boolean;
  /** 좌우 사이드처럼 좁은 영역용 */
  compact?: boolean;
  isDealer?: boolean;
}

const RELATION_LABEL: Record<SeatBadgeProps['relation'], string> = {
  self: '나',
  partner: '팀원',
  opponent: '상대',
};

/** 좌석 배지 — 이름 · 관계(나/팀원/상대) · 남은 카드 수 · 콜/연결/봇 대리 상태 */
export function SeatBadge({
  seat,
  nickname,
  relation,
  handCount,
  isTurn,
  isBot = false,
  connected = true,
  botControlled = false,
  abandoned = false,
  call = null,
  finished = false,
  compact = false,
  isDealer = false,
}: SeatBadgeProps) {
  const accent =
    relation === 'self' ? colors.self : relation === 'partner' ? colors.ally : colors.rival;
  const surface =
    relation === 'self' ? colors.selfSurface : relation === 'partner' ? colors.allySurface : colors.rivalSurface;

  const badges: { text: string; color: string; bg: string }[] = [];
  if (isTurn) badges.push({ text: '차례', color: '#06231A', bg: colors.accent });
  if (call === 'GRAND') badges.push({ text: '그랜드', color: '#2A1E05', bg: colors.gold });
  if (call === 'SMALL') badges.push({ text: '스몰', color: '#06231A', bg: colors.info });
  if (isBot) badges.push({ text: 'AI', color: colors.text, bg: colors.surfaceHigh });
  if (botControlled && !isBot) badges.push({ text: '봇 대리', color: '#2A1505', bg: colors.warning });
  if (!connected && !isBot) badges.push({ text: '연결 끊김', color: colors.text, bg: colors.danger });
  if (abandoned) badges.push({ text: '탈주', color: colors.text, bg: colors.danger });
  if (finished) badges.push({ text: '아웃', color: '#06231A', bg: colors.accentSoft });
  if (isDealer) badges.push({ text: '딜러', color: colors.textMuted, bg: colors.surfaceHigh });

  return (
    <View
      accessible
      accessibilityLabel={`좌석 ${seat + 1}, ${RELATION_LABEL[relation]} ${nickname}, 남은 카드 ${handCount}장${badges.length > 0 ? `, ${badges.map((b) => b.text).join(', ')}` : ''}`}
      style={[
        styles.base,
        compact && styles.compact,
        {
          borderColor: isTurn ? colors.gold : accent,
          backgroundColor: isTurn ? colors.surfaceHigh : surface,
          borderWidth: isTurn ? 2 : 1,
        },
      ]}
    >
      <View style={[styles.headRow, compact && styles.headRowCompact]}>
        <View style={[styles.relationPill, { backgroundColor: accent }]}>
          <Text style={styles.relationText}>{RELATION_LABEL[relation]}</Text>
        </View>
        {!compact ? (
          <Text style={styles.nickname} numberOfLines={1}>
            {nickname}
          </Text>
        ) : null}
      </View>
      {compact ? (
        <Text style={styles.nicknameCompact} numberOfLines={1}>
          {nickname}
        </Text>
      ) : null}
      <View style={[styles.metaRow, compact && styles.metaRowCompact]}>
        <View style={styles.cardCountChip}>
          <Text style={styles.cardCountText}>패 {handCount}</Text>
        </View>
      </View>
      {badges.length > 0 ? (
        <View style={[styles.badgeRow, compact && styles.badgeRowCompact]}>
          {badges.map((badge) => (
            <View key={badge.text} style={[styles.badge, { backgroundColor: badge.bg }]}>
              <Text style={[styles.badgeText, { color: badge.color }]}>{badge.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.lg,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
    minWidth: 110,
    maxWidth: 190,
    gap: 4,
  },
  compact: {
    width: 78,
    minWidth: 78,
    maxWidth: 78,
    paddingHorizontal: spacing.xs + 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  headRowCompact: {
    justifyContent: 'center',
  },
  relationPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  relationText: {
    color: '#08130F',
    fontSize: font.xxs,
    fontWeight: '900',
  },
  nickname: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
    flexShrink: 1,
  },
  nicknameCompact: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
    textAlign: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  metaRowCompact: {
    justifyContent: 'center',
  },
  cardCountChip: {
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  cardCountText: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
  },
  badgeRowCompact: {
    justifyContent: 'center',
  },
  badge: {
    borderRadius: radius.sm,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeText: {
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
});
