import { StyleSheet, Text, View } from 'react-native';

import type { Seat } from '@trickfour/game-engine';

import { colors, font, radius, spacing } from '../theme';
import { CALL_VISUAL } from '../utils/calls';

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
  /** 선언한 콜 — GRAND(라지티츄) / SMALL(스몰티츄) */
  call?: 'GRAND' | 'SMALL' | null;
  /** 카드를 다 내고 아웃함 */
  finished?: boolean;
  /** 좌우 사이드처럼 좁은 영역용 */
  compact?: boolean;
  isDealer?: boolean;
  /**
   * card: 세로 카드형(기본, 넓은 화면) · bar: 한 줄 가로형 슬림 바(폰 화면의 팀원·내 프로필용).
   * bar에서도 콜 선언은 굵은 강조 테두리 + 글로우 + 가로 콜 칩으로 선명하게 유지한다.
   */
  variant?: 'card' | 'bar';
}

const RELATION_LABEL: Record<SeatBadgeProps['relation'], string> = {
  self: '나',
  partner: '팀원',
  opponent: '상대',
};

/** 좌석 배지 — 이름 · 관계(나/팀원/상대) · 남은 카드 수 · 콜 선언(라지티츄/스몰티츄)/연결/봇 대리 상태 */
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
  variant = 'card',
}: SeatBadgeProps) {
  const accent =
    relation === 'self' ? colors.self : relation === 'partner' ? colors.ally : colors.rival;
  const surface =
    relation === 'self' ? colors.selfSurface : relation === 'partner' ? colors.allySurface : colors.rivalSurface;

  const callVisual = call ? CALL_VISUAL[call] : null;

  const badges: { text: string; color: string; bg: string }[] = [];
  if (isTurn) badges.push({ text: '차례', color: '#06231A', bg: colors.accent });
  if (isBot) badges.push({ text: 'AI', color: colors.text, bg: colors.surfaceHigh });
  if (botControlled && !isBot) badges.push({ text: '봇 대리', color: '#2A1505', bg: colors.warning });
  if (!connected && !isBot) badges.push({ text: '연결 끊김', color: colors.text, bg: colors.danger });
  if (abandoned) badges.push({ text: '탈주', color: colors.text, bg: colors.danger });
  if (finished) badges.push({ text: '아웃', color: '#06231A', bg: colors.accentSoft });
  if (isDealer) badges.push({ text: '딜러', color: colors.textMuted, bg: colors.surfaceHigh });

  const accessibilityBits = [
    `좌석 ${seat + 1}`,
    `${RELATION_LABEL[relation]} ${nickname}`,
    `남은 카드 ${handCount}장`,
    ...(callVisual ? [`${callVisual.label} 선언`] : []),
    ...badges.map((b) => b.text),
  ];

  if (variant === 'bar') {
    return (
      <View
        accessible
        accessibilityLabel={accessibilityBits.join(', ')}
        style={[
          styles.bar,
          {
            borderColor: isTurn ? colors.gold : accent,
            backgroundColor: isTurn ? colors.surfaceHigh : surface,
            borderWidth: isTurn ? 2 : 1,
          },
          // 콜 선언은 차례 표시보다 우선해 테두리·배경·글로우로 강하게 강조한다
          callVisual && {
            borderColor: callVisual.border,
            backgroundColor: callVisual.surface,
            borderWidth: 3,
            shadowColor: callVisual.glow,
            shadowOpacity: 0.9,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 0 },
            elevation: 6,
          },
          callVisual && styles.barCalled,
        ]}
      >
        <View style={[styles.relationPill, { backgroundColor: accent }]}>
          <Text style={styles.relationText}>{RELATION_LABEL[relation]}</Text>
        </View>
        <Text style={styles.barNickname} numberOfLines={1}>
          {nickname}
        </Text>
        {callVisual ? (
          <View
            style={[
              styles.barCallChip,
              { backgroundColor: callVisual.badgeBg, borderColor: callVisual.glow },
            ]}
          >
            <Text style={[styles.barCallText, { color: callVisual.badgeText }]} numberOfLines={1}>
              {callVisual.badge}
            </Text>
          </View>
        ) : null}
        <View style={styles.cardCountChip}>
          <Text style={styles.cardCountText}>패 {handCount}</Text>
        </View>
        {badges.map((badge) => (
          <View key={badge.text} style={[styles.badge, { backgroundColor: badge.bg }]}>
            <Text style={[styles.badgeText, { color: badge.color }]}>{badge.text}</Text>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View
      accessible
      accessibilityLabel={accessibilityBits.join(', ')}
      style={[
        styles.base,
        compact && styles.compact,
        {
          borderColor: isTurn ? colors.gold : accent,
          backgroundColor: isTurn ? colors.surfaceHigh : surface,
          borderWidth: isTurn ? 2 : 1,
        },
        // 콜 선언은 차례 표시보다 우선해 테두리·배경·글로우로 강하게 강조한다
        callVisual && {
          borderColor: callVisual.border,
          backgroundColor: callVisual.surface,
          borderWidth: 3,
          shadowColor: callVisual.glow,
          shadowOpacity: 0.9,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 0 },
          elevation: 8,
        },
        callVisual && compact && styles.compactCalled,
      ]}
    >
      {callVisual ? (
        <View
          style={[
            styles.callBanner,
            compact && styles.callBannerCompact,
            { backgroundColor: callVisual.badgeBg, borderColor: callVisual.glow },
          ]}
        >
          <Text
            style={[
              styles.callBannerText,
              compact && styles.callBannerTextCompact,
              { color: callVisual.badgeText },
            ]}
            numberOfLines={1}
          >
            {callVisual.badge}
          </Text>
        </View>
      ) : null}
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
    width: 84,
    minWidth: 84,
    maxWidth: 84,
    paddingHorizontal: spacing.xs + 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  compactCalled: {
    paddingHorizontal: 2,
  },
  callBanner: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 2,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 3,
  },
  callBannerCompact: {
    paddingHorizontal: 1,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  callBannerText: {
    fontSize: font.sm,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
  callBannerTextCompact: {
    fontSize: 10,
    letterSpacing: -0.2,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    minHeight: 30,
    overflow: 'hidden',
  },
  barCalled: {
    paddingHorizontal: spacing.xs + 2,
  },
  barNickname: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
    flexShrink: 1,
  },
  barCallChip: {
    borderRadius: radius.pill,
    borderWidth: 2,
    paddingHorizontal: 6,
    paddingVertical: 1,
    flexShrink: 0,
  },
  barCallText: {
    fontSize: font.xs,
    fontWeight: '900',
    letterSpacing: 0.1,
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
