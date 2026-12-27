import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { LeagueRules, MaxGamesMode, PartnerLimitMode } from '@trickfour/game-engine';
import { colors, font, radius, spacing } from '../theme';

export interface LeagueRuleEditorProps {
  rules: LeagueRules;
  onChange: (next: LeagueRules) => void;
  teamCount: number;
  lastRoundStart: number | null;
  onLastRoundStartChange: (value: number | null) => void;
  endsAt: string;
  onEndsAtChange: (value: string) => void;
}

/** 리그 생성·수정 모달에서 실제 내전 규정을 편집하는 공용 폼 */
export function LeagueRuleEditor({
  rules,
  onChange,
  teamCount,
  lastRoundStart,
  onLastRoundStartChange,
  endsAt,
  onEndsAtChange,
}: LeagueRuleEditorProps) {
  const setInt = (
    key:
      | 'winPoints'
      | 'lossPoints'
      | 'drawPoints'
      | 'dexBonusFull'
      | 'dexBonusExcludingRemoved'
      | 'milestoneGames'
      | 'milestoneBonus'
      | 'priorityQueueMinutes'
      | 'disasterScoreThreshold',
    raw: string,
  ) => {
    const digits = raw.replace(/[^0-9-]/g, '');
    const value = digits === '' || digits === '-' ? 0 : Number(digits);
    if (!Number.isFinite(value)) return;
    onChange({ ...rules, [key]: Math.trunc(value) });
  };
  const setNullable = (key: 'maxGamesPerPartnerPerDay' | 'maxGamesPerPlayer', raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    onChange({ ...rules, [key]: digits === '' ? null : Math.max(1, Number(digits)) });
  };
  const setMode = (key: 'partnerLimitMode' | 'maxGamesMode', mode: PartnerLimitMode | MaxGamesMode) => {
    onChange({ ...rules, [key]: mode });
  };

  return (
    <View style={styles.root}>
      <Text style={styles.heading}>리그 규정 설정</Text>
      <Text style={styles.hint}>
        승리·패배·도감·마일스톤·깐부 반복·최대 판수·선대기·재난 기준을 리그에 맞게 조정합니다. 비워 두면 무제한입니다.
      </Text>

      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <Text style={styles.label}>승리 포인트</Text>
          <TextInput
            value={String(rules.winPoints)}
            onChangeText={(text) => setInt('winPoints', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="승리 포인트"
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.label}>패배 포인트</Text>
          <TextInput
            value={String(rules.lossPoints)}
            onChangeText={(text) => setInt('lossPoints', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="패배 포인트"
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.label}>무승부</Text>
          <TextInput
            value={String(rules.drawPoints)}
            onChangeText={(text) => setInt('drawPoints', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="무승부 포인트"
          />
        </View>
      </View>

      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <Text style={styles.label}>도감 완성 보너스</Text>
          <TextInput
            value={String(rules.dexBonusFull)}
            onChangeText={(text) => setInt('dexBonusFull', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="도감 완성 보너스"
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.label}>탈주·강퇴 제외 도감</Text>
          <TextInput
            value={String(rules.dexBonusExcludingRemoved)}
            onChangeText={(text) => setInt('dexBonusExcludingRemoved', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="탈주 강퇴 제외 도감 보너스"
          />
        </View>
      </View>

      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <Text style={styles.label}>마일스톤 경기 수</Text>
          <TextInput
            value={String(rules.milestoneGames)}
            onChangeText={(text) => setInt('milestoneGames', text)}
            keyboardType="number-pad"
            style={styles.input}
            accessibilityLabel="마일스톤 경기 수"
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.label}>마일스톤 보너스</Text>
          <TextInput
            value={String(rules.milestoneBonus)}
            onChangeText={(text) => setInt('milestoneBonus', text)}
            keyboardType="numbers-and-punctuation"
            style={styles.input}
            accessibilityLabel="마일스톤 보너스"
          />
        </View>
      </View>

      <Text style={styles.label}>깐부(파트너) 하루 제한 — KST 00:00 리셋 · 빈칸=무제한</Text>
      <TextInput
        value={rules.maxGamesPerPartnerPerDay === null ? '' : String(rules.maxGamesPerPartnerPerDay)}
        onChangeText={(text) => setNullable('maxGamesPerPartnerPerDay', text)}
        placeholder="예: 2"
        placeholderTextColor={colors.textDim}
        keyboardType="number-pad"
        style={styles.input}
        accessibilityLabel="깐부 하루 제한"
      />
      <View style={styles.chipRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: rules.partnerLimitMode === 'block' }}
          onPress={() => setMode('partnerLimitMode', 'block')}
          style={[styles.chip, rules.partnerLimitMode === 'block' && styles.chipActive]}
        >
          <Text style={[styles.chipText, rules.partnerLimitMode === 'block' && styles.chipTextActive]}>
            초과 조합 차단
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: rules.partnerLimitMode === 'penalty' }}
          onPress={() => setMode('partnerLimitMode', 'penalty')}
          style={[styles.chip, rules.partnerLimitMode === 'penalty' && styles.chipActive]}
        >
          <Text style={[styles.chipText, rules.partnerLimitMode === 'penalty' && styles.chipTextActive]}>
            페널티(승 -8 / 패 -5)
          </Text>
        </Pressable>
      </View>

      <Text style={styles.label}>개인 최대 판수 — 빈칸=무제한</Text>
      <TextInput
        value={rules.maxGamesPerPlayer === null ? '' : String(rules.maxGamesPerPlayer)}
        onChangeText={(text) => setNullable('maxGamesPerPlayer', text)}
        placeholder="예: 80"
        placeholderTextColor={colors.textDim}
        keyboardType="number-pad"
        style={styles.input}
        accessibilityLabel="개인 최대 판수"
      />
      <View style={styles.chipRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: rules.maxGamesMode === 'block' }}
          onPress={() => setMode('maxGamesMode', 'block')}
          style={[styles.chip, rules.maxGamesMode === 'block' && styles.chipActive]}
        >
          <Text style={[styles.chipText, rules.maxGamesMode === 'block' && styles.chipTextActive]}>
            도달 시 매칭 차단
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: rules.maxGamesMode === 'penalty' }}
          onPress={() => setMode('maxGamesMode', 'penalty')}
          style={[styles.chip, rules.maxGamesMode === 'penalty' && styles.chipActive]}
        >
          <Text style={[styles.chipText, rules.maxGamesMode === 'penalty' && styles.chipTextActive]}>
            초과 1판당 -10
          </Text>
        </Pressable>
      </View>

      <View style={styles.twoCol}>
        <View style={styles.flex}>
          <Text style={styles.label}>선대기 기준(분)</Text>
          <TextInput
            value={String(rules.priorityQueueMinutes)}
            onChangeText={(text) => setInt('priorityQueueMinutes', text)}
            keyboardType="number-pad"
            style={styles.input}
            accessibilityLabel="선대기 기준 시간"
          />
        </View>
        <View style={styles.flex}>
          <Text style={styles.label}>재난 무효 기준 점수 차</Text>
          <TextInput
            value={String(rules.disasterScoreThreshold)}
            onChangeText={(text) => setInt('disasterScoreThreshold', text)}
            keyboardType="number-pad"
            style={styles.input}
            accessibilityLabel="재난 무효 기준 점수 차"
          />
        </View>
      </View>

      <Text style={styles.label}>마지막 픽 시작 조 — 1조부터 {Math.max(1, teamCount)}조 · 빈칸=기본 순서</Text>
      <TextInput
        value={lastRoundStart === null ? '' : String(lastRoundStart + 1)}
        onChangeText={(text) => {
          const digits = text.replace(/[^0-9]/g, '');
          if (digits === '') {
            onLastRoundStartChange(null);
            return;
          }
          const n = Number(digits);
          if (Number.isInteger(n) && n >= 1 && n <= teamCount) onLastRoundStartChange(n - 1);
        }}
        placeholder={`예: 3 (4조 중 마지막 픽을 3조부터)`}
        placeholderTextColor={colors.textDim}
        keyboardType="number-pad"
        style={styles.input}
        accessibilityLabel="마지막 픽 시작 조"
      />

      <Text style={styles.label}>리그 종료 시각(선택, ISO) — 이전에 시작된 경기는 모두 인정</Text>
      <TextInput
        value={endsAt}
        onChangeText={onEndsAtChange}
        placeholder="예: 2027-01-10T14:00:00.000Z (비우면 종료일 기준)"
        placeholderTextColor={colors.textDim}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        accessibilityLabel="리그 종료 시각"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  heading: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginTop: spacing.sm,
  },
  hint: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 16,
    marginBottom: spacing.xs,
  },
  label: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '800',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.text,
    paddingHorizontal: spacing.md,
    fontSize: font.sm,
  },
  twoCol: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  chipActive: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
  },
  chipTextActive: {
    color: colors.goldSoft,
    fontWeight: '900',
  },
});
