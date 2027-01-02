import { StyleSheet, Text, View } from 'react-native';

import type { Card, PlayerView } from '@trickfour/game-engine';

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
  /** 화면 폭이 좁으면 'sm' 사용 (availableWidth가 있으면 그 값으로 자동 계산) */
  cardSize?: 'sm' | 'md';
  /** 손패를 펼칠 수 있는 화면 폭(px). 없으면 390px 폰 폭 기준으로 계산한다. */
  availableWidth?: number;
}

const FALLBACK_WIDTH = 390;
const CARD_GAP = 4;
const MAX_COLS_PER_ROW = 7;
const MIN_SINGLE_ROW_WIDTH = 50;
const MAX_CARD_WIDTH = 60;

interface HandLayout {
  /** 한 줄에 들어가는 카드 수 */
  columns: number;
  /** 카드 너비(px) */
  cardWidth: number;
}

/**
 * 손패 배치 계산 — 티츄비(tichu.be)처럼 밝은 카드를 시원하게 펼친다.
 * - 넓은 화면: 14장을 한 줄로 크게(최대 60px) 펼친다.
 * - 폰 세로 화면: 7장 × 2줄로 겹침 없이 배치해 숫자·문양이 절대 가리지 않게 한다.
 */
export function computeHandLayout(cardCount: number, availableWidth?: number): HandLayout {
  const width = availableWidth && availableWidth > 0 ? availableWidth : FALLBACK_WIDTH;
  const usable = Math.max(260, width - spacing.sm * 2);
  if (cardCount <= 0) return { columns: 1, cardWidth: 44 };

  const singleWidth = Math.min(MAX_CARD_WIDTH, Math.floor((usable - CARD_GAP * (cardCount - 1)) / cardCount));
  if (singleWidth >= MIN_SINGLE_ROW_WIDTH || cardCount <= MAX_COLS_PER_ROW) {
    return { columns: cardCount, cardWidth: Math.max(34, singleWidth) };
  }

  const rows = Math.ceil(cardCount / MAX_COLS_PER_ROW);
  const columns = Math.ceil(cardCount / rows);
  const fitted = Math.floor((usable - CARD_GAP * (columns - 1)) / columns);
  return { columns, cardWidth: Math.max(34, Math.min(MAX_CARD_WIDTH, fitted)) };
}

/**
 * 내 손패 — 선택 토글, 합법 수 하이라이트, 자동 줄바꿈(폰: 7장 × 2줄, 넓은 화면: 한 줄).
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
  availableWidth,
}: HandFanProps) {
  if (view.hand.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>손에 남은 카드가 없습니다</Text>
      </View>
    );
  }

  // PLAY 단계에서 다른 사람 차례(WAITING)일 때도 카드를 미리 골라 둘 수 있다.
  // (실제 제출은 내 차례가 됐을 때만 가능) — 선택 자체는 언제든 토글된다.
  const canPreSelect =
    !disabled && view.phase === 'PLAY' && view.status === 'WAITING' && view.hand.length > 0;
  const canInteract = exchangeMode || playableIds.size > 0 || canPreSelect;
  const layout = computeHandLayout(view.hand.length, availableWidth);
  // 폰 폭에서는 손패 위 여백을 줄여 테이블(트릭 영역)에 세로 공간을 더 준다
  const compactHand = availableWidth !== undefined && availableWidth > 0 && availableWidth < 520;
  const rows: Card[][] = [];
  for (let i = 0; i < view.hand.length; i += layout.columns) {
    rows.push(view.hand.slice(i, i + layout.columns));
  }

  return (
    <View style={[styles.wrap, compactHand && styles.wrapCompact]}>
      {rows.map((row, rowIndex) => (
        <View key={`row-${rowIndex}`} style={styles.row}>
          {row.map((card) => {
            const selected = selectedIds.includes(card.id);
            const playable = exchangeMode ? false : playableIds.has(card.id);
            const slotLabel = slotLabels?.[card.id];
            return (
              <View key={card.id} style={styles.cardSlot}>
                <PlayingCard
                  card={card}
                  width={layout.cardWidth}
                  selected={selected}
                  playable={playable && !selected}
                  dimmed={!exchangeMode && !playable && !selected}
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
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  wrapCompact: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs + 2,
    gap: spacing.xs + 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: CARD_GAP,
  },
  cardSlot: {
    alignItems: 'center',
  },
  slotTag: {
    position: 'absolute',
    top: -19,
    backgroundColor: colors.gold,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    zIndex: 40,
  },
  slotTagText: {
    color: '#2A1E05',
    fontSize: font.xxs,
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
