import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { Button } from '../components/Button';
import { hasServerUrl } from '../net/config';
import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';
import { leaderboardDisplayName, shortId, tierForMmr, winRateLabel } from '../utils/format';

/** 랭킹 · 전적 — GET /leaderboard 연동 + 내 로컬 전적 + 빈 상태/오프라인 안내 */
export function RankingScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const board = state.leaderboard;
  const { profile } = state;

  useEffect(() => {
    if (board.status === 'idle') void appController.loadLeaderboard();
  }, [board.status]);

  const tier = tierForMmr(profile.mmr);
  const serverConfigured = hasServerUrl(state.settings.serverUrl);

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>랭킹 · 전적</Text>
        <Text style={styles.subtitle}>
          {serverConfigured ? `서버 주소: ${state.settings.serverUrl}` : '서버 미설정 — 오프라인 연습만 가능'} · 전체 리더보드는
          랭크전 Elo 기준 상위 20명입니다. 닉네임이 없는 응답은 플레이어 ID 축약으로 표시합니다.
        </Text>

        {/* 내 전적 */}
        <View style={styles.myCard}>
          <View style={styles.myHead}>
            <View style={[styles.tierBadge, { borderColor: tier.color }]}>
              <View style={[styles.tierDot, { backgroundColor: tier.color }]} />
              <Text style={[styles.tierText, { color: tier.color }]}>{tier.label}</Text>
            </View>
            <Text style={styles.myName} numberOfLines={1}>
              {state.user?.nickname ?? '게스트'}
            </Text>
            <Text style={styles.myMmr}>{profile.mmr} MMR</Text>
          </View>
          <View style={styles.statRow}>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{profile.gamesPlayed}</Text>
              <Text style={styles.statLabel}>랭크 판수</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{profile.wins}</Text>
              <Text style={styles.statLabel}>승리</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{winRateLabel(profile.gamesPlayed, profile.wins)}</Text>
              <Text style={styles.statLabel}>승률</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{profile.peakMmr}</Text>
              <Text style={styles.statLabel}>최고 MMR</Text>
            </View>
          </View>
          <Text style={styles.note}>
            내 전적은 이 기기에 저장된 랭크전 정산 기록입니다. (Supabase 실연결 시 서버 계정 전적과 동기화)
          </Text>
        </View>

        {/* 리더보드 */}
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>서버 리더보드</Text>
          <Button label="새로고침" variant="ghost" small onPress={() => void appController.loadLeaderboard()} />
        </View>

        {board.status === 'loading' ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.gold} />
            <Text style={styles.centerText}>리더보드를 불러오는 중…</Text>
          </View>
        ) : board.status === 'error' ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>
              {serverConfigured ? '📡 리더보드를 불러올 수 없습니다' : '🌐 온라인 랭킹은 서버 연결 후 이용'}
            </Text>
            <Text style={styles.emptyText}>{board.error}</Text>
            <Text style={styles.emptyText}>
              {serverConfigured
                ? '서버가 실행 중인지 확인하고, 설정 화면에서 서버 주소를 점검해 주세요. 오프라인 연습은 서버 없이도 플레이할 수 있습니다.'
                : '설정 → 서버 주소에 게임 서버 주소를 입력하면 리더보드가 열립니다. “혼자 연습(AI 3명)”은 지금도 바로 플레이할 수 있어요.'}
            </Text>
            {serverConfigured ? (
              <Button label="다시 시도" variant="secondary" small onPress={() => void appController.loadLeaderboard()} />
            ) : null}
          </View>
        ) : board.status === 'ready' && board.rows.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>🏆 아직 랭크 기록이 없습니다</Text>
            <Text style={styles.emptyText}>
              첫 랭크전을 완료하면 Elo가 반영되고 여기에 순위가 나타납니다. 일반전·친선 방·AI 연습은 MMR에
              반영되지 않습니다.
            </Text>
          </View>
        ) : board.status === 'ready' ? (
          <View style={styles.table}>
            <View style={styles.tableHeadRow}>
              <Text style={[styles.tableHead, styles.colRank]}>#</Text>
              <Text style={[styles.tableHead, styles.colName]}>플레이어</Text>
              <Text style={[styles.tableHead, styles.colNum]}>MMR</Text>
              <Text style={[styles.tableHead, styles.colNum]}>전적</Text>
              <Text style={[styles.tableHead, styles.colNum]}>승률</Text>
            </View>
            {board.rows.map((row, index) => {
              const rowTier = tierForMmr(row.mmr);
              return (
                <View
                  key={row.profileId}
                  style={[styles.tableRow, index === 0 && { borderColor: colors.goldDeep }]}
                >
                  <Text style={[styles.cell, styles.colRank, index < 3 && { color: colors.gold, fontWeight: '900' }]}>
                    {index + 1}
                  </Text>
                  <View style={styles.colName}>
                    <Text style={styles.cellName} numberOfLines={1}>
                      {leaderboardDisplayName(row)}
                    </Text>
                    {row.nickname ? (
                      <Text style={styles.cellId} numberOfLines={1}>
                        {shortId(row.profileId, 8, 4)}
                      </Text>
                    ) : null}
                    <Text style={[styles.cellTier, { color: rowTier.color }]}>{rowTier.label}</Text>
                  </View>
                  <Text style={[styles.cell, styles.colNum, { fontWeight: '900' }]}>{row.mmr}</Text>
                  <Text style={[styles.cell, styles.colNum]}>
                    {row.wins}/{row.gamesPlayed}
                  </Text>
                  <Text style={[styles.cell, styles.colNum]}>{winRateLabel(row.gamesPlayed, row.wins)}</Text>
                </View>
              );
            })}
            {board.updatedAt ? (
              <Text style={styles.updatedAt}>
                마지막 갱신: {new Date(board.updatedAt).toLocaleTimeString('ko-KR')}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.centerBox}>
            <Text style={styles.centerText}>아래 “새로고침”을 눌러 리더보드를 불러오세요.</Text>
          </View>
        )}
      </ScrollView>
      <BottomNav active="ranking" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    color: colors.goldSoft,
    fontSize: font.xl,
    fontWeight: '900',
  },
  subtitle: {
    color: colors.textDim,
    fontSize: font.xxs,
    marginTop: 2,
    marginBottom: spacing.md,
    lineHeight: 16,
  },
  myCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    gap: spacing.sm,
  },
  myHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  tierBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  tierDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  tierText: {
    fontSize: font.xs,
    fontWeight: '900',
  },
  myName: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
    flexShrink: 1,
    flex: 1,
  },
  myMmr: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
  },
  statRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  statCell: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingVertical: spacing.xs + 2,
    alignItems: 'center',
  },
  statValue: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    marginTop: 1,
  },
  note: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    lineHeight: 15,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  centerText: {
    color: colors.textMuted,
    fontSize: font.sm,
    textAlign: 'center',
  },
  emptyBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    alignItems: 'center',
  },
  emptyTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: font.xs,
    textAlign: 'center',
    lineHeight: 18,
  },
  table: {
    gap: spacing.xs,
  },
  tableHeadRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  tableHead: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  colRank: {
    width: 30,
    textAlign: 'center',
  },
  colName: {
    flex: 1,
    paddingHorizontal: 4,
  },
  colNum: {
    width: 54,
    textAlign: 'right',
  },
  cell: {
    color: colors.text,
    fontSize: font.xs,
  },
  cellName: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  cellId: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    fontVariant: ['tabular-nums'],
  },
  cellTier: {
    fontSize: font.xxs - 1,
    fontWeight: '800',
  },
  updatedAt: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    textAlign: 'right',
    marginTop: spacing.xs,
  },
});
