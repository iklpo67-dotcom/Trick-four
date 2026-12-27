import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { PlayerView, Seat } from '@trickfour/game-engine';
import { rankLabel } from '@trickfour/game-engine';

import { colors, comboLabel, font, radius, spacing } from '../theme';
import { seatRelationLabel } from '../utils/format';
import { PlayingCard } from './PlayingCard';

export interface TrickAreaProps {
  view: PlayerView;
  names: Record<Seat, string>;
  /** 폭탄 윈도우 마감 시각 (없으면 null) */
  bombDeadlineEpochMs?: number | null;
}

/** 중앙 트릭 영역 — 현재 족보/마지막 제출자, 소원·연속 패스·폭탄 윈도우 배지 */
export function TrickArea({ view, names, bombDeadlineEpochMs = null }: TrickAreaProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (bombDeadlineEpochMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [bombDeadlineEpochMs]);

  const bombRemainingMs = bombDeadlineEpochMs !== null ? bombDeadlineEpochMs - now : 0;
  const showBomb = bombRemainingMs > 0;
  const currentSeat = view.currentPlay?.seat ?? null;
  const currentPoints = view.currentPlay ? view.currentPlay.combo.cards.length : 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.badgeRow}>
        {view.wish ? (
          <View style={[styles.badge, { borderColor: colors.gold, backgroundColor: colors.selfSurface }]}>
            <Text style={[styles.badgeText, { color: colors.goldSoft }]}>
              🌟 소원 {rankLabel(view.wish.rank)} · {seatRelationLabel(view.you, view.wish.bySeat)}
            </Text>
          </View>
        ) : null}
        {view.passesInARow > 0 ? (
          <View style={[styles.badge, { borderColor: colors.border, backgroundColor: colors.surface }]}>
            <Text style={[styles.badgeText, { color: colors.textMuted }]}>연속 패스 {view.passesInARow}</Text>
          </View>
        ) : null}
        {showBomb ? (
          <View style={[styles.badge, { borderColor: colors.danger, backgroundColor: colors.rivalSurface }]}>
            <Text style={[styles.badgeText, { color: colors.dangerSoft }]}>
              💥 폭탄 기회 {Math.ceil(bombRemainingMs / 1000)}초
            </Text>
          </View>
        ) : null}
      </View>

      {view.currentPlay ? (
        <View style={styles.topBanner}>
          <Text style={styles.topLabel} numberOfLines={1}>
            {seatRelationLabel(view.you, view.currentPlay.seat)} · {names[view.currentPlay.seat]} —{' '}
            {comboLabel(view.currentPlay.combo.type)}
            {currentPoints > 1 ? ` (${currentPoints}장)` : ''}
          </Text>
        </View>
      ) : (
        <View style={styles.topBanner}>
          <Text style={styles.topLabelMuted} numberOfLines={1}>
            {view.trickLeader !== null
              ? `${names[view.trickLeader]}(${seatRelationLabel(view.you, view.trickLeader)}) 리드 차례`
              : '새 트릭을 기다리는 중'}
          </Text>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.plays} showsVerticalScrollIndicator={false}>
        {view.trickPlays.length === 0 ? (
          <Text style={styles.emptyText}>아직 낸 카드가 없습니다</Text>
        ) : (
          view.trickPlays.map((play, index) => {
            const isTop = currentSeat !== null && play === view.currentPlay;
            return (
              <View
                key={`${index}-${play.seat}-${play.combo.cards[0]?.id ?? ''}`}
                style={[styles.playRow, isTop && styles.playRowTop]}
              >
                <View style={styles.playHead}>
                  <Text style={[styles.playSeat, isTop && { color: colors.goldSoft }]} numberOfLines={1}>
                    {seatRelationLabel(view.you, play.seat)} {names[play.seat]}
                  </Text>
                  <Text style={styles.playCombo}>
                    {comboLabel(play.combo.type)}
                    {play.combo.isBomb ? ' 💥' : ''}
                  </Text>
                </View>
                <View style={styles.cardsRow}>
                  {play.combo.cards.map((card) => (
                    <PlayingCard key={card.id} card={card} size="sm" />
                  ))}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    gap: spacing.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  badge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: font.xxs,
    fontWeight: '800',
  },
  topBanner: {
    alignItems: 'center',
  },
  topLabel: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
    textAlign: 'center',
  },
  topLabelMuted: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  plays: {
    alignItems: 'center',
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  emptyText: {
    color: colors.textDim,
    fontSize: font.xs,
    marginTop: spacing.lg,
  },
  playRow: {
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.transparent,
    gap: 2,
  },
  playRowTop: {
    borderColor: colors.gold,
    backgroundColor: 'rgba(242, 193, 78, 0.10)',
  },
  playHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  playSeat: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  playCombo: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  cardsRow: {
    flexDirection: 'row',
    gap: 3,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
});
