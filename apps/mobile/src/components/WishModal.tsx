import { Pressable, StyleSheet, Text, View } from 'react-native';

import { rankLabel } from '@trickfour/game-engine';

import { colors, font, radius, spacing } from '../theme';
import { Button } from './Button';
import { ModalSheet } from './ModalSheet';

const WISH_RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as const;

export interface WishModalProps {
  visible: boolean;
  onSelect: (rank: number | null) => void;
  onCancel: () => void;
}

/** 마작(참새)을 낼 때 소원 랭크(2~A)를 고르는 모달 — 선택 사항(소원 없음 가능) */
export function WishModal({ visible, onSelect, onCancel }: WishModalProps) {
  return (
    <ModalSheet
      visible={visible}
      title="🌟 소원 선언"
      subtitle="참새를 냈습니다. 원하는 일반 랭크를 하나 고르면, 상대가 그 랭크를 낼 수 있을 때까지 소원이 유지됩니다. (선택)"
      footer={
        <>
          <Button label="소원 없음" variant="secondary" style={{ flex: 1 }} onPress={() => onSelect(null)} />
          <Button label="취소" variant="ghost" style={{ flex: 1 }} onPress={onCancel} />
        </>
      }
    >
      <View style={styles.grid}>
        {WISH_RANKS.map((rank) => (
          <Pressable
            key={rank}
            accessibilityRole="button"
            accessibilityLabel={`소원 ${rankLabel(rank)}`}
            onPress={() => onSelect(rank)}
            style={({ pressed }) => [styles.rankButton, pressed && { opacity: 0.75 }]}
          >
            <Text style={styles.rankText}>{rankLabel(rank)}</Text>
          </Pressable>
        ))}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  rankButton: {
    width: 58,
    height: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    color: colors.goldSoft,
    fontSize: font.lg,
    fontWeight: '900',
  },
});
