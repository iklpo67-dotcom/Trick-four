import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { Button } from '../components/Button';
import { LegalSheet } from '../components/LegalSheet';
import { ModalSheet } from '../components/ModalSheet';
import { LEGAL_DOCUMENTS, LEGAL_DOCUMENT_ORDER, type LegalDocumentKey } from '../legal/documents';
import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { BRAND, colors, font, radius, spacing } from '../theme';
import { maskedWsUrl } from '../net/config';

const SERVER_PRESETS: readonly { label: string; url: string; hint: string }[] = [
  { label: 'Android 에뮬레이터', url: 'http://10.0.2.2:2567', hint: 'PC의 localhost:2567' },
  { label: 'iOS 시뮬레이터 / 웹', url: 'http://localhost:2567', hint: '같은 기기에서 실행' },
  { label: '실기기 (LAN IP 예시)', url: 'http://192.168.0.10:2567', hint: 'PC의 실제 LAN IP로 바꿔 입력' },
];

const RULE_SUMMARY: readonly { title: string; lines: readonly string[] }[] = [
  {
    title: '🎴 구성',
    lines: [
      '56장 = 해·달·별·구름 4문양 × 2~A (52장) + 특수패 4장(참새·개·봉황·용)',
      '4명 2:2 팀전 — 마주보는 좌석이 같은 팀, 목표 1000점',
      '카드 점수: 5 = +5, 10 · K = +10, 용 = +25, 봉황 = −25 (덱 합계 100점)',
    ],
  },
  {
    title: '📣 콜',
    lines: [
      '그랜드 콜: 8장 배분 직후 선언, 첫 아웃이면 +200 / 아니면 −200',
      '스몰 콜: 교환 후 ~ 첫 카드를 내기 전까지 선언, 첫 아웃이면 +100 / 아니면 −100',
      '그랜드와 스몰은 동시에 선언할 수 없습니다.',
    ],
  },
  {
    title: '🔁 카드 교환',
    lines: [
      '6장을 더 받아 14장이 되면 왼쪽(이전)·팀원·오른쪽(다음)에게 각 1장을 동시에 교환',
      '4명 모두 제출해야 카드가 이동합니다.',
    ],
  },
  {
    title: '🃏 족보',
    lines: [
      '싱글 · 페어 · 트리플 · 풀하우스 · 연속 페어(계단) · 스트레이트(5장 이상)',
      '폭탄: 포카드, 같은 문양 5장 이상 연속(스트레이트 플러시) — 어떤 비폭탄도 이깁니다',
      '차례가 아니어도 폭탄으로 끼어들 수 있습니다(오프턴 폭탄).',
    ],
  },
  {
    title: '✨ 특수패',
    lines: [
      '참새(마작): 단일 1 또는 스트레이트 1 — 낼 때 소원 랭크(2~A)를 선언할 수 있음',
      '개: 리드로만 — 즉시 트릭 종료, 파트너가 다음 리드',
      '봉황: 조합에서는 와일드(2~A 한 장 대체), 단일로는 직전 카드 +0.5 (용은 못 이김)',
      '용: 단일 최강(15) — 이긴 트릭은 상대 팀 한 명에게 양도, 봉황은 못 이김',
    ],
  },
  {
    title: '🏁 라운드 종료',
    lines: [
      '3명이 아웃하면 종료 — 꼴찌의 남은 손패는 상대 팀, 꼴찌가 모은 트릭은 첫 아웃 팀에 귀속',
      '같은 팀이 1·2등으로 아웃(더블 승리)하면 즉시 종료, 200점 고정',
      '소원은 이행될 때까지 유지되고, 이행할 수 있는 차례 플레이어는 패스할 수 없습니다.',
    ],
  },
];

