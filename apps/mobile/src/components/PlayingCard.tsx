import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Card } from '@trickfour/game-engine';

import { cardFace, colors, font, pointsLabel, radius } from '../theme';

export type PlayingCardSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface PlayingCardProps {
  card?: Card | null;
  /** 뒷면(비공개) 표시 */
  faceDown?: boolean;
  size?: PlayingCardSize;
  /**
   * 카드 너비(px)를 직접 지정. 손패처럼 화면 폭에 맞춰 7장을 딱 맞게 펼칠 때 사용한다.
   * 지정하면 size 프리셋보다 우선하며, 높이·글자 크기·기호가 비율에 맞춰 함께 조정된다.
   */
  width?: number;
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
  /** 일반 카드 랭크 글자 크기 */
  rank: number;
  /** 카드 상단 문양 기호 크기 */
  suit: number;
  /** 특수패 중앙 아이콘 크기 */
  specialIcon: number;
  /** 특수패 상단 이름 크기 */
  corner: number;
  /** 특수패 하단 짧은 설명 (좁은 카드에서는 0) */
  note: number;
  /** 점수 칩 글자 크기 (0이면 표시하지 않음) */
  point: number;
  pad: number;
  borderRadius: number;
  pointMargin: number;
}

/** 프리셋 너비 — 카드 비율은 가로:세로 ≈ 1 : 1.45 (티츄비 카드처럼 세로로 긴 비율) */
const SIZE_WIDTH: Record<PlayingCardSize, number> = {
  xs: 30,
  sm: 40,
  md: 52,
  lg: 66,
  xl: 82,
};

function metricsForWidth(rawWidth: number): CardMetrics {
  const w = Math.round(rawWidth);
  const h = Math.round(w * 1.45);
  return {
    w,
    h,
    rank: Math.max(13, Math.round(w * 0.44)),
    suit: Math.max(10, Math.round(w * 0.30)),
    specialIcon: Math.max(15, Math.round(w * 0.46)),
    corner: Math.max(9, Math.round(w * 0.23)),
    note: w >= 40 ? Math.max(7, Math.round(w * 0.155)) : 0,
    point: w >= 36 ? Math.max(7, Math.round(w * 0.16)) : 0,
    pad: Math.max(2, Math.round(w * 0.06)),
    borderRadius: Math.max(6, Math.round(w * 0.13)),
    pointMargin: Math.max(1, Math.round(w * 0.04)),
  };
}

/**
 * PlayingCard — 해·달·별·구름 4문양 + 참새·개·봉황·용 특수패를
 * 밝고 깨끗한 카드 면 위에 문양 색·기호·굵은 숫자로 명확히 구분해 표현하는 자체 카드 컴포넌트.
 *
 * 레이아웃은 티츄비(tichu.be) 카드처럼 단순·평면적으로 구성했다:
 * - 일반 카드: 상단 문양 기호 + 가운데 큰 랭크(문양별 선명한 색)
 * - 특수패: 밝은 파스텔 면 + 상단 이름 + 큰 아이콘 + 짧은 설명
 * - 점수 카드(5·10·K·용·봉황)는 우하단 점수 칩으로 강조
 */
export function PlayingCard({
  card,
  faceDown = false,
  size = 'md',
  width,
  selected = false,
  playable = false,
  dimmed = false,
  onPress,
  disabled = false,
  style,
}: PlayingCardProps) {
  const m = metricsForWidth(width ?? SIZE_WIDTH[size]);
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
            borderRadius: m.borderRadius,
            backgroundColor: colors.cardBack,
            borderColor: colors.cardBackEdge,
            padding: m.pad,
          },
          style,
        ]}
      >
        <View style={[styles.backInner, { borderRadius: Math.max(3, m.borderRadius - 2) }]}>
          <Text style={[styles.backSymbol, { fontSize: Math.max(10, m.suit * 0.8) }]}>✦</Text>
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
  const borderWidth = selected ? 3 : playable ? 2.4 : 1;

  const body = (
    <>
      {face.isSpecial ? (
        <>
          <Text
            numberOfLines={1}
            style={[styles.specialCorner, { fontSize: m.corner, color: face.color, maxWidth: m.w - m.pad * 2 }]}
          >
            {face.corner}
          </Text>
          <Text style={[styles.centerSymbol, { fontSize: m.specialIcon, lineHeight: m.specialIcon * 1.15 }]}>
            {face.symbol}
          </Text>
          {m.note > 0 && face.note && !(points && m.point > 0) ? (
            <Text numberOfLines={1} style={[styles.note, { fontSize: m.note, color: face.color }]}>
              {face.note}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <Text style={[styles.suitTop, { fontSize: m.suit, color: face.color, lineHeight: m.suit * 1.1 }]}>
            {face.symbol}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.rank, { fontSize: m.rank, color: face.color, lineHeight: m.rank * 1.05 }]}
          >
            {face.corner}
          </Text>
        </>
      )}
      {points && m.point > 0 ? (
        <View
          style={[
            styles.pointChip,
            {
              bottom: m.pointMargin,
              right: m.pointMargin,
              minWidth: m.point + 9,
              paddingHorizontal: Math.max(2, Math.round(m.point * 0.28)),
              paddingVertical: 1,
              backgroundColor: face.points > 0 ? colors.gold : colors.rival,
            },
          ]}
        >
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
      borderRadius: m.borderRadius,
      backgroundColor: face.isSpecial ? face.tint : colors.cardFace,
      borderColor,
      borderWidth,
      padding: m.pad,
      opacity: dimmed && !selected ? 0.78 : 1,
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
    shadowOpacity: 0.28,
    shadowRadius: 2.5,
    shadowOffset: { width: 0, height: 1.5 },
    elevation: 3,
  },
  selected: {
    transform: [{ translateY: -14 }],
    shadowOpacity: 0.5,
    shadowRadius: 7,
    elevation: 10,
    zIndex: 30,
  },
  suitTop: {
    fontWeight: '800',
    textAlign: 'center',
  },
  rank: {
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  centerSymbol: {
    fontWeight: '700',
    textAlign: 'center',
  },
  specialCorner: {
    fontWeight: '900',
    textAlign: 'center',
  },
  note: {
    fontWeight: '700',
    textAlign: 'center',
  },
  pointChip: {
    position: 'absolute',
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
