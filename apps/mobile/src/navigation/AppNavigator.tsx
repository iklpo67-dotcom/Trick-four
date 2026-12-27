import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Toast } from '../components/Toast';
import { ClanScreen } from '../screens/ClanScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { LeagueScreen } from '../screens/LeagueScreen';
import { MatchmakingScreen } from '../screens/MatchmakingScreen';
import { RankingScreen } from '../screens/RankingScreen';
import { RoomLobbyScreen } from '../screens/RoomLobbyScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { TableScreen } from '../screens/TableScreen';
import { useAppState } from '../state/useAppStore';
import { colors, font, spacing } from '../theme';

/**
 * 상태 기반 내비게이터 — React Navigation 의존성 없이 route 문자열로 화면을 전환한다.
 * (스택/백 버튼 대신 각 화면의 명시적 버튼으로 이동: 홈 ↔ 랭킹/클랜/설정, 홈 → 매칭/방/테이블)
 */
export function AppNavigator() {
  const state = useAppState();

  if (!state.hydrated) {
    return (
      <View style={[styles.root, styles.center]}>
        <ActivityIndicator color={colors.gold} size="large" />
        <Text style={styles.loadingText}>트릭포 준비 중…</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {state.route === 'home' ? <HomeScreen /> : null}
      {state.route === 'matchmaking' ? <MatchmakingScreen /> : null}
      {state.route === 'room' ? <RoomLobbyScreen /> : null}
      {state.route === 'table' ? <TableScreen /> : null}
      {state.route === 'ranking' ? <RankingScreen /> : null}
      {state.route === 'clan' ? <ClanScreen /> : null}
      {state.route === 'league' ? <LeagueScreen /> : null}
      {state.route === 'settings' ? <SettingsScreen /> : null}
      <Toast />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: font.sm,
    fontWeight: '700',
  },
});