/** 설정 — 서버 주소, 진동/효과 옵션, 룰 요약, 계정 삭제 안내/로컬 데이터 삭제 */
export function SettingsScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const { settings } = state;

  const [serverInput, setServerInput] = useState(settings.serverUrl);
  const [nicknameInput, setNicknameInput] = useState(settings.nickname);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocumentKey | null>(null);

  useEffect(() => {
    setServerInput(settings.serverUrl);
  }, [settings.serverUrl]);

  useEffect(() => {
    setNicknameInput(settings.nickname);
  }, [settings.nickname]);

  const handleTest = async () => {
    setBusy('test');
    setTestResult(null);
    try {
      const result = await appController.testServerUrl(serverInput);
      setTestResult(result);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveServer = async () => {
    setBusy('saveServer');
    try {
      const result = await appController.saveSettings({ serverUrl: serverInput });
      if (result.ok) appController.showNotice('서버 주소를 저장했습니다.', 'success');
      else appController.showNotice(result.message ?? '서버 주소를 저장하지 못했습니다.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveNickname = async () => {
    setBusy('nickname');
    try {
      const result = await appController.saveSettings({ nickname: nicknameInput });
      if (result.ok) appController.showNotice('닉네임을 저장했습니다. 세션 재발급을 누르면 새 닉네임이 적용됩니다.', 'success');
      else appController.showNotice(result.message ?? '닉네임을 저장하지 못했습니다.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleReissue = async () => {
    setBusy('reissue');
    try {
      const result = await appController.reissueSession();
      appController.showNotice(result.message, result.ok ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleToggle = (key: 'haptics' | 'effects') => {
    void appController.saveSettings({ [key]: !settings[key] });
  };

  /** 계정 삭제 — 서버 세션이 있으면 DELETE /account 후 로컬 데이터 삭제, 없으면 로컬만 삭제 */
  const handleDeleteAccount = async () => {
    setConfirmDelete(false);
    setBusy('delete');
    try {
      await appController.deleteAccount();
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>설정</Text>
        <Text style={styles.subtitle}>서버 주소·피드백 옵션·룰 요약·계정 안내</Text>

        {/* 서버 주소 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🌐 서버 주소 (개발용)</Text>
          <Text style={styles.cardDesc}>
            Android 에뮬레이터는 10.0.2.2, iOS 시뮬레이터/웹은 localhost, 실기기(Expo Go)는 PC의 LAN IP를 사용합니다.
            PC에서 먼저 `npm run dev:server`로 서버를 실행하세요.
          </Text>
          <TextInput
            value={serverInput}
            onChangeText={(text) => {
              setServerInput(text);
              setTestResult(null);
            }}
            placeholder="http://10.0.2.2:2567"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="서버 주소"
            style={styles.input}
          />
          <Text style={styles.wsUrl}>WebSocket: {maskedWsUrl(serverInput)}</Text>

          <View style={styles.presetList}>
            {SERVER_PRESETS.map((preset) => (
              <Pressable
                key={preset.url}
                onPress={() => {
                  setServerInput(preset.url);
                  setTestResult(null);
                }}
                style={({ pressed }) => [styles.preset, pressed && { opacity: 0.8 }]}
              >
                <View style={styles.flex}>
                  <Text style={styles.presetLabel}>{preset.label}</Text>
                  <Text style={styles.presetUrl}>{preset.url}</Text>
                </View>
                <Text style={styles.presetHint}>{preset.hint}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.rowButtons}>
            <Button
              label={busy === 'test' ? '확인 중…' : '연결 테스트'}
              variant="secondary"
              small
              loading={busy === 'test'}
              onPress={() => void handleTest()}
              style={styles.flex}
            />
            <Button
              label={busy === 'saveServer' ? '저장 중…' : '주소 저장'}
              variant="primary"
              small
              loading={busy === 'saveServer'}
              onPress={() => void handleSaveServer()}
              style={styles.flex}
            />
          </View>
          {testResult ? (
            <Text style={[styles.testResult, { color: testResult.ok ? colors.accent : colors.danger }]}>
              {testResult.ok ? '✓ ' : '✕ '}
              {testResult.message}
            </Text>
          ) : null}
          <Text style={styles.hint}>
            주소를 바꾸면 기존 게스트 세션은 초기화되고 새 서버에서 다시 발급됩니다.
          </Text>
        </View>

        {/* 닉네임 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>🙂 닉네임 (게스트 세션)</Text>
          <Text style={styles.cardDesc}>
            비워 두면 서버가 “게스트0000” 형식으로 자동 지정합니다. (1~24자)
          </Text>
          <TextInput
            value={nicknameInput}
            onChangeText={setNicknameInput}
            placeholder="예: 길현"
            placeholderTextColor={colors.textDim}
            maxLength={24}
            accessibilityLabel="닉네임"
            style={styles.input}
          />
          <View style={styles.rowButtons}>
            <Button
              label={busy === 'nickname' ? '저장 중…' : '닉네임 저장'}
              variant="secondary"
              small
              loading={busy === 'nickname'}
              onPress={() => void handleSaveNickname()}
              style={styles.flex}
            />
            <Button
              label={busy === 'reissue' ? '발급 중…' : '세션 재발급'}
              variant="primary"
              small
              loading={busy === 'reissue'}
              onPress={() => void handleReissue()}
              style={styles.flex}
            />
          </View>
          <Text style={styles.hint}>
            현재 세션: {state.user ? `${state.user.nickname} (${state.user.isGuest ? '게스트' : '계정'})` : '없음'}
          </Text>
        </View>

        {/* 피드백 옵션 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>📳 진동 · 효과</Text>
          <View style={styles.toggleRow}>
            <View style={styles.flex}>
              <Text style={styles.toggleLabel}>진동 피드백</Text>
              <Text style={styles.toggleDesc}>내 차례·결정 차례가 되면 짧게 진동합니다.</Text>
            </View>
            <Button
              label={settings.haptics ? '켜짐' : '꺼짐'}
              variant={settings.haptics ? 'primary' : 'secondary'}
              small
              onPress={() => handleToggle('haptics')}
              accessibilityHint="진동 피드백 켜기/끄기"
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.flex}>
              <Text style={styles.toggleLabel}>효과 강조</Text>
              <Text style={styles.toggleDesc}>선택 카드 강조·폭탄 배지 등 시각 효과를 강조합니다.</Text>
            </View>
            <Button
              label={settings.effects ? '켜짐' : '꺼짐'}
              variant={settings.effects ? 'primary' : 'secondary'}
              small
              onPress={() => handleToggle('effects')}
              accessibilityHint="시각 효과 강조 켜기/끄기"
            />
          </View>
        </View>

        {/* 룰 요약 */}
        <View style={styles.card}>
          <Pressable
            onPress={() => setRulesOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: rulesOpen }}
            style={styles.rulesHead}
          >
            <Text style={styles.cardTitle}>📖 룰 요약 카드</Text>
            <Text style={styles.rulesToggle}>{rulesOpen ? '접기 ▲' : '펼치기 ▼'}</Text>
          </Pressable>
          <Text style={styles.cardDesc}>
            자체 룰셋 {BRAND.ruleset} — 전체 규칙 문서는 저장소의 docs/RULES.md에 있습니다.
          </Text>
          {rulesOpen
            ? RULE_SUMMARY.map((section) => (
                <View key={section.title} style={styles.ruleSection}>
                  <Text style={styles.ruleTitle}>{section.title}</Text>
                  {section.lines.map((line) => (
                    <Text key={line} style={styles.ruleLine}>
                      • {line}
                    </Text>
                  ))}
                </View>
              ))
            : null}
        </View>

        {/* 약관·정책 */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>📄 약관 · 정책</Text>
          <Text style={styles.cardDesc}>
            앱 안에서 이용약관, 개인정보처리방침, 오픈소스 라이선스를 확인할 수 있습니다.
          </Text>
          <View style={styles.presetList}>
            {LEGAL_DOCUMENT_ORDER.map((key) => {
              const doc = LEGAL_DOCUMENTS[key];
              return (
                <Pressable
                  key={key}
                  onPress={() => setLegalDoc(key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${doc.title} 보기`}
                  style={({ pressed }) => [styles.preset, pressed && { opacity: 0.8 }]}
                >
                  <View style={styles.flex}>
                    <Text style={styles.presetLabel}>
                      {doc.icon} {doc.title}
                    </Text>
                    <Text style={styles.presetUrl}>최종 개정 {doc.updatedAt}</Text>
                  </View>
                  <Text style={styles.presetHint}>보기 ›</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 계정 삭제 안내 */}
        <View style={[styles.card, { borderColor: colors.danger }]}>
          <Text style={styles.cardTitle}>🗑 계정 삭제</Text>
          <Text style={styles.cardDesc}>
            {state.token
              ? '로그인 세션이 있으면 서버 계정의 레이팅·전적 이력을 삭제하고, 매치 참가 기록은 개인을 식별할 수 없도록 익명화한 뒤 이 기기의 데이터도 지웁니다.'
              : '아직 서버에 연결된 세션이 없습니다(오프라인/게스트 모드). 지금은 이 기기에 저장된 게스트 데이터만 삭제할 수 있습니다.'}
          </Text>
          <Text style={styles.hint}>
            {state.token
              ? '서버 삭제 요청은 DELETE /account 로 본인 세션 토큰과 함께 전송됩니다. 삭제 후에는 되돌릴 수 없습니다.'
              : '서버에 연결되면 같은 버튼으로 서버 계정(레이팅·전적 익명화)까지 함께 삭제할 수 있습니다.'}
          </Text>
          <Button
            label={state.token ? '계정 및 데이터 삭제' : '이 기기의 게스트 데이터 삭제'}
            variant="danger"
            small
            loading={busy === 'delete'}
            onPress={() => setConfirmDelete(true)}
          />
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            {BRAND.ko} ({BRAND.en}) v{BRAND.version} · 프로토콜 1.0.0 · 룰셋 {BRAND.ruleset}
          </Text>
          <Text style={styles.footerText}>저장소: {state.storageKind} · 게스트 세션 {state.token ? '있음' : '없음'}</Text>
          <Text style={styles.footerText}>상표·일러스트 안전: 자체 문양(해·달·별·구름)과 자체 특수패 표기만 사용</Text>
        </View>
      </ScrollView>

      <BottomNav active="settings" />

      <ModalSheet
        visible={confirmDelete}
        title={state.token ? '계정을 삭제할까요?' : '기기 데이터를 삭제할까요?'}
        subtitle={
          state.token
            ? '서버 계정의 레이팅·전적·프로필이 즉시 삭제되고 매치 참가 기록은 익명화됩니다. 이 기기에 저장된 토큰·전적·설정도 함께 지워지며 되돌릴 수 없습니다.'
            : '이 기기에 저장된 게스트 토큰·랭크 전적·설정이 모두 지워집니다. 연결된 서버 계정이 없어 서버 요청은 보내지 않습니다.'
        }
        dismissable
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button label="취소" variant="secondary" style={styles.flex} onPress={() => setConfirmDelete(false)} />
            <Button
              label={state.token ? '계정 삭제' : '삭제하기'}
              variant="danger"
              style={styles.flex}
              loading={busy === 'delete'}
              onPress={() => void handleDeleteAccount()}
            />
          </>
        }
      >
        <Text style={styles.hint}>
          삭제 후에는 새 게스트 세션이 자동 발급되며 MMR은 초기값 1200부터 다시 시작합니다. 설정의 서버 주소는
          유지됩니다. 서버 계정 삭제에 실패하면(네트워크 오류) 데이터는 그대로 유지되고 안내가 표시됩니다.
        </Text>
      </ModalSheet>

      <LegalSheet documentKey={legalDoc} visible={legalDoc !== null} onClose={() => setLegalDoc(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    color: colors.goldSoft,
    fontSize: font.xl,
    fontWeight: '900',
  },
  subtitle: {
    color: colors.textDim,
    fontSize: font.xxs,
    marginTop: 2,
    marginBottom: spacing.md,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '900',
  },
  cardDesc: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.text,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    fontSize: font.sm,
    fontWeight: '600',
  },
  wsUrl: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontVariant: ['tabular-nums'],
  },
  presetList: {
    gap: spacing.xs,
  },
  preset: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
  },
  flex: {
    flex: 1,
  },
  presetLabel: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  presetUrl: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontVariant: ['tabular-nums'],
  },
  presetHint: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    maxWidth: 130,
    textAlign: 'right',
  },
  rowButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  testResult: {
    fontSize: font.xs,
    fontWeight: '800',
    lineHeight: 18,
  },
  hint: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  toggleLabel: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
  },
  toggleDesc: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 1,
    lineHeight: 15,
  },
  rulesHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rulesToggle: {
    color: colors.gold,
    fontSize: font.xs,
    fontWeight: '800',
  },
  ruleSection: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
    gap: 3,
    marginTop: spacing.xs,
  },
  ruleTitle: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
    marginBottom: 2,
  },
  ruleLine: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 17,
  },
  footer: {
    alignItems: 'center',
    gap: 2,
    marginTop: spacing.sm,
  },
  footerText: {
    color: colors.textDim,
    fontSize: font.xxs - 1,
    textAlign: 'center',
  },
});
