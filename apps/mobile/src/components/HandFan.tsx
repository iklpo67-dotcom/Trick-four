import { StyleSheet, Text, View } from 'react-native';

import type { PlayerView } from '@trickfour/game-engine';

import { colors, font, spacing } from '../theme';
import { PlayingCard } from './PlayingCard';

export interface HandFanProps {
  view: PlayerView;
  selectedIds: readonly string[];
  /** 현재 합법 수에 등장하는 카드 ID 집합 */
  playableIds: ReadonlySet<string>;
  onCardPress: (cardId: string) => void;
  /** 교환 단계에서는 모든 카드를 선택 가능하게 둔다 */
  exchangeMode?: boolean;
  /** 카드 위에 겹쳐 표시할 슬롯 라벨 (교환: cardId → "왼쪽"/"팀원"/"오른쪽") */
  slotLabels?: Readonly<Record<string, string>>;
  disabled?: boolean;
  /** 화면 폭이 좁으면 'sm' 사용 */
  cardSize?: 'sm' | 'md';
}

/**
 * 내 손패 — 선택 토글, 합법 수 하이라이트, 자동 줄바꿈(14장 = 7장 × 2줄).
 * 카드 색/기호/라벨이 겹쳐 구분되어 색약 접근성도 확보한다.
 */
export function HandFan({
  view,
  selectedIds,
  playableIds,
  onCardPress,
  exchangeMode = false,
  slotLabels,
  disabled = false,
  cardSize = 'md',
}: HandFanProps) {
  if (view.hand.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>손에 남은 카드가 없습니다</Text>
      </View>
    );
  }

  const canInteract = exchangeMode || playableIds.size > 0;

  return (
    <View style={styles.wrap}>
      {view.hand.map((card) => {
        const selected = selectedIds.includes(card.id);
        const playable = exchangeMode ? true : playableIds.has(card.id);
        const slotLabel = slotLabels?.[card.id];
        return (
          <View key={card.id} style={styles.cardSlot}>
            <PlayingCard
              card={card}
              size={cardSize}
              selected={selected}
              playable={playable && !selected}
              dimmed={!exchangeMode && !playable}
              onPress={() => onCardPress(card.id)}
              disabled={disabled || (!canInteract && !selected)}
            />
            {slotLabel ? (
              <View style={styles.slotTag}>
                <Text style={styles.slotTagText} numberOfLines={1}>
                  {slotLabel}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    rowGap: spacing.sm + 4,
    columnGap: 5,
  },
  cardSlot: {
    alignItems: 'center',
  },
  slotTag: {
    marginTop: -6,
    backgroundColor: colors.gold,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    zIndex: 5,
  },
  slotTagText: {
    color: '#2A1E05',
    fontSize: font.xxs - 1,
    fontWeight: '900',
  },
  emptyWrap: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  emptyText: {
    color: colors.textDim,
    fontSize: font.sm,
  },
});
