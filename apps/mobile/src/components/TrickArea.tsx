import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import type { PlayerView, Seat, TrickPlay } from '@trickfour/game-engine';
import { previousSeat, rankLabel } from '@trickfour/game-engine';

import { colors, comboLabel, font, radius, spacing } from '../theme';
import { seatRelationLabel, teamRelation } from '../utils/format';
import { PlayingCard } from './PlayingCard';

export interface TrickAreaProps {
  view: PlayerView;
  names: Record<Seat, string>;
  /** 폭탄 윈도우 마감 시각 (없으면 null) */
  bombDeadlineEpochMs?: number | null;
}

/** 트릭이 비워진 뒤 '직전 트릭 요약'을 보여 주는 시간(ms) — appController의 오프라인 봇 대기와 맞춘다 */
export const TRICK_SUMMARY_HOLD_MS = 1200;

interface RecentTrick {
  plays: TrickPlay[];
  winnerSeat: Seat | null;
  trickNumber: number;
}

interface RelationTone {
  accent: string;
  surface: string;
  text: string;
}

function toneFor(view: PlayerView, seat: Seat): RelationTone {
  const relation = teamRelation(view.you, seat);
  if (relation === 'self') return { accent: colors.gold, surface: colors.selfSurface, text: colors.goldSoft };
  if (relation === 'partner') return { accent: colors.ally, surface: colors.allySurface, text: colors.ally };
  return { accent: colors.rival, surface: colors.rivalSurface, text: colors.rival };
}

/**
 * 현재 트릭에서 연속으로 패스한 좌석을 추정한다.
 * 엔진은 패스한 좌석 목록을 따로 노출하지 않지만, 차례(turnSeat)와 연속 패스 수(passesInARow),
 * 그리고 카드를 낸 사람(currentPlay.seat)이 공개 정보라서 역순으로 정확히 되짚을 수 있다.
 */
export function inferPassedSeats(view: PlayerView): Seat[] {
  if (view.phase !== 'PLAY' || view.currentPlay === null || view.passesInARow <= 0) return [];
  const playedSeat = view.currentPlay.seat;
  const active = (seat: Seat) => view.handCounts[seat] > 0;
  const passers: Seat[] = [];
  let cursor = view.turnSeat;
  for (let i = 0; i < view.passesInARow; i += 1) {
    let prev = previousSeat(cursor);
    let guard = 0;
    while (guard < 4 && (!active(prev) || prev === playedSeat || passers.includes(prev))) {
      prev = previousSeat(prev);
      guard += 1;
    }
    if (guard >= 4 || prev === playedSeat || passers.includes(prev)) break;
    passers.push(prev);
    cursor = prev;
  }
  return passers;
}

/** 현재 트릭에서 가장 위에 놓인(최신) 패 안에서 카드 장수·화면 폭에 맞는 큰 카드 너비 계산 */
export function featuredCardWidth(cardCount: number, stageWidth: number, maxWidth = 104): number {
  const gap = 5;
  const cap = Math.max(56, maxWidth);
  if (cardCount <= 1) return Math.min(cap, Math.max(56, stageWidth - 16));
  // 한 줄에 다 들어가면(카드가 44px 이상) 한 줄로 크게, 아니면 두 줄로 나눠 최대한 크게
  const oneRow = Math.floor((stageWidth - gap * (cardCount - 1)) / cardCount);
  if (oneRow >= 44) return Math.max(34, Math.min(cap, oneRow));
  const perRow = Math.ceil(cardCount / 2);
  const fit = Math.floor((stageWidth - gap * (perRow - 1)) / perRow);
  return Math.max(34, Math.min(cap, fit));
}

/**
 * 중앙 트릭 영역 — 티츄비(tichu.be)의 정보 위계를 참고해 재구성했다.
 * 1) 가장 위에 놓인 최신 패(currentPlay)를 스크롤 밖 상단에 카드 이미지까지 크게 고정 표시
 * 2) 연속 패스한 사람을 배지로 명확히 표시
 * 3) 그 아래에 직전/이전 플레이 기록을 최신순으로 컴팩트하게 표시
 * 4) 트릭이 방금 비워지면 마지막 승자와 마지막 패를 잠깐(1.2초) 요약으로 보여 준다
 */
