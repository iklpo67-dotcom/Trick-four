/**
 * 🪜 사다리타기 / 🎰 핀볼 추첨 모달 — 포스트시즌 베네핏·패널티 적용 세트 결정
 *
 * React Native / Web 공용(View + Animated). 서버가 저장한 시드 기반 추첨 데이터
 * (ladderData / pinballData)를 그대로 재생하므로 누구든 같은 결과를 다시 확인할 수 있다.
 *  - 🪜 사다리타기 탭: 출발 슬롯 → 가로줄을 타고 내려가는 경로 + 당첨 세트 하이라이트
 *  - 🎰 핀볼 추첨 탭: 상단 공 낙하 → 핀 바운스 → 하단 세트 슬롯
 *  - "결과 확정 적용" → 해당 세트들에 ±100점 베네핏/패널티 적용
 *  - 이미 추첨된 결과가 있으면 "추첨 결과 다시 보기"로 같은 시드 애니메이션 재확인
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type {
  PostseasonBenefitDraw,
  PostseasonDrawMethod,
  PostseasonDrawPath,
  PostseasonLadderData,
  PostseasonModifiers,
  PostseasonPinballData,
  PostseasonSeriesView,
} from '@trickfour/game-engine';

import { Button } from './Button';
import { colors, font, radius, spacing } from '../theme';

export interface BenefitDrawModalProps {
  visible: boolean;
  onClose: () => void;
  series: PostseasonSeriesView | null;
  modifiers: PostseasonModifiers;
  /** 추첨 진행 중(서버 응답 대기) */
  busy?: boolean;
  onDraw: (method: PostseasonDrawMethod, seed?: string) => Promise<boolean> | void;
  onApply: (draw: PostseasonBenefitDraw) => Promise<boolean> | void;
}

const CELL = 34;
const ROW_H = 30;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 다각선(폴리라인) 위 progress(0~1) 지점 */
function pointAlong(points: { x: number; y: number }[], progress: number): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  const t = clamp01(progress) * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(t));
  const frac = t - index;
  const a = points[index]!;
  const b = points[index + 1]!;
  return { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
}

interface LadderWalk {
  /** 사용한 가로줄 키 `${row}:${col}` */
  rungKeys: string[];
  /** 픽셀 경로(폴리라인) */
  points: { x: number; y: number }[];
}

function ladderWalk(data: PostseasonLadderData, path: PostseasonDrawPath): LadderWalk {
  const rungKeys: string[] = [];
  const points: { x: number; y: number }[] = [];
  const hasRung = (row: number, col: number): boolean => data.rungs.some((r) => r.row === row && r.col === col);
  let col = path.startCol;
  points.push({ x: col * CELL + CELL / 2, y: 0 });
  for (let row = 0; row < data.rows; row += 1) {
    const yMid = (row + 0.5) * ROW_H;
    const yNext = (row + 1) * ROW_H;
    points.push({ x: col * CELL + CELL / 2, y: yMid });
    let next = col;
    if (hasRung(row, col)) {
      next = col + 1;
      rungKeys.push(`${row}:${col}`);
    } else if (hasRung(row, col - 1)) {
      next = col - 1;
      rungKeys.push(`${row}:${col - 1}`);
    }
    if (next !== col) {
      points.push({ x: next * CELL + CELL / 2, y: yMid });
      col = next;
    }
    points.push({ x: col * CELL + CELL / 2, y: yNext });
  }
  return { rungKeys, points };
}

function pinballPoints(data: PostseasonPinballData, path: PostseasonDrawPath): { x: number; y: number }[] {
  const width = data.slots * CELL;
  const height = data.rows * ROW_H;
  return path.points.map((point) => ({ x: point.x * width, y: point.y * height }));
}

function pathColor(kind: PostseasonDrawPath['kind']): string {
  return kind === 'benefit' ? colors.gold : colors.danger;
}

function kindLabel(kind: PostseasonDrawPath['kind']): string {
  return kind === 'benefit' ? '+100점 베네핏' : '-100점 패널티';
}

