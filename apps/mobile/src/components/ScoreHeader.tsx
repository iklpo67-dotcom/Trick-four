import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import type { PlayerView, Team } from '@trickfour/game-engine';

import { colors, font, radius, spacing } from '../theme';
import { Button } from './Button';

export interface ScoreHeaderProps {
  view: PlayerView;
  /** 모드 라벨 (예: 랭크전 · 친선 방 · 오프라인 연습) */
  title: string;
  onLeave: () => void;
  leaveLabel?: string;
  connectionLabel?: string;
  connectionTone?: 'ok' | 'warn' | 'muted';
}

/** 상단 점수판 — 우리 팀 vs 상대 팀, 라운드/트릭, 목표 점수, 나가기 버튼 */
export function ScoreHeader({
  view,
  title,
  onLeave,
  leaveLabel = '나가기',
  connectionLabel,
  connectionTone = 'muted',
}: ScoreHeaderProps) {
  const { width } = useWindowDimensions();
  // 폰 폭에서는 점수판 높이를 줄여 중앙 플레이 영역을 확보한다
  const compact = width > 0 && width < 520;
  const ourTeam = (view.you % 2) as Team;
  const ourScore = view.scores[ourTeam];
  const theirScore = view.scores[((ourTeam + 1) % 2) as Team];
  const connectionColor =
    connectionTone === 'ok' ? colors.accent : connectionTone === 'warn' ? colors.warning : colors.textDim;

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <View style={styles.topRow}>
        <View style={styles.titleBox}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.subtitle}>
            라운드 {view.roundNumber} · 트릭 {view.trickNumber} · 목표 {view.targetScore}점
          </Text>
        </View>
        <Button label={leaveLabel} variant="ghost" small onPress={onLeave} />
      </View>

      <View style={styles.scoreRow}>
        <View
          style={[
            styles.scoreCell,
            compact && styles.scoreCellCompact,
            { borderColor: colors.ally, backgroundColor: colors.allySurface },
          ]}
        >
          <Text style={[styles.teamLabel, { color: colors.ally }]}>우리 팀</Text>
          <Text style={[styles.scoreValue, compact && styles.scoreValueCompact]}>{ourScore}</Text>
        </View>
        <View style={styles.vsBox}>
          <Text style={styles.vs}>VS</Text>
          {connectionLabel ? (
            <View style={styles.connRow}>
              <View style={[styles.connDot, { backgroundColor: connectionColor }]} />
              <Text style={[styles.connText, { color: connectionColor }]} numberOfLines={1}>
                {connectionLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <View
          style={[
            styles.scoreCell,
            compact && styles.scoreCellCompact,
            { borderColor: colors.rival, backgroundColor: colors.rivalSurface },
          ]}
        >
          <Text style={[styles.teamLabel, { color: colors.rival }]}>상대 팀</Text>
          <Text style={[styles.scoreValue, compact && styles.scoreValueCompact]}>{theirScore}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    backgroundColor: colors.bgDeep,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSoft,
    gap: spacing.xs + 2,
  },
  wrapCompact: {
    paddingTop: 6,
    paddingBottom: 3,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleBox: {
    flex: 1,
  },
  title: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: font.xs,
    marginTop: 1,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
  },
  scoreCell: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
  },
  scoreCellCompact: {
    paddingVertical: 3,
  },
  teamLabel: {
    fontSize: font.xxs,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  scoreValue: {
    color: colors.text,
    fontSize: font.xxl,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  scoreValueCompact: {
    fontSize: 22,
    lineHeight: 26,
  },
  vsBox: {
    width: 86,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  vs: {
    color: colors.textDim,
    fontSize: font.sm,
    fontWeight: '900',
  },
  connRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 86,
  },
  connDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  connText: {
    fontSize: font.xxs - 1,
    fontWeight: '700',
    flexShrink: 1,
  },
});