export function TrickArea({ view, names, bombDeadlineEpochMs = null }: TrickAreaProps) {
  const [now, setNow] = useState(() => Date.now());
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const compact = (screenWidth > 0 && screenWidth < 500) || (screenHeight > 0 && screenHeight < 560);
  const [recentTrick, setRecentTrick] = useState<RecentTrick | null>(null);
  const previousViewRef = useRef<PlayerView | null>(null);

  useEffect(() => {
    if (bombDeadlineEpochMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [bombDeadlineEpochMs]);

  // 트릭이 방금 비워졌는지 감지 → 마지막 트릭 요약을 잠깐 유지한다.
  useEffect(() => {
    const previous = previousViewRef.current;
    previousViewRef.current = view;
    if (!previous) return;

    const cleared =
      previous.phase === 'PLAY' &&
      previous.trickPlays.length > 0 &&
      view.phase === 'PLAY' &&
      view.trickPlays.length === 0 &&
      view.trickNumber !== previous.trickNumber;

    if (cleared) {
      const lastPlay = previous.currentPlay ?? previous.trickPlays[previous.trickPlays.length - 1] ?? null;
      setRecentTrick({
        plays: previous.trickPlays,
        winnerSeat: lastPlay?.seat ?? null,
        trickNumber: previous.trickNumber,
      });
      const timer = setTimeout(() => {
        setRecentTrick((current) => (current && current.trickNumber === previous.trickNumber ? null : current));
      }, TRICK_SUMMARY_HOLD_MS);
      return () => clearTimeout(timer);
    }

    if (view.trickPlays.length > 0 || view.phase !== 'PLAY') {
      setRecentTrick(null);
    }
    return undefined;
  }, [view]);

  const safeScreenWidth = screenWidth > 0 ? screenWidth : 390;
  // 좌우 좌석 배지(각 84px)와 여백을 뺀 중앙 트릭 영역의 대략적인 실제 폭
  const stageWidth = Math.max(150, Math.min(560, safeScreenWidth - 190));
  // 폰 세로 화면에서는 세로 공간을 아껴 이전 플레이 기록까지 보이도록 최신 패 카드를 조금 줄인다
  const featuredMaxWidth = compact ? (screenHeight > 0 && screenHeight < 820 ? 70 : 80) : 104;

  const bombRemainingMs = bombDeadlineEpochMs !== null ? bombDeadlineEpochMs - now : 0;
  const showBomb = bombRemainingMs > 0;

  const trickPlays = view.trickPlays;
  const lastPlay = trickPlays.length > 0 ? trickPlays[trickPlays.length - 1]! : null;
  const topPlay = view.currentPlay ?? lastPlay;
  // 최신 패(currentPlay)는 크게 고정 표시하고, 기록 목록에서는 제외한다 (최신순).
  const history = (topPlay ? trickPlays.slice(0, -1) : trickPlays).slice().reverse();
  const passers = inferPassedSeats(view);
  const topCount = topPlay ? topPlay.combo.cards.length : 0;
  const topTone = topPlay ? toneFor(view, topPlay.seat) : null;
  const topCardWidth = topPlay ? featuredCardWidth(topCount, stageWidth, featuredMaxWidth) : 0;

  const recentLastPlay = recentTrick ? (recentTrick.plays[recentTrick.plays.length - 1] ?? null) : null;
  const recentWinnerTone = recentTrick && recentTrick.winnerSeat !== null ? toneFor(view, recentTrick.winnerSeat) : null;

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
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

      {topPlay && topTone ? (
        <View
          style={[
            styles.stage,
            compact && styles.stageCompact,
            { borderColor: topTone.accent, backgroundColor: topTone.surface },
          ]}
        >
          <View style={styles.stageHead}>
            <View style={[styles.relPill, { backgroundColor: topTone.accent }]}>
              <Text style={styles.relPillText}>{seatRelationLabel(view.you, topPlay.seat)}</Text>
            </View>
            <Text style={[styles.stageName, { color: topTone.text }]} numberOfLines={1}>
              {names[topPlay.seat]}
            </Text>
            <Text style={styles.stageCombo} numberOfLines={1}>
              {comboLabel(topPlay.combo.type)}
              {topPlay.combo.isBomb ? ' 💥' : ''}
              {topCount > 1 ? ` · ${topCount}장` : ''}
            </Text>
          </View>
          <View style={styles.stageCards}>
            {topPlay.combo.cards.map((card) => (
              <PlayingCard key={card.id} card={card} width={topCardWidth} />
            ))}
          </View>
          {passers.length > 0 ? (
            <View style={styles.passRow}>
              <Text style={styles.passLabel}>패스</Text>
              {passers.map((seat) => (
                <View key={seat} style={[styles.passChip, { borderColor: toneFor(view, seat).accent }]}>
                  <Text style={styles.passChipText}>
                    {seatRelationLabel(view.you, seat)} {names[seat]}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : recentTrick && recentLastPlay ? (
        <View style={[styles.stage, styles.recentStage, recentWinnerTone ? { borderColor: recentWinnerTone.accent } : null]}>
          <Text style={styles.recentLabel}>
            {recentTrick.winnerSeat !== null
              ? `✓ 트릭 획득 — ${seatRelationLabel(view.you, recentTrick.winnerSeat)} ${names[recentTrick.winnerSeat]}`
              : '✓ 트릭 정리'}
          </Text>
          <View style={styles.recentBody}>
            <View style={styles.recentInfo}>
              <Text style={styles.recentCombo} numberOfLines={1}>
                마지막 패 · {comboLabel(recentLastPlay.combo.type)}
              </Text>
              <Text style={styles.recentSeat} numberOfLines={1}>
                {seatRelationLabel(view.you, recentLastPlay.seat)} {names[recentLastPlay.seat]}
              </Text>
            </View>
            <View style={styles.recentCards}>
              {recentLastPlay.combo.cards.slice(0, 5).map((card) => (
                <PlayingCard key={card.id} card={card} width={recentLastPlay.combo.cards.length <= 2 ? 48 : 36} />
              ))}
            </View>
          </View>
        </View>
      ) : (
        <View style={styles.idleStage}>
          <Text style={styles.topLabelMuted} numberOfLines={2}>
            {view.trickLeader !== null
              ? `${names[view.trickLeader]}(${seatRelationLabel(view.you, view.trickLeader)}) 리드 차례`
              : '새 트릭을 기다리는 중'}
          </Text>
          {trickPlays.length === 0 ? <Text style={styles.emptyText}>아직 낸 카드가 없습니다</Text> : null}
        </View>
      )}

      <ScrollView style={styles.historyScroll} contentContainerStyle={styles.plays} showsVerticalScrollIndicator={false}>
        {history.length > 0 ? (
          <>
            <Text style={styles.historyTitle}>이전 플레이 · 최신순</Text>
            {history.map((play, index) => {
              const tone = toneFor(view, play.seat);
              return (
                <View
                  key={`${play.seat}-${play.combo.cards[0]?.id ?? index}`}
                  style={[styles.playRow, compact && styles.playRowCompact, { borderColor: tone.accent }]}
                >
                  <View style={styles.playHead}>
                    <Text style={[styles.playSeat, { color: tone.text }]} numberOfLines={1}>
                      {seatRelationLabel(view.you, play.seat)} {names[play.seat]}
                    </Text>
                    <Text style={styles.playCombo} numberOfLines={1}>
                      {comboLabel(play.combo.type)}
                      {play.combo.isBomb ? ' 💥' : ''}
                    </Text>
                  </View>
                  <View style={styles.cardsRow}>
                    {play.combo.cards.map((card) => (
                      <PlayingCard key={card.id} card={card} width={compact ? 26 : 30} />
                    ))}
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    gap: spacing.xs,
  },
  wrapCompact: {
    paddingVertical: 2,
    gap: 3,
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
  stage: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    borderWidth: 2,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  stageCompact: {
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 3,
  },
  stageHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    flexWrap: 'wrap',
  },
  relPill: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
  },
  relPillText: {
    color: '#10201A',
    fontSize: font.xxs,
    fontWeight: '900',
  },
  stageName: {
    fontSize: font.sm,
    fontWeight: '900',
    flexShrink: 1,
  },
  stageCombo: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  stageCards: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  passRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  passLabel: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  passChip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 1,
    backgroundColor: 'rgba(3, 10, 8, 0.35)',
  },
  passChipText: {
    color: colors.text,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  recentStage: {
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  recentLabel: {
    color: colors.accentSoft,
    fontSize: font.xs,
    fontWeight: '900',
    textAlign: 'center',
  },
  recentBody: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  recentInfo: {
    alignItems: 'center',
    gap: 1,
  },
  recentCombo: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  recentSeat: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  recentCards: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  idleStage: {
    alignItems: 'center',
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  topLabelMuted: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyText: {
    color: colors.textDim,
    fontSize: font.xs,
    marginTop: spacing.xs,
  },
  historyScroll: {
    flex: 1,
    minHeight: 0,
  },
  plays: {
    alignItems: 'center',
    paddingBottom: spacing.xs,
    gap: spacing.xs,
  },
  historyTitle: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  playRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.md,
    borderWidth: 1,
    backgroundColor: 'rgba(6, 19, 15, 0.45)',
    gap: spacing.sm,
    maxWidth: 520,
  },
  playRowCompact: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    gap: 6,
  },
  playHead: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 1,
    minWidth: 70,
  },
  playSeat: {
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
