import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { colors, font, radius, spacing } from '../theme';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'gold' | 'danger';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  small?: boolean;
  /** 라벨 앞에 붙는 짧은 기호 (이모지/문자) */
  icon?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  testID?: string;
}

const BACKGROUND: Record<ButtonVariant, string> = {
  primary: colors.accent,
  secondary: colors.surfaceHigh,
  ghost: colors.transparent,
  gold: colors.gold,
  danger: colors.danger,
};

const TEXT_COLOR: Record<ButtonVariant, string> = {
  primary: '#06231A',
  secondary: colors.text,
  ghost: colors.textMuted,
  gold: '#2A1E05',
  danger: colors.white,
};

const BORDER_COLOR: Record<ButtonVariant, string> = {
  primary: colors.accent,
  secondary: colors.border,
  ghost: colors.borderSoft,
  gold: colors.gold,
  danger: colors.danger,
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  small = false,
  icon,
  style,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        small && styles.small,
        {
          backgroundColor: BACKGROUND[variant],
          borderColor: BORDER_COLOR[variant],
          opacity: isDisabled ? 0.42 : pressed ? 0.82 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={TEXT_COLOR[variant]} />
      ) : (
        <Text
          numberOfLines={1}
          style={[styles.label, small && styles.labelSmall, { color: TEXT_COLOR[variant] }]}
        >
          {icon ? `${icon}  ${label}` : label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  small: {
    minHeight: 34,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.sm,
  },
  label: {
    fontSize: font.md,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  labelSmall: {
    fontSize: font.sm,
  },
});
