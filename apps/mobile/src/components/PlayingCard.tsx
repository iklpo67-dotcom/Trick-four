import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Card } from '@trickfour/game-engine';

import { cardFace, colors, font, pointsLabel, radius } from '../theme';

export type PlayingCardSize = 'xs' | 'sm' | 'md' | 'lg';

export interface PlayingCardProps {
  card?: Card | null;
  /** 뒷면(비공개) 표시 */
  faceDown?: boolean;
  size?: PlayingCardSize;
  selected?: boolean;
  /** 합법 수 하이라이트 */
  playable?: boolean;
  dimmed?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

interface CardMetrics {
  w: number;
  h: number;
  corner: number;
  cornerSuit: number;
  symbol: number;
  note: number;
  point: number;
  pad: number;
}

const METRICS: Record<PlayingCardSize, CardMetrics> = {
  xs: { w: 28, h: 40, corner: 9, cornerSuit: 8, symbol: 13, note: 0, point: 0, pad: 2 },
  sm: { w: 38, h: 54, corner: 11, cornerSuit: 10, symbol: 18, note: 0, point: 0, pad: 3 },
  md: { w: 50, h: 72, corner: 15, cornerSuit: 11, symbol: 24, note: 7, point: 8, pad: 4 },
  lg: { w: 60, h: 86, corner: 17, cornerSuit: 12, symbol: 28, note: 8, point: 9, pad: 5 },
};

/**
 * PlayingCard — 해·달·별·구름 4문양 + 참새·개·봉황·용 특수패를
 * 색·기호·한국어 라벨로 이중/삼중 구분해 표현하는 자체 카드 컴포넌트.
 */
export function PlayingCard({
  card,
  faceDown = false,
  size = 'md',
  selected = false,
  playable = false,
  dimmed = false,
  onPress,
  disabled = false,
  style,
}: PlayingCardProps) {
  const m = METRICS[size];
  const interactive = typeof onPress === 'function' && !disabled;

  if (faceDown || !card) {
    return (
      <View
        accessibilityLabel="카드 뒷면"
        style={[
          styles.base,
          {
            width: m.w,
            height: m.h,
            borderRadius: Math.max(4, m.w * 0.14),
            backgroundColor: colors.cardBack,
            borderColor: colors.cardBackEdge,
            padding: m.pad,
          },
          style,
        ]}
      >
        <View style={[styles.backInner, { borderRadius: Math.max(3, m.w * 0.09) }]}>
          <Text style={[styles.backSymbol, { fontSize: Math.max(9, m.symbol * 0.6) }]}>✦</Text>
        </View>
      </View>
    );
  }

  const face = cardFace(card);
  const points = pointsLabel(face.points);
  const borderColor = selected
    ? colors.gold
    : playable
      ? colors.accent
      : face.isSpecial
        ? face.color
        : colors.cardFaceEdge;
  const borderWidth = selected || playable ? 2.2 : 1;

  const body = (
    <>
      {face.isSpecial ? (
        <>
          <Text numberOfLines={1} style={[styles.specialCorner, { fontSize: m.corner - 2, color: face.color, maxWidth: m.w - m.pad * 2 }]}>
            {face.corner}
          </Text>
          <Text style={[styles.centerSymbol, { fontSize: m.symbol + 4 }]}>{face.symbol}</Text>
          {m.note > 0 && face.note ? (
            <Text numberOfLines={1} style={[styles.note, { fontSize: m.note, color: face.color }]}>
              {face.note}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <View style={styles.cornerRow}>
            <Text style={[styles.rank, { fontSize: m.corner, color: '#1C1B17' }]}>{face.corner}</Text>
            <Text style={[styles.suitSmall, { fontSize: m.cornerSuit, color: face.color }]}>{face.symbol}</Text>
          </View>
          <Text style={[styles.centerSymbol, { fontSize: m.symbol, color: face.color }]}>{face.symbol}</Text>
          <Text style={[styles.bottomRank, { fontSize: m.corner, color: face.color }]}>{face.corner}</Text>
        </>
      )}
      {points && m.point > 0 ? (
        <View style={[styles.pointChip, { backgroundColor: face.points > 0 ? colors.gold : colors.rival }]}>
          <Text style={[styles.pointText, { fontSize: m.point }]}>{points}</Text>
        </View>
      ) : null}
    </>
  );

  const containerStyle = [
    styles.base,
    {
      width: m.w,
      height: m.h,
      borderRadius: Math.max(4, m.w * 0.14),
      backgroundColor: face.isSpecial ? face.tint : colors.cardFace,
      borderColor,
      borderWidth,
      padding: m.pad,
      opacity: dimmed ? 0.34 : 1,
    },
    selected && styles.selected,
    style,
  ];

  const label = `${face.name}${points ? ` (${points}점)` : ''}${playable ? ', 낼 수 있음' : ''}${selected ? ', 선택됨' : ''}`;

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected, disabled: disabled || !interactive }}
        hitSlop={size === 'md' || size === 'lg' ? 2 : 4}
        style={({ pressed }) => [containerStyle, pressed && interactive ? { opacity: 0.85 } : null]}
      >
        {body}
      </Pressable>
    );
  }

  return (
    <View accessible accessibilityLabel={label} style={containerStyle}>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'visible',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  selected: {
    transform: [{ translateY: -10 }],
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 8,
  },
  cornerRow: {
    position: 'absolute',
    top: 2,
    left: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
  },
  rank: {
    fontWeight: '900',
    lineHeight: undefined,
  },
  suitSmall: {
    fontWeight: '700',
  },
  centerSymbol: {
    fontWeight: '700',
    textAlign: 'center',
  },
  bottomRank: {
    position: 'absolute',
    bottom: 1,
    right: 4,
    fontWeight: '800',
    opacity: 0.85,
  },
  specialCorner: {
    position: 'absolute',
    top: 2,
    left: 3,
    fontWeight: '900',
  },
  note: {
    position: 'absolute',
    bottom: 2,
    fontWeight: '700',
    textAlign: 'center',
  },
  pointChip: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 18,
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointText: {
    color: '#1B1403',
    fontWeight: '900',
  },
  backInner: {
    flex: 1,
    width: '100%',
    borderWidth: 1,
    borderColor: colors.cardBackPattern,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backSymbol: {
    color: colors.cardBackPattern,
    fontWeight: '900',
  },
});

export const playingCardFont = font;
