import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';

const AUTO_DISMISS_MS = 4200;

/** 전역 공지 토스트 (성공/안내/오류) */
export function Toast() {
  const state = useAppState();
  const notice = state.notice;
  const insets = useSafeAreaInsets();
  const noticeId = notice?.id ?? null;

  useEffect(() => {
    if (noticeId === null) return;
    const timer = setTimeout(() => appController.dismissNotice(noticeId), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [noticeId]);

  if (!notice) return null;

  const backgroundColor =
    notice.kind === 'error' ? colors.danger : notice.kind === 'success' ? colors.accent : colors.surfaceHigh;
  const textColor = notice.kind === 'success' ? '#06231A' : colors.text;

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + spacing.sm }]}>
      <Pressable
        accessibilityRole="alert"
        accessibilityLabel={notice.text}
        onPress={() => appController.dismissNotice(notice.id)}
        style={[styles.toast, { backgroundColor }]}
      >
        <Text style={[styles.text, { color: textColor }]}>{notice.text}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    zIndex: 200,
    elevation: 20,
    alignItems: 'center',
  },
  toast: {
    maxWidth: 520,
    width: '100%',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  text: {
    fontSize: font.sm,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 19,
  },
});
