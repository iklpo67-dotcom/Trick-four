import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Seat } from '@trickfour/game-engine';

import { colors, font, radius, spacing } from '../theme';
import { ModalSheet } from './ModalSheet';

export interface DragonGiftModalProps {
  visible: boolean;
  opponents: readonly { seat: Seat; nickname: string }[];
  onSelect: (seat: Seat) => void;
}

/** 용이 이긴 트릭을 상대 팀 한 명에게 양도하는 모달 (취소 불가 — 상대만 선택) */
export function DragonGiftModal({ visible, opponents, onSelect }: DragonGiftModalProps) {
  return (
    <ModalSheet
      visible={visible}
      title="🐉 용의 트릭 양도"
      subtitle="용으로 이긴 트릭(+25점 포함)을 상대 팀 한 명에게 넘겨야 합니다. 파트너에게는 양도할 수 없습니다."
    >
      <View style={styles.list}>
        {opponents.map((opponent) => (
          <Pressable
            key={opponent.seat}
            accessibilityRole="button"
            accessibilityLabel={`${opponent.nickname}에게 양도`}
            onPress={() => onSelect(opponent.seat)}
            style={({ pressed }) => [styles.option, pressed && { opacity: 0.8 }]}
          >
            <View style={styles.relationPill}>
              <Text style={styles.relationText}>상대</Text>
            </View>
            <Text style={styles.optionName} numberOfLines={1}>
              {opponent.nickname}
            </Text>
            <Text style={styles.optionArrow}>양도 →</Text>
          </Pressable>
        ))}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.rival,
    backgroundColor: colors.rivalSurface,
  },
  relationPill: {
    backgroundColor: colors.rival,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  relationText: {
    color: '#2A0F08',
    fontSize: font.xxs,
    fontWeight: '900',
  },
  optionName: {
    flex: 1,
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
  },
  optionArrow: {
    color: colors.rival,
    fontSize: font.sm,
    fontWeight: '800',
  },
});
