import { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { Button } from '../components/Button';
import { RuleSummaryCard } from '../components/RuleSummary';
import { hasServerUrl } from '../net/config';
import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { BRAND, colors, font, radius, spacing } from '../theme';
import { shortId, tierForMmr, tierProgress, winRateLabel } from '../utils/format';

/** 홈/로비 — 게스트 세션·MMR/티어 요약, 랜덤 매칭 · 친선 방 · 초대 코드 · AI 연습 */
export function HomeScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const { profile, user, connection, settings } = state;
  const serverConfigured = hasServerUrl(settings.serverUrl);
  const tier = tierForMmr(profile.mmr);
  const progress = tierProgress(profile.mmr);
  const progressWidth = `${Math.round(progress * 100)}%` as `${number}%`;

  const connectionLabel = serverConfigured
    ? connection === 'connected'
      ? '온라인 · 서버 연결됨'
      : connection === 'connecting'
        ? '서버 연결 중…'
        : connection === 'reconnecting'
          ? '재접속 중…'
          : '오프라인 · 서버 미연결'
    : '오프라인 모드 · 서버 미설정';
  const connectionColor = !serverConfigured
    ? colors.textDim
    : connection === 'connected'
      ? colors.accent
      : connection === 'idle'
        ? colors.textDim
        : colors.warning;

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await action();
    } finally {
      setBusy(null);
    }
  };

  const handleEnqueue = (mode: 'casual' | 'ranked') =>
    run(mode, () => appController.enqueue(mode, mode === 'casual'));

  const handleCreateRoom = () => run('create', () => appController.createRoom());

  const handleJoinRoom = () =>
    run('join', async () => {
      const ok = await appController.joinRoom(inviteCode);
      if (ok) setInviteCode('');
    });

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brandBox}>
          <Text style={styles.brand}>{BRAND.ko}</Text>
          <Text style={styles.brandEn}>{BRAND.en}</Text>
          <Text style={styles.tagline}>{BRAND.tagline}</Text>
        </View>

        {/* 게스트 세션 카드 */}
        <View style={styles.card}>
          <View style={styles.cardHeadRow}>
            <View style={styles.avatarCircle}>
              <Text style={styles.avatarText}>{(user?.nickname ?? '?').slice(0, 1)}</Text>
            </View>
            <View style={styles.flex}>
              <Text style={styles.nickname} numberOfLines={1}>
                {user ? user.nickname : '아직 연결 전'}
              </Text>
              <Text style={styles.userMeta} numberOfLines={1}>
                {user
                  ? `${user.isGuest ? '게스트 세션' : '계정'} · ${shortId(user.userId)}`
                  : serverConfigured
                    ? '매칭을 누르면 게스트 세션이 자동 발급됩니다'
                    : '온라인 연결 시 게스트 세션이 자동 발급됩니다'}
              </Text>
            </View>
            <View style={styles.connBox}>
              <View style={[styles.connDot, { backgroundColor: connectionColor }]} />
              <Text style={[styles.connLabel, { color: connectionColor }]} numberOfLines={1}>
                {connectionLabel}
              </Text>
            </View>
          </View>
        </View>

        {/* MMR / 티어 요약 */}
        <View style={styles.card}>
          <View style={styles.tierHead}>
            <View style={[styles.tierBadge, { borderColor: tier.color }]}>
              <View style={[styles.tierDot, { backgroundColor: tier.color }]} />
              <Text style={[styles.tierLabel, { color: tier.color }]}>{tier.label}</Text>
            </View>
            <Text style={styles.mmrValue}>{profile.mmr}</Text>
            <Text style={styles.mmrUnit}>MMR</Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: progressWidth, backgroundColor: tier.color }]} />
          </View>
          <Text style={styles.tierHint}>
            {tier.next !== null ? `다음 티어까지 ${Math.max(0, tier.next - profile.mmr)} MMR` : '최고 티어 달성!'}
          </Text>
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
          <Text style={styles.finePrint}>랭크전 정산 결과가 이 기기에 저장됩니다 (초기 1200 MMR).</Text>
        </View>

        {connection === 'idle' ? (
          <View style={styles.offlineBanner}>
            {serverConfigured ? (
              <>
                <Text style={styles.offlineTitle}>🌐 서버에 연결되지 않음</Text>
                <Text style={styles.offlineText}>
                  일반/랭크 매칭을 누르면 자동으로 연결을 시도합니다. 인터넷 없이도 아래 “혼자 연습 (AI 3명)”으로 바로
                  플레이할 수 있어요.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.offlineTitle}>🎯 혼자 연습(AI 3명)으로 바로 플레이 가능</Text>
                <Text style={styles.offlineText}>
                  온라인 멀티플레이는 서버 주소 연결 후 이용할 수 있어요. 지금은 아래 “혼자 연습 (AI 3명)”으로 AI
                  3명과 바로 한 판을 즐길 수 있습니다. 서버 주소는 설정 → 서버 주소에서 입력합니다.
                </Text>
              </>
            )}
          </View>
        ) : null}

        {/* 빠른 시작 */}
        <Text style={styles.sectionTitle}>빠른 시작</Text>
        <Button
          label="혼자 연습 (AI 3명)"
          icon="🎯"
          variant="gold"
          onPress={() => appController.startOfflinePractice()}
          accessibilityHint="서버 없이 나 1명과 AI 봇 3명으로 한 판을 바로 시작합니다"
        />
        <View style={styles.rowGapSmall} />
        <Button
          label={busy === 'casual' ? '매칭 등록 중…' : '일반 랜덤 매칭'}
          icon="🎲"
          variant="primary"
          loading={busy === 'casual'}
          disabled={busy !== null && busy !== 'casual'}
          onPress={() => void handleEnqueue('casual')}
          accessibilityHint="MMR 반영 없는 4인 랜덤 매칭"
        />
        <Text style={styles.buttonSub}>MMR 무관 · 빠른 시작 · AI 봇 충원 기본 켜짐(약 20초)</Text>
        <View style={styles.rowGapSmall} />
        <Button
          label={busy === 'ranked' ? '매칭 등록 중…' : '랭크 랜덤 매칭'}
          icon="🏆"
          variant="secondary"
          loading={busy === 'ranked'}
          disabled={busy !== null && busy !== 'ranked'}
          onPress={() => void handleEnqueue('ranked')}
          accessibilityHint="Elo/MMR이 반영되는 4인 랜덤 매칭"
        />
        <Text style={styles.buttonSub}>Elo/MMR 반영 · AI 봇 충원은 옵트인(약 60초, 변동 50%)</Text>

        {/* 친선 방 */}
        <Text style={styles.sectionTitle}>친선 방 (지인전)</Text>
        <Button
          label={busy === 'create' ? '방 만드는 중…' : '친선 방 만들기'}
          icon="🤝"
          variant="secondary"
          loading={busy === 'create'}
          disabled={busy !== null && busy !== 'create'}
          onPress={() => void handleCreateRoom()}
        />
        <View style={styles.joinRow}>
          <TextInput
            value={inviteCode}
            onChangeText={(text) => setInviteCode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            placeholder="초대 코드 6자리"
            placeholderTextColor={colors.textDim}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
            accessibilityLabel="초대 코드 입력"
            style={styles.codeInput}
          />
          <Button
            label={busy === 'join' ? '참가 중…' : '참가'}
            variant="primary"
            loading={busy === 'join'}
            disabled={(busy !== null && busy !== 'join') || inviteCode.length !== 6}
            onPress={() => void handleJoinRoom()}
            style={styles.joinButton}
          />
        </View>
        <Text style={styles.buttonSub}>6자리 영문/숫자 코드로 친구의 방에 들어갑니다.</Text>

        {/* 룰 요약 (접이식 퀵 가이드) */}
        <View style={styles.rulesSpacer} />
        <RuleSummaryCard />

        <View style={styles.footerInfo}>
          <Text style={styles.footerText}>
            v{BRAND.version} · 룰셋 {BRAND.ruleset} · 저장소 {state.storageKind}
          </Text>
          <Text style={styles.footerText}>
            서버 주소: {serverConfigured ? settings.serverUrl : '미설정 (오프라인 연습만 가능)'}
          </Text>
        </View>
      </ScrollView>

      <BottomNav active="home" />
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
  brandBox: {
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  brand: {
    color: colors.gold,
    fontSize: font.huge,
    fontWeight: '900',
    letterSpacing: 2,
  },
  brandEn: {
    color: colors.textMuted,
    fontSize: font.sm,
    fontWeight: '700',
    letterSpacing: 3,
    marginTop: -2,
  },
  tagline: {
    color: colors.textDim,
    fontSize: font.xs,
    marginTop: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  cardHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: colors.goldSoft,
    fontSize: font.lg,
    fontWeight: '900',
  },
  flex: {
    flex: 1,
  },
  nickname: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
  },
  userMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 1,
  },
  connBox: {
    alignItems: 'flex-end',
    maxWidth: 108,
    gap: 3,
  },
  connDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    alignSelf: 'flex-end',
  },
  connLabel: {
    fontSize: font.xxs - 1,
    fontWeight: '700',
    textAlign: 'right',
  },
  tierHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  tierBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  tierDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tierLabel: {
    fontSize: font.sm,
    fontWeight: '900',
  },
  mmrValue: {
    color: colors.text,
    fontSize: font.xxl,
    fontWeight: '900',
    marginLeft: 'auto',
    fontVariant: ['tabular-nums'],
  },
  mmrUnit: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceHigh,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  tierHint: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  statRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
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
  finePrint: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
  },
  offlineBanner: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: 3,
  },
  offlineTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  offlineText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    letterSpacing: 0.3,
  },
  rowGapSmall: {
    height: spacing.sm,
  },
  buttonSub: {
    color: colors.textDim,
    fontSize: font.xxs,
    marginTop: 4,
    marginBottom: spacing.xs,
    marginLeft: 2,
  },
  joinRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
    alignItems: 'center',
  },
  codeInput: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.text,
    paddingHorizontal: spacing.md,
    fontSize: font.lg,
    fontWeight: '900',
    letterSpacing: 4,
    textAlign: 'center',
  },
  joinButton: {
    minWidth: 96,
  },
  rulesSpacer: {
    height: spacing.md,
  },
  footerInfo: {
    marginTop: spacing.xl,
    alignItems: 'center',
    gap: 2,
  },
  footerText: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
  },
});
