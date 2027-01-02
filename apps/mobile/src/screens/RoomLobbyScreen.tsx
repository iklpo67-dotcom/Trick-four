import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Seat } from '@trickfour/game-engine';

import { Button } from '../components/Button';
import { appController } from '../state/appController';
import { canHostStart, resolveMySeat, type RoomSeat } from '../state/appState';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';

/** 친선 방 대기실 — 6자리 초대 코드(복사/공유), 4좌석 준비/AI 봇 채우기/시작 컨트롤 */
export function RoomLobbyScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const room = state.room;
  const [copied, setCopied] = useState(false);

  if (!room || room.mode !== 'custom') {
    return (
      <View style={[styles.root, { paddingTop: insets.top + spacing.xl, paddingHorizontal: spacing.lg }]}>
        <Text style={styles.title}>방 정보를 기다리는 중…</Text>
        <Text style={styles.subtitle}>잠시 후 친선 방 대기실이 열립니다.</Text>
        <View style={{ marginTop: spacing.xl }}>
          <Button label="홈으로 돌아가기" variant="secondary" onPress={() => appController.leaveRoom()} />
        </View>
      </View>
    );
  }

  const mySeat = resolveMySeat(room, state.user);
  const isHost =
    mySeat !== null
      ? room.hostSeat === mySeat
      : room.seats.some((seat) => seat !== null && seat.isHost && seat.nickname === state.user?.nickname);
  const myInfo = mySeat !== null ? room.seats[mySeat] ?? null : null;
  const seats: (RoomSeat | null)[] = [0, 1, 2, 3].map((index) => room.seats[index] ?? null);
  const filledCount = seats.filter((seat) => seat !== null).length;
  const canStart = canHostStart(room);
  const inviteCode = room.inviteCode ?? '';

  const handleCopy = async () => {
    if (!inviteCode) return;
    try {
      await Clipboard.setStringAsync(inviteCode);
      setCopied(true);
      appController.showNotice(`초대 코드 ${inviteCode}를 복사했습니다.`, 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      appController.showNotice('클립보드에 복사하지 못했습니다.', 'error');
    }
  };

  const handleShare = async () => {
    if (!inviteCode) return;
    try {
      await Share.share({ message: `트릭포 친선 방에 초대합니다! 초대 코드: ${inviteCode}` });
    } catch {
      appController.showNotice('공유 시트를 열지 못했습니다. 코드를 직접 복사해 주세요.', 'error');
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headRow}>
          <View style={styles.flex}>
            <Text style={styles.title}>친선 방 대기실</Text>
            <Text style={styles.subtitle}>
              {isHost ? '방장입니다. 4좌석을 채우고 게임을 시작하세요.' : '방장이 시작하면 게임이 열립니다.'}
            </Text>
          </View>
          <Button label="나가기" variant="ghost" small onPress={() => appController.leaveRoom()} />
        </View>

        {/* 초대 코드 */}
        <View style={styles.codeCard}>
          <Text style={styles.codeLabel}>초대 코드</Text>
          <Text style={styles.codeText} selectable accessibilityLabel={`초대 코드 ${inviteCode}`}>
            {inviteCode || '······'}
          </Text>
          <View style={styles.codeActions}>
            <Button label={copied ? '복사됨 ✓' : '코드 복사'} variant="gold" small onPress={() => void handleCopy()} />
            <Button label="공유하기" variant="secondary" small onPress={() => void handleShare()} />
          </View>
          <Text style={styles.codeHint}>친구가 홈 화면의 “초대 코드 입력”에 이 6자리를 넣으면 참가합니다.</Text>
        </View>

        {/* 좌석 */}
        <Text style={styles.sectionTitle}>
          좌석 현황 ({filledCount}/4){room.hostSeat !== null ? ` · 방장: 좌석 ${room.hostSeat + 1}` : ''}
        </Text>
        <View style={styles.seatGrid}>
          {seats.map((seatInfo, index) => {
            const seatNumber = index as Seat;
            const isMine = mySeat === seatNumber;
            const isHostSeat = seatInfo?.isHost ?? room.hostSeat === seatNumber;
            return (
              <View
                key={seatNumber}
                style={[
                  styles.seatCard,
                  seatInfo === null && styles.seatCardEmpty,
                  isMine && styles.seatCardMine,
                ]}
              >
                <View style={styles.seatHead}>
                  <Text style={styles.seatNumber}>좌석 {seatNumber + 1}</Text>
                  {isHostSeat && seatInfo !== null ? (
                    <View style={styles.tagGold}>
                      <Text style={styles.tagGoldText}>👑 방장</Text>
                    </View>
                  ) : null}
                  {isMine ? (
                    <View style={styles.tagSelf}>
                      <Text style={styles.tagSelfText}>나</Text>
                    </View>
                  ) : null}
                </View>

                {seatInfo === null ? (
                  <>
                    <Text style={styles.emptyText}>빈 자리</Text>
                    {isHost ? (
                      <Button
                        label="AI 봇 추가"
                        variant="secondary"
                        small
                        onPress={() => appController.addBot(seatNumber)}
                      />
                    ) : (
                      <Text style={styles.waitText}>참가 대기 중…</Text>
                    )}
                  </>
                ) : (
                  <>
                    <Text style={styles.seatName} numberOfLines={1}>
                      {seatInfo.nickname}
                    </Text>
                    <View style={styles.tagRow}>
                      {seatInfo.isBot ? (
                        <View style={styles.tagNeutral}>
                          <Text style={styles.tagNeutralText}>AI 봇</Text>
                        </View>
                      ) : seatInfo.ready ? (
                        <View style={styles.tagReady}>
                          <Text style={styles.tagReadyText}>준비 완료</Text>
                        </View>
                      ) : (
                        <View style={styles.tagWait}>
                          <Text style={styles.tagWaitText}>준비 대기</Text>
                        </View>
                      )}
                      {!seatInfo.isBot && !seatInfo.connected ? (
                        <View style={styles.tagWarn}>
                          <Text style={styles.tagWarnText}>연결 끊김</Text>
                        </View>
                      ) : null}
                      {seatInfo.botControlled && !seatInfo.isBot ? (
                        <View style={styles.tagWarn}>
                          <Text style={styles.tagWarnText}>봇 대리</Text>
                        </View>
                      ) : null}
                      {seatInfo.abandoned ? (
                        <View style={styles.tagDanger}>
                          <Text style={styles.tagDangerText}>탈주</Text>
                        </View>
                      ) : null}
                    </View>
                    {isHost && seatInfo.isBot ? (
                      <Button
                        label="봇 제거"
                        variant="ghost"
                        small
                        onPress={() => appController.removeBot(seatNumber)}
                      />
                    ) : null}
                  </>
                )}
              </View>
            );
          })}
        </View>

        {room.started && !state.match ? (
          <Text style={styles.startingText}>게임을 준비하는 중… 곧 테이블로 이동합니다.</Text>
        ) : null}

        {/* 컨트롤 */}
        <View style={styles.controls}>
          {isHost ? (
            <>
              <Button
                label="빈 자리 AI 봇으로 채우기"
                icon="🤖"
                variant="secondary"
                onPress={() => appController.fillBots()}
              />
              <View style={styles.gapSmall} />
              <Button
                label={canStart ? '게임 시작' : '4좌석 채우고 사람 전원 준비 필요'}
                icon="▶"
                variant={canStart ? 'gold' : 'secondary'}
                disabled={!canStart}
                onPress={() => appController.startMatch()}
              />
            </>
          ) : (
            <>
              <Button
                label={myInfo?.ready ? '준비 완료 ✓ (취소하려면 누르기)' : '준비하기'}
                variant={myInfo?.ready ? 'primary' : 'gold'}
                onPress={() => appController.setReady(!(myInfo?.ready ?? false))}
              />
            </>
          )}
        </View>

        <View style={styles.helpCard}>
          <Text style={styles.helpTitle}>진행 안내</Text>
          <Text style={styles.helpText}>• 좌석 4개가 모두 채워지고 사람 플레이어가 모두 준비하면 방장이 시작할 수 있습니다.</Text>
          <Text style={styles.helpText}>• 빈 자리는 AI 봇으로 채울 수 있고, 시작 후 봇이 대신 플레이합니다.</Text>
          <Text style={styles.helpText}>• 게임 중 연결이 끊기면 30초 뒤 AI 봇이 대리하고, 다시 접속하면 즉시 제어권을 돌려받습니다.</Text>
          <Text style={styles.helpText}>• 진행 중 방에서 나가면 탈주로 기록됩니다.</Text>
          <Text style={styles.helpText}>
            • 라지티츄·스몰티츄 콜, 특수패 4종(참새·개·봉황·용), 폭탄·원투 규칙은 홈 화면의 “룰 요약”에서 한눈에 볼 수
            있습니다.
          </Text>
        </View>
      </ScrollView>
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
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  flex: {
    flex: 1,
  },
  title: {
    color: colors.goldSoft,
    fontSize: font.xl,
    fontWeight: '900',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: font.xs,
    marginTop: 2,
  },
  codeCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  codeLabel: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
    letterSpacing: 1,
  },
  codeText: {
    color: colors.gold,
    fontSize: font.huge,
    fontWeight: '900',
    letterSpacing: 10,
    fontVariant: ['tabular-nums'],
  },
  codeActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  codeHint: {
    color: colors.textDim,
    fontSize: font.xxs,
    textAlign: 'center',
    lineHeight: 16,
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  seatGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  seatCard: {
    width: '48%',
    flexGrow: 1,
    minHeight: 122,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    gap: spacing.xs,
  },
  seatCardEmpty: {
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
  },
  seatCardMine: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  seatHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  seatNumber: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  seatName: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '900',
  },
  emptyText: {
    color: colors.textDim,
    fontSize: font.sm,
    fontWeight: '700',
    marginVertical: spacing.sm,
  },
  waitText: {
    color: colors.textDim,
    fontSize: font.xs,
    marginTop: spacing.sm,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  tagGold: {
    backgroundColor: colors.gold,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagGoldText: {
    color: '#2A1E05',
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  tagSelf: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagSelfText: {
    color: '#06231A',
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  tagNeutral: {
    backgroundColor: colors.surfaceHigh,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagNeutralText: {
    color: colors.text,
    fontSize: font.xxs - 1,
    fontWeight: '800',
  },
  tagReady: {
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagReadyText: {
    color: '#06231A',
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  tagWait: {
    backgroundColor: colors.surfaceHigh,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagWaitText: {
    color: colors.textMuted,
    fontSize: font.xxs - 1,
    fontWeight: '800',
  },
  tagWarn: {
    backgroundColor: colors.warning,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagWarnText: {
    color: '#2A1505',
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  tagDanger: {
    backgroundColor: colors.danger,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagDangerText: {
    color: colors.white,
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  startingText: {
    color: colors.accentSoft,
    fontSize: font.sm,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.md,
  },
  controls: {
    marginTop: spacing.lg,
  },
  gapSmall: {
    height: spacing.sm,
  },
  helpCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
    gap: 4,
  },
  helpTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginBottom: 2,
  },
  helpText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
});
