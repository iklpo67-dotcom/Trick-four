import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';
import { formatElapsed } from '../utils/format';

/** 랜덤 매칭 대기 화면 — 대기 순서(position) · 경과 시간 · AI 봇 충원 옵션 · 취소 */
export function MatchmakingScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const queue = state.queue;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  if (!queue) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + spacing.xl }]}>
        <Text style={styles.title}>매칭 대기 중이 아닙니다</Text>
        <Text style={styles.subtitle}>매칭이 취소되었거나 이미 시작되었습니다.</Text>
        <View style={styles.centerButton}>
          <Button label="홈으로 돌아가기" onPress={() => appController.navigate('home')} />
        </View>
      </View>
    );
  }

  const isRanked = queue.mode === 'ranked';
  const elapsed = formatElapsed(now - queue.startedAt);
  const connectionNote =
    state.connection === 'connected'
      ? '온라인 연결됨'
      : state.connection === 'reconnecting'
        ? '연결 끊김 — 자동 재접속 중 (30초까지 대기 유지)'
        : '서버 연결을 확인하는 중…';

  return (
    <View style={[styles.root, { paddingTop: insets.top + spacing.lg }]}>
      <View style={styles.header}>
        <View style={[styles.modeBadge, { backgroundColor: isRanked ? colors.selfSurface : colors.allySurface, borderColor: isRanked ? colors.gold : colors.ally }]}>
          <Text style={[styles.modeBadgeText, { color: isRanked ? colors.goldSoft : colors.ally }]}>
            {isRanked ? '🏆 랭크 랜덤 매칭' : '🎲 일반 랜덤 매칭'}
          </Text>
        </View>
        <Text style={styles.title}>상대를 찾는 중…</Text>
        <Text style={styles.subtitle}>{connectionNote}</Text>
      </View>

      <View style={styles.statsCard}>
        <View style={styles.statCell}>
          <Text style={styles.statLabel}>대기 순서</Text>
          <Text style={styles.statValue}>{queue.position > 0 ? `${queue.position}번째` : '배정 중'}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.statCell}>
          <Text style={styles.statLabel}>경과 시간</Text>
          <Text style={styles.statValue}>{elapsed}</Text>
        </View>
      </View>

      <View style={styles.optionCard}>
        <View style={styles.optionRow}>
          <View style={styles.optionTextBox}>
            <Text style={styles.optionTitle}>AI 봇 충원 허용</Text>
            <Text style={styles.optionDesc}>
              {isRanked
                ? '60초 넘게 기다리면 사람 2~3명 + AI 봇으로 시작합니다. 랭크 변동은 50%만 반영돼요. (기본 꺼짐)'
                : '20초 넘게 기다리면 남은 자리를 AI 봇으로 채워 바로 시작합니다. (기본 켜짐)'}
            </Text>
          </View>
          <Button
            label={queue.allowBotFill ? '켜짐' : '꺼짐'}
            variant={queue.allowBotFill ? 'primary' : 'secondary'}
            small
            onPress={() => appController.changeQueueBotFill(!queue.allowBotFill)}
            accessibilityHint="AI 봇 충원 옵션을 전환합니다"
          />
        </View>
        <Text style={styles.optionNote}>
          옵션을 바꾸면 대기열에 다시 등록됩니다. 연결이 끊겨도 30초까지는 대기가 유지됩니다.
        </Text>
      </View>

      <View style={styles.tipsCard}>
        <Text style={styles.tipsTitle}>💡 알아두세요</Text>
        <Text style={styles.tipsText}>• 랭크전은 MMR이 비슷한 참가자를 점점 넓은 폭으로 찾습니다.</Text>
        <Text style={styles.tipsText}>• 매칭 성사 시 같은 토큰으로 자동으로 게임 테이블에 입장합니다.</Text>
        <Text style={styles.tipsText}>• 4명이 모이지 않아도 봇 충원 옵션을 켜면 바로 시작할 수 있어요.</Text>
      </View>

      <View style={styles.footer}>
        <Button label="대기 취소" variant="danger" onPress={() => appController.cancelQueue()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.lg,
  },
  header: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  modeBadge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginBottom: spacing.sm,
  },
  modeBadgeText: {
    fontSize: font.sm,
    fontWeight: '900',
  },
  title: {
    color: colors.text,
    fontSize: font.xxl,
    fontWeight: '900',
    textAlign: 'center',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: font.sm,
    textAlign: 'center',
  },
  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingVertical: spacing.lg,
    marginTop: spacing.xl,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  statLabel: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
  },
  statValue: {
    color: colors.goldSoft,
    fontSize: font.xl,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  divider: {
    width: 1,
    height: 38,
    backgroundColor: colors.borderSoft,
  },
  optionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginTop: spacing.md,
    gap: spacing.xs,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  optionTextBox: {
    flex: 1,
    gap: 3,
  },
  optionTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
  },
  optionDesc: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  optionNote: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 16,
    marginTop: spacing.xs,
  },
  tipsCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.md,
    gap: 4,
  },
  tipsTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginBottom: 2,
  },
  tipsText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  footer: {
    marginTop: 'auto',
    paddingBottom: spacing.xl,
  },
  centerButton: {
    marginTop: spacing.xl,
    alignItems: 'center',
  },
});
