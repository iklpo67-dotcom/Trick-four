import { Pressable, StyleSheet, Text, View } from 'react-native';

import { nextSeat, partnerOf, previousSeat, type Card, type Seat } from '@trickfour/game-engine';

import type { ExchangeSlot } from '../state/legal';
import { colors, font, radius, spacing } from '../theme';
import { seatRelationLabel } from '../utils/format';
import { PlayingCard } from './PlayingCard';

export interface ExchangeBoardProps {
  you: Seat;
  names: Record<Seat, string>;
  /** 슬롯별로 고른(또는 보낸) 카드 — 비어 있으면 null */
  cards: Record<ExchangeSlot, Card | null>;
  /** 현재 카드를 넣을 슬롯 (교환 선택 단계) */
  activeSlot?: ExchangeSlot | null;
  onSlotPress?: (slot: ExchangeSlot) => void;
  /** 제출 후/교환 결과처럼 읽기 전용으로 보여 줄 때 true */
  readOnly?: boolean;
}

interface SlotDef {
  slot: ExchangeSlot;
  arrow: string;
  direction: string;
}

const LEFT: SlotDef = { slot: 'toPrevious', arrow: '←', direction: '왼쪽' };
const TOP: SlotDef = { slot: 'toPartner', arrow: '↑', direction: '팀원' };
const RIGHT: SlotDef = { slot: 'toNext', arrow: '→', direction: '오른쪽' };

/**
 * 패 교환 보드 — 실제 좌석 방향과 1:1로 맞춘 3개 슬롯.
 *   [↑ 팀원(맞은편)]
 * [← 왼쪽]  ⇄  [→ 오른쪽]
 * 슬롯을 누르면 활성 슬롯이 바뀌고(채워진 슬롯은 비움), 빈 슬롯에는 "카드 선택" 안내가 보인다.
 */
export function ExchangeBoard({
  you,
  names,
  cards,
  activeSlot = null,
  onSlotPress,
  readOnly = false,
}: ExchangeBoardProps) {
  const seatFor: Record<ExchangeSlot, Seat> = {
    toPrevious: previousSeat(you),
    toPartner: partnerOf(you),
    toNext: nextSeat(you),
  };

  const renderSlot = (def: SlotDef) => {
    const seat = seatFor[def.slot];
    const card = cards[def.slot];
    const active = !readOnly && activeSlot === def.slot;
    const tone = def.slot === 'toPartner' ? colors.ally : colors.rival;

    const content = (
      <>
        <Text style={[styles.slotHead, { color: tone }]} numberOfLines={1}>
          {def.arrow} {def.direction} · {seatRelationLabel(you, seat)} {names[seat]}
        </Text>
        <View style={[styles.cardWell, active && styles.cardWellActive, card ? styles.cardWellFilled : null]}>
          {card ? (
            <PlayingCard card={card} width={36} />
          ) : (
            <Text style={[styles.emptyMark, active && { color: colors.goldSoft }]} numberOfLines={2}>
              {active ? '손패에서\n선택' : '＋ 카드'}
            </Text>
          )}
        </View>
      </>
    );

    if (readOnly || !onSlotPress) {
      return (
        <View style={[styles.slot, active && styles.slotActive, card ? styles.slotFilled : null]}>{content}</View>
      );
    }

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${def.direction} ${names[seat]}에게 줄 카드 ${card ? '비우기' : '넣기'}`}
        onPress={() => onSlotPress(def.slot)}
        style={[styles.slot, active && styles.slotActive, card ? styles.slotFilled : null]}
      >
        {content}
      </Pressable>
    );
  };

  return (
    <View style={styles.board}>
      <View style={styles.topRow}>
        <View style={styles.topSlotWrap}>{renderSlot(TOP)}</View>
      </View>
      <View style={styles.midRow}>
        {renderSlot(LEFT)}
        <View style={styles.center}>
          <Text style={styles.centerArrow}>⇄</Text>
        </View>
        {renderSlot(RIGHT)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  board: {
    gap: spacing.xs,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  topSlotWrap: {
    flex: 1,
    maxWidth: 190,
    flexDirection: 'row',
  },
  midRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  center: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerArrow: {
    color: colors.textDim,
    fontSize: font.md,
    fontWeight: '900',
  },
  slot: {
    flex: 1,
    maxWidth: 190,
    minWidth: 96,
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  slotActive: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  slotFilled: {
    borderColor: colors.accent,
  },
  slotHead: {
    fontSize: font.xxs,
    fontWeight: '900',
  },
  cardWell: {
    width: 50,
    height: 53,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardWellActive: {
    borderColor: colors.gold,
    backgroundColor: 'rgba(242, 193, 78, 0.08)',
  },
  cardWellFilled: {
    borderStyle: 'solid',
    borderColor: colors.transparent,
  },
  emptyMark: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 13,
  },
});