function LadderBoard({
  data,
  progress,
  series,
}: {
  data: PostseasonLadderData;
  progress: number;
  series: PostseasonSeriesView;
}) {
  const width = data.slots * CELL;
  const height = data.rows * ROW_H;
  const walks = data.paths.map((path) => ({ path, walk: ladderWalk(data, path) }));
  const usedRungs = new Set<string>();
  walks.forEach(({ walk }) => walk.rungKeys.forEach((key) => usedRungs.add(key)));
  const highlightRungs = new Map<string, string>();
  walks.forEach(({ path, walk }) => walk.rungKeys.forEach((key) => highlightRungs.set(key, pathColor(path.kind))));
  const ends = new Map<number, PostseasonDrawPath['kind']>();
  data.paths.forEach((path) => ends.set(path.endCol, path.kind));

  return (
    <View style={styles.boardWrap}>
      <Text style={styles.boardCaption}>
        출발 슬롯(위) → 가로줄 → 도착 세트(아래) · {series.teamAName} vs {series.teamBName}
      </Text>
      <View style={{ width, height: height + 34, alignSelf: 'center' }}>
        {/* 세로줄 */}
        {Array.from({ length: data.slots }, (_, col) => (
          <View
            key={`col-${col}`}
            style={[
              styles.ladderLine,
              { left: col * CELL + CELL / 2 - 1, top: 0, height },
            ]}
          />
        ))}
        {/* 가로줄 */}
        {data.rungs.map((rung) => {
          const key = `${rung.row}:${rung.col}`;
          const highlight = highlightRungs.get(key);
          return (
            <View
              key={`rung-${key}`}
              style={[
                styles.ladderRung,
                {
                  left: rung.col * CELL + CELL / 2,
                  top: (rung.row + 0.5) * ROW_H - 2,
                  backgroundColor: highlight ?? colors.border,
                  height: highlight ? 4 : 3,
                  opacity: highlight ? 1 : 0.7,
                },
              ]}
            />
          );
        })}
        {/* 공 (경로 위 이동) */}
        {walks.map(({ path, walk }, index) => {
          const point = pointAlong(walk.points, progress);
          return (
            <View
              key={`ball-${index}`}
              style={[
                styles.ball,
                { left: point.x - 7, top: point.y - 7, backgroundColor: pathColor(path.kind) },
              ]}
            />
          );
        })}
        {/* 하단 세트 슬롯 라벨 */}
        {data.slotLabels.map((label, col) => {
          const kind = ends.get(col);
          return (
            <View
              key={`slot-${label}`}
              style={[
                styles.slotLabel,
                { left: col * CELL, top: height + 2, width: CELL - 4 },
                kind === 'benefit' && styles.slotLabelBenefit,
                kind === 'penalty' && styles.slotLabelPenalty,
              ]}
            >
              <Text
                style={[
                  styles.slotLabelText,
                  kind === 'benefit' && { color: colors.goldSoft },
                  kind === 'penalty' && { color: colors.dangerSoft },
                ]}
              >
                {label}세트
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.boardLegend}>
        {usedRungs.size}개 가로줄 사용 · 당첨 세트 {data.paths.map((path) => path.setNumber).join(', ')}세트
      </Text>
    </View>
  );
}

function PinballBoard({
  data,
  progress,
  series,
}: {
  data: PostseasonPinballData;
  progress: number;
  series: PostseasonSeriesView;
}) {
  const width = data.slots * CELL;
  const height = data.rows * ROW_H;
  const ends = new Map<number, PostseasonDrawPath['kind']>();
  data.paths.forEach((path) => ends.set(path.endCol, path.kind));
  const trajectories = data.paths.map((path) => ({ path, points: pinballPoints(data, path) }));
  return (
    <View style={styles.boardWrap}>
      <Text style={styles.boardCaption}>
        상단 공 낙하 → 핀 바운스 → 하단 세트 슬롯 · {series.teamAName} vs {series.teamBName}
      </Text>
      <View style={{ width, height: height + 34, alignSelf: 'center' }}>
        {/* 핀 */}
        {data.pegs.map((peg, index) => (
          <View
            key={`peg-${index}`}
            style={[styles.peg, { left: peg.x * width - 3, top: peg.y * height - 3 }]}
          />
        ))}
        {/* 공 */}
        {trajectories.map(({ path, points }, index) => {
          const point = pointAlong(points, progress);
          return (
            <View
              key={`pinball-${index}`}
              style={[
                styles.ball,
                { left: point.x - 7, top: point.y - 7, backgroundColor: pathColor(path.kind) },
              ]}
            />
          );
        })}
        {/* 하단 슬롯 */}
        {data.slotLabels.map((label, col) => {
          const kind = ends.get(col);
          return (
            <View
              key={`pin-slot-${label}`}
              style={[
                styles.slotLabel,
                { left: col * CELL, top: height + 2, width: CELL - 4 },
                kind === 'benefit' && styles.slotLabelBenefit,
                kind === 'penalty' && styles.slotLabelPenalty,
              ]}
            >
              <Text
                style={[
                  styles.slotLabelText,
                  kind === 'benefit' && { color: colors.goldSoft },
                  kind === 'penalty' && { color: colors.dangerSoft },
                ]}
              >
                {label}세트
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.boardLegend}>
        핀 {data.pegs.length}개 · 당첨 세트 {data.paths.map((path) => path.setNumber).join(', ')}세트
      </Text>
    </View>
  );
}

export function BenefitDrawModal({
  visible,
  onClose,
  series,
  modifiers,
  busy = false,
  onDraw,
  onApply,
}: BenefitDrawModalProps) {
  const draw = modifiers.draw ?? null;
  const [method, setMethod] = useState<PostseasonDrawMethod>(draw?.method ?? 'ladder');
  const [seed, setSeed] = useState('');
  const [redrawOpen, setRedrawOpen] = useState(false);
  const [progress, setProgress] = useState(1);
  const anim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const id = anim.addListener(({ value }) => setProgress(value));
    return () => {
      anim.removeListener(id);
    };
  }, [anim]);

  const replay = useCallback(() => {
    anim.stopAnimation();
    anim.setValue(0);
    setProgress(0);
    Animated.timing(anim, {
      toValue: 1,
      duration: 1500,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) setProgress(1);
    });
  }, [anim]);

  const drawKey = draw ? `${draw.method}:${draw.seed}:${draw.drawnAt ?? ''}:${draw.seriesId}` : null;

  useEffect(() => {
    if (!visible || !draw) return;
    setMethod(draw.method);
    setRedrawOpen(false);
    replay();
    // 같은 시드 결과가 새로 저장될 때만 재생
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, drawKey]);

  if (!visible || !series) return null;

  const submitDraw = async () => {
    const trimmed = seed.trim();
    const ok = await onDraw(method, trimmed.length > 0 ? trimmed : undefined);
    if (ok !== false) setSeed('');
  };

  const submitApply = async () => {
    if (!draw) return;
    await onApply(draw);
  };

  const showSetup = draw === null || redrawOpen;

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>🎲 베네핏/패널티 세트 추첨</Text>
          <Button label="닫기" variant="ghost" small onPress={onClose} />
        </View>
        <Text style={styles.subtitle}>
          {series.title} · 1등조 랜덤 2게임 +100점 / 3등조 랜덤 3게임 -100점(2등조와 100점 차당 +1게임)
        </Text>
        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
          {showSetup ? (
            <>
              <Text style={styles.fieldLabel}>추첨 방식</Text>
              <View style={styles.chipRow}>
                {(
                  [
                    ['ladder', '🪜 사다리타기'],
                    ['pinball', '🎰 핀볼 추첨'],
                  ] as const
                ).map(([value, label]) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: method === value }}
                    onPress={() => setMethod(value)}
                    style={[styles.chip, method === value && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, method === value && styles.chipTextActive]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.fieldLabel}>시드 (선택 — 비워두면 무작위 시드로 공정 추첨)</Text>
              <TextInput
                value={seed}
                onChangeText={(text) => setSeed(text.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64))}
                placeholder="예: trickfour2026"
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                style={styles.input}
                accessibilityLabel="추첨 시드"
              />
              <Text style={styles.finePrint}>
                같은 방식 · 같은 시드면 언제나 같은 세트가 나옵니다. 추첨 결과와 시드는 서버에 저장되어 누구든 다시
                재생해 검증할 수 있습니다.
              </Text>
              <View style={styles.buttonRow}>
                <Button
                  label={busy ? '추첨 중…' : draw ? '다시 추첨' : '🎲 추첨 시작'}
                  variant="gold"
                  small
                  loading={busy}
                  onPress={() => void submitDraw()}
                />
                {draw ? (
                  <Button label="기존 결과 보기" variant="secondary" small onPress={() => setRedrawOpen(false)} />
                ) : null}
              </View>
            </>
          ) : null}

          {draw ? (
            <>
              <View style={styles.resultHead}>
                <Text style={styles.resultTitle}>
                  {draw.method === 'ladder' ? '🪜 사다리타기' : '🎰 핀볼 추첨'} 결과
                </Text>
                <Text style={styles.seedText}>시드 {draw.seed}</Text>
              </View>
              {draw.method === 'ladder' && draw.ladderData ? (
                <LadderBoard data={draw.ladderData} progress={progress} series={series} />
              ) : null}
              {draw.method === 'pinball' && draw.pinballData ? (
                <PinballBoard data={draw.pinballData} progress={progress} series={series} />
              ) : null}

              <View style={styles.resultList}>
                {draw.teams.map((team) => (
                  <View key={team.teamId} style={styles.resultRow}>
                    <Text style={styles.resultTeam}>
                      {team.rank}등조 · {team.teamName}
                    </Text>
                    {team.benefitSetNumbers.length > 0 ? (
                      <Text style={styles.resultBenefit}>
                        +100점 베네핏 세트: {team.benefitSetNumbers.map((n) => `${n}세트`).join(', ')}
                      </Text>
                    ) : null}
                    {team.penaltySetNumbers.length > 0 ? (
                      <Text style={styles.resultPenalty}>
                        -100점 패널티 세트: {team.penaltySetNumbers.map((n) => `${n}세트`).join(', ')}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
              <Text style={styles.finePrint}>
                {modifiers.applied
                  ? '이미 적용됨 — 세트 결과에 베네핏/패널티가 반영되어 있습니다. 추첨 결과가 바뀌면 다시 적용하세요.'
                  : '“결과 확정 적용”을 누르면 위 세트들에 ±100점 베네핏/패널티가 자동 적용됩니다.'}
              </Text>
              <View style={styles.buttonRow}>
                <Button label="🔁 추첨 결과 다시 보기" variant="secondary" small onPress={() => replay()} />
                <Button label="✅ 결과 확정 적용" variant="gold" small loading={busy} onPress={() => void submitApply()} />
                <Button label="🪜/🎰 다시 추첨" variant="ghost" small onPress={() => setRedrawOpen(true)} />
              </View>
            </>
          ) : null}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    zIndex: 40,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '90%',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    flex: 1,
    color: colors.goldSoft,
    fontSize: font.lg,
    fontWeight: '900',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
    marginTop: spacing.xs,
  },
  body: {
    marginTop: spacing.sm,
  },
  bodyContent: {
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  fieldLabel: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '800',
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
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
  input: {
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.text,
    paddingHorizontal: spacing.md,
    fontSize: font.sm,
  },
  finePrint: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 15,
    marginTop: spacing.xs,
  },
  buttonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  boardWrap: {
    backgroundColor: colors.bgDeep,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  boardCaption: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginBottom: spacing.xs,
  },
  boardLegend: {
    color: colors.textDim,
    fontSize: font.xxs,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  ladderLine: {
    position: 'absolute',
    width: 2,
    backgroundColor: colors.border,
  },
  ladderRung: {
    position: 'absolute',
    width: CELL,
    borderRadius: 2,
  },
  ball: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.bgDeep,
  },
  peg: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.textDim,
  },
  slotLabel: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    backgroundColor: colors.surfaceAlt,
    paddingVertical: 2,
  },
  slotLabelBenefit: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  slotLabelPenalty: {
    borderColor: colors.danger,
    backgroundColor: colors.rivalSurface,
  },
  slotLabelText: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  resultHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  resultTitle: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '900',
    flex: 1,
  },
  seedText: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontVariant: ['tabular-nums'],
  },
  resultList: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  resultRow: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    gap: 2,
  },
  resultTeam: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '900',
  },
  resultBenefit: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  resultPenalty: {
    color: colors.dangerSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
});

export { kindLabel };
