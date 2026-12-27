import { StyleSheet, Text, View } from 'react-native';

import { LEGAL_DOCUMENTS, type LegalDocumentKey } from '../legal/documents';
import { colors, font, radius, spacing } from '../theme';
import { Button } from './Button';
import { ModalSheet } from './ModalSheet';

export interface LegalDocumentBodyProps {
  documentKey: LegalDocumentKey;
}

/** 약관·정책 본문 (시트 안에서 스크롤 표시 — SSR 렌더 테스트 대상) */
export function LegalDocumentBody({ documentKey }: LegalDocumentBodyProps) {
  const doc = LEGAL_DOCUMENTS[documentKey];
  return (
    <View style={styles.body}>
      <Text style={styles.summary}>{doc.summary}</Text>
      {doc.sections.map((section) => (
        <View key={section.heading} style={styles.section}>
          <Text style={styles.heading}>{section.heading}</Text>
          {(section.paragraphs ?? []).map((paragraph) => (
            <Text key={paragraph} style={styles.paragraph}>
              {paragraph}
            </Text>
          ))}
          {(section.items ?? []).map((item) => (
            <Text key={item} style={styles.item}>
              • {item}
            </Text>
          ))}
        </View>
      ))}
      <Text style={styles.updated}>최종 개정: {doc.updatedAt}</Text>
    </View>
  );
}

export interface LegalSheetProps {
  documentKey: LegalDocumentKey | null;
  visible: boolean;
  onClose: () => void;
}

/** 이용약관 / 개인정보처리방침 / 오픈소스 라이선스 보기 시트 */
export function LegalSheet({ documentKey, visible, onClose }: LegalSheetProps) {
  const doc = documentKey ? LEGAL_DOCUMENTS[documentKey] : null;
  return (
    <ModalSheet
      visible={visible && doc !== null}
      title={doc ? `${doc.icon} ${doc.title}` : ''}
      subtitle={doc ? `${doc.summary}` : undefined}
      dismissable
      onClose={onClose}
      footer={<Button label="닫기" variant="secondary" style={styles.flex} onPress={onClose} />}
    >
      {doc ? <LegalDocumentBody documentKey={doc.key} /> : null}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.md,
  },
  summary: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  section: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
    gap: 4,
  },
  heading: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    marginBottom: 2,
  },
  paragraph: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  item: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  updated: {
    color: colors.textDim,
    fontSize: font.xxs,
    textAlign: 'right',
  },
  flex: {
    flex: 1,
  },
});
