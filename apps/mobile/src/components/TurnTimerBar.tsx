import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, font, radius, spacing } from '../theme';
import { formatDuration } from '../utils/format';

export interface TurnTimerBarProps {
  deadlineEpochMs: number;
  /** 진행 바 기준 전체 시간 (ms) */
  totalMs: number;
  label: string;
}

/** 턴/결정 제한 시간 카운트다운 바 (서버 시계 기준 deadlineEpochMs 표시 전용) */
export function TurnTimerBar({ deadlineEpochMs, totalMs, label }: TurnTimerBarProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [deadlineEpochMs]);

  const remaining = Math.max(0, deadlineEpochMs - now);
  const ratio = totalMs > 0 ? Math.max(0, Math.min(1, remaining / totalMs)) : 0;
  const urgent = remaining <= 5000;
  const width = `${Math.round(ratio * 100)}%` as `${number}%`;

  return (
    <View
      accessible
      accessibilityLabel={`${label}, 남은 시간 ${remaining > 0 ? formatDuration(remaining) : '없음'}`}
      style={styles.wrap}
    >
      <View style={styles.row}>
        <Text style={styles.label} numberOfLines={1}>
          ⏱ {label}
        </Text>
        <Text style={[styles.time, urgent && styles.timeUrgent]}>
          {remaining > 0 ? formatDuration(remaining) : '시간 초과'}
        </Text>
      </View>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width, backgroundColor: urgent ? colors.danger : colors.accent },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    gap: 3,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
    flexShrink: 1,
  },
  time: {
    color: colors.accentSoft,
    fontSize: font.sm,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  timeUrgent: {
    color: colors.danger,
  },
  track: {
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHigh,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
});
