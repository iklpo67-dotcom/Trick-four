import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { appController } from '../state/appController';
import { colors, font, radius, spacing } from '../theme';

type NavKey = 'home' | 'ranking' | 'clan' | 'settings';

const ITEMS: readonly { key: NavKey; label: string; icon: string }[] = [
  { key: 'home', label: '홈', icon: '🏠' },
  { key: 'ranking', label: '랭킹', icon: '🏆' },
  { key: 'clan', label: '클랜', icon: '🛡️' },
  { key: 'settings', label: '설정', icon: '⚙️' },
];

export function BottomNav({ active }: { active: NavKey }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
      {ITEMS.map((item) => {
        const selected = item.key === active;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}
            onPress={() => appController.navigate(item.key)}
            style={({ pressed }) => [styles.item, selected && styles.itemActive, pressed && { opacity: 0.75 }]}
          >
            <Text style={styles.icon}>{item.icon}</Text>
            <Text numberOfLines={1} style={[styles.label, selected && styles.labelActive]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.bgDeep,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
    gap: spacing.xs,
  },
  item: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    paddingVertical: spacing.xs,
  },
  itemActive: {
    backgroundColor: colors.surfaceAlt,
  },
  icon: {
    fontSize: font.lg,
  },
  label: {
    color: colors.textDim,
    fontSize: font.xxs + 1,
    fontWeight: '700',
    marginTop: 1,
    textAlign: 'center',
  },
  labelActive: {
    color: colors.goldSoft,
  },
});
