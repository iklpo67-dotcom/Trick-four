import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { RULE_SUMMARY } from '../legal/rulesSummary';
import { colors, font, radius, spacing } from '../theme';

/** 룰 요약 섹션 목록 (설정 화면 · 홈 룰 카드 공용) */
export function RuleSummaryList() {
  return (
    <View style={styles.list}>
      {RULE_SUMMARY.map((section) => (
        <View key={section.title} style={styles.section}>
          <Text style={styles.sectionTitle}>{section.title}</Text>
          <Text style={styles.tagline}>{section.tagline}</Text>
          {section.lines.map((line) => (
            <Text key={line} style={styles.line}>
              • {line}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

/** 홈/로비용 접이식 룰 요약 카드 — 기본은 접힌 상태, 누르면 펼쳐진다 */
export function RuleSummaryCard({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel="룰 요약 펼치기 또는 접기"
        accessibilityState={{ expanded: open }}
        style={styles.head}
      >
        <View style={styles.flex}>
          <Text style={styles.cardTitle}>📖 룰 요약 — 30초 퀵 가이드</Text>
          <Text style={styles.teaser}>라지티츄·스몰티츄 콜 · 특수패 4종(참새·개·봉황·용) · 폭탄 · 원투</Text>
        </View>
        <Text style={styles.toggle}>{open ? '접기 ▲' : '펼치기 ▼'}</Text>
      </Pressable>
      {open ? <RuleSummaryList /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  flex: {
    flex: 1,
  },
  cardTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '900',
  },
  teaser: {
    color: colors.textDim,
    fontSize: font.xxs,
    marginTop: 2,
    lineHeight: 15,
  },
  toggle: {
    color: colors.gold,
    fontSize: font.xs,
    fontWeight: '800',
  },
  list: {
    gap: spacing.xs,
  },
  section: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
    gap: 3,
    marginTop: spacing.xs,
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
  },
  tagline: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '800',
    marginBottom: 2,
  },
  line: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 17,
  },
});
