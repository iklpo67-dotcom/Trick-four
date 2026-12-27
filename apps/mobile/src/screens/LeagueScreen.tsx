import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { BenefitDrawModal } from '../components/BenefitDrawModal';
import { Button } from '../components/Button';
import { LeagueRuleEditor } from '../components/LeagueRuleEditor';
import { ModalSheet } from '../components/ModalSheet';
import type {
  LeagueDetail,
  LeagueMatchInfo,
  LeagueRules,
  LeagueTeamInfo,
  PostseasonLatePreview,
  PostseasonModifiers,
  PostseasonSeriesView,
  PostseasonSetView,
  PostseasonTeamModifier,
  PostseasonView,
} from '@trickfour/game-engine';
import type { LeagueQueueMode } from '../net/clanProtocol';
import { appController } from '../state/appController';
import { DEMO_ME_ID } from '../state/localClanDemo';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';
import { statusColor, statusLabel } from './ClanScreen';

interface ResultTarget {
  match: LeagueMatchInfo;
  type: 'normal' | 'forfeit' | 'disaster';
  scoreA: string;
  scoreB: string;
  abandonedTeamId: string | null;
  disasterScoreDiff: string;
  leadingTeamId: string | null;
}

/** 5단계: 내전 리그 상세 — 모집·조장 지정 / 드래프트 보드 / 대진표·결과 / 순위표 */
export function LeagueScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const clanState = state.clan;
  const league = clanState.league;
  const [busy, setBusy] = useState<string | null>(null);
  const [resultTarget, setResultTarget] = useState<ResultTarget | null>(null);
  const [addTeam, setAddTeam] = useState<LeagueTeamInfo | null>(null);
  const [queueMode, setQueueMode] = useState<LeagueQueueMode>('solo');
  const [queuePartnerId, setQueuePartnerId] = useState<string | null>(null);
  const [queueDexMatch, setQueueDexMatch] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [editRules, setEditRules] = useState<LeagueRules | null>(null);
  const [editLastRoundStart, setEditLastRoundStart] = useState<number | null>(null);
  const [editEndsAt, setEditEndsAt] = useState('');

  useEffect(() => {
    if (!league) void appController.refreshLeague();
  }, [league]);

  useEffect(() => {
    if (league && league.status === 'ACTIVE') void appController.refreshLeagueQueue();
  }, [league?.id, league?.status]);

  useEffect(() => {
    if (!league) return;
    const current = clanState.postseason;
    if (!current || current.leagueId !== league.id) void appController.refreshPostseason();
  }, [league?.id, league?.status, clanState.postseason?.leagueId]);

  const myId = clanState.mode === 'demo' ? DEMO_ME_ID : (state.user?.userId ?? null);
  const demo = clanState.mode === 'demo';
  const canManage = league?.canManage ?? false;
  const queue = clanState.leagueQueue;
  const myTeam = myId ? (league?.teams.find((team) => team.members.some((member) => member.userId === myId)) ?? null) : null;
  const myTeammates = myTeam ? myTeam.members.filter((member) => member.userId !== myId) : [];
  const selectedPartnerId = queuePartnerId && myTeammates.some((m) => m.userId === queuePartnerId)
    ? queuePartnerId
    : (myTeammates[0]?.userId ?? null);
  const myPoints = myId ? (league?.playerPoints.find((row) => row.userId === myId) ?? null) : null;
  const autoMatches = league?.matches.filter((match) => match.source === 'auto') ?? [];
  const postseason = clanState.postseason && clanState.postseason.leagueId === league?.id ? clanState.postseason : null;

  const assignedIds = useMemo(() => {
    const set = new Set<string>();
    for (const team of league?.teams ?? []) for (const member of team.members) set.add(member.userId);
    return set;
  }, [league]);

  const candidates = useMemo(() => {
    const members = clanState.detail?.members ?? [];
    return members.filter((member) => !assignedIds.has(member.userId));
  }, [clanState.detail, assignedIds]);

  if (!league) {
    return (
      <View style={styles.root}>
        <View style={[styles.content, { paddingTop: insets.top + spacing.md }]}>
          <View style={styles.headerRow}>
            <Button label="← 클랜" variant="ghost" small onPress={() => appController.navigate('clan')} />
          </View>
          <View style={styles.centerBox}>
            {clanState.busy === 'openLeague' ? <ActivityIndicator color={colors.gold} /> : null}
            <Text style={styles.centerText}>리그 정보를 불러오는 중…</Text>
            <Button label="클랜으로 돌아가기" variant="secondary" small onPress={() => appController.navigate('clan')} />
          </View>
        </View>
        <BottomNav active="clan" />
      </View>
    );
  }

  const run = async <T,>(key: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(key);
    try {
      return await action();
    } finally {
      setBusy(null);
    }
  };

  const iAmParticipant = myId !== null && league.participants.some((p) => p.userId === myId);
  const draft = league.draft;
  const isMyCaptainTurn = myId !== null && draft.currentCaptainId === myId;
  const canPick = league.status === 'DRAFTING' && (canManage || isMyCaptainTurn);
  const captainCount = league.captainIds.length;
  const captainsReady = captainCount === league.teamCount;

  const openResultTarget = (match: LeagueMatchInfo) => {
    setResultTarget({
      match,
      type: 'normal',
      scoreA: match.scoreA !== null ? String(match.scoreA) : '',
      scoreB: match.scoreB !== null ? String(match.scoreB) : '',
      abandonedTeamId: null,
      disasterScoreDiff: match.disasterScoreDiff !== null ? String(match.disasterScoreDiff) : '',
      leadingTeamId: null,
    });
  };

  const submitResult = async () => {
    if (!resultTarget) return;
    const parseScore = (text: string): number | null => (text.trim() === '' ? null : Number(text));
    const a = parseScore(resultTarget.scoreA);
    const b = parseScore(resultTarget.scoreB);
    if (resultTarget.type === 'normal') {
      if (a === null || b === null || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
        appController.showNotice('점수는 0 이상의 정수로 입력하세요.', 'error');
        return;
      }
    }
    if (resultTarget.type === 'disaster' && resultTarget.disasterScoreDiff.trim() === '' && (a === null || b === null)) {
      appController.showNotice('재난 판정에는 점수 차 또는 두 팀 점수를 입력하세요.', 'error');
      return;
    }
    const input = resultTarget.type === 'normal'
      ? { type: 'normal' as const, scoreA: a ?? 0, scoreB: b ?? 0 }
      : resultTarget.type === 'forfeit'
        ? {
            type: 'forfeit' as const,
            abandonedTeamId: resultTarget.abandonedTeamId ?? resultTarget.match.teamAId,
            ...(a !== null ? { scoreA: a } : {}),
            ...(b !== null ? { scoreB: b } : {}),
          }
        : {
            type: 'disaster' as const,
            ...(a !== null ? { scoreA: a } : {}),
            ...(b !== null ? { scoreB: b } : {}),
            ...(resultTarget.disasterScoreDiff.trim() !== ''
              ? { disasterScoreDiff: Number(resultTarget.disasterScoreDiff) }
              : {}),
            ...(resultTarget.leadingTeamId ? { leadingTeamId: resultTarget.leadingTeamId } : {}),
          };
    const ok = await run(`result:${resultTarget.match.id}`, () =>
      appController.resolveLeagueMatch(resultTarget.match.id, input),
    );
    if (ok) setResultTarget(null);
  };

  const joinQueue = async () => {
    if (queueMode === 'pair' && !selectedPartnerId) {
      appController.showNotice('같은 조에서 함께 대기할 파트너를 선택하세요.', 'error');
      return;
    }
    await run('queue:join', () =>
      appController.joinLeagueQueue({
        mode: queueMode,
        ...(queueMode === 'pair' && selectedPartnerId ? { partnerId: selectedPartnerId } : {}),
        isDexMatch: queueDexMatch,
      }),
    );
  };

  const openRulesEdit = () => {
    if (!league) return;
    setEditRules({ ...league.rules });
    setEditLastRoundStart(league.draftLastRoundStartTeamIndex);
    setEditEndsAt(league.endsAt ?? '');
    setRulesOpen(true);
  };

  const submitRulesEdit = async () => {
    if (!editRules) return;
    await run('settings:rules', async () => {
      await appController.updateLeagueSettings({
        rules: editRules,
        draftLastRoundStartTeamIndex: editLastRoundStart,
        endsAt: editEndsAt.trim().length > 0 ? editEndsAt.trim() : null,
      });
      setRulesOpen(false);
    });
  };

  const scheduleRounds = Array.from(
    new Set(league.matches.filter((match) => match.source !== 'auto').map((match) => match.round)),
  ).sort((a, b) => a - b);

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <Button label="← 클랜" variant="ghost" small onPress={() => appController.navigate('clan')} />
          <View style={styles.flex} />
          <Button label="새로고침" variant="ghost" small onPress={() => void appController.refreshLeague()} />
        </View>

        {/* 제목 · 상태 · 기간 */}
        <View style={styles.card}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={2}>
              {league.title}
            </Text>
            <View style={[styles.statusBadge, { borderColor: statusColor(league.status) }]}>
              <Text style={[styles.statusText, { color: statusColor(league.status) }]}>{statusLabel(league.status)}</Text>
            </View>
          </View>
          {league.description ? <Text style={styles.metaText}>{league.description}</Text> : null}
          <Text style={styles.metaText}>
            📅 {league.startDate} ~ {league.endDate} · {league.teamCount}팀 ·{' '}
            {league.draftMode === 'snake' ? '스네이크 드래프트' : '순차 드래프트'} · 참가 {league.participants.length}명 ·
            팀당 인원 제한 없음
          </Text>
          <Text style={[styles.metaText, { color: league.allowMidLeagueJoin ? colors.accent : colors.textDim }]}>
            {league.allowMidLeagueJoin
              ? '진행 중 새 클랜원 추가: 허용 (진행 중에도 원하는 팀에 자유롭게 추가)'
              : '진행 중 새 클랜원 추가: 비허용 (기본 · 닫힌 리그)'}
          </Text>
          {league.championTeamName ? (
            <View style={styles.championBanner}>
              <Text style={styles.championText}>🏆 우승 팀: {league.championTeamName}</Text>
            </View>
          ) : null}
        </View>

        {/* ───────────── 6단계: 자동 매칭 · 개인 승점 · 규정 ───────────── */}
        {league.status === 'ACTIVE' || league.status === 'COMPLETED' ? (
          <>
            {/* 자동 2:2 페어 매칭 */}
            <View style={styles.card}>
              <View style={styles.sectionHeadInline}>
                <Text style={styles.sectionTitle}>🤝 자동 2:2 페어 매칭</Text>
                <Text style={styles.queueBase}>선대기 기준 {league.rules.priorityQueueMinutes}분</Text>
              </View>
              {league.status === 'ACTIVE' ? (
                <>
                  <Text style={styles.finePrint}>
                    같은 조끼리는 상대가 되지 않습니다. 혼자 대기하면 같은 조 2명이 모여 페어가 되고, 2인 페어로 바로 대기할 수도
                    있습니다. 더 오래 기다린 페어가 먼저 매칭됩니다.
                  </Text>
                  <View style={styles.chipRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: queueMode === 'solo' }}
                      onPress={() => setQueueMode('solo')}
                      style={[styles.chip, queueMode === 'solo' && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, queueMode === 'solo' && styles.chipTextActive]}>혼자 대기</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: queueMode === 'pair' }}
                      onPress={() => setQueueMode('pair')}
                      style={[styles.chip, queueMode === 'pair' && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, queueMode === 'pair' && styles.chipTextActive]}>2인 페어 대기</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: queueDexMatch }}
                      onPress={() => setQueueDexMatch((prev) => !prev)}
                      style={[styles.chip, queueDexMatch && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, queueDexMatch && styles.chipTextActive]}>
                        {queueDexMatch ? '✓ 도감 경기 태그' : '도감 경기 태그'}
                      </Text>
                    </Pressable>
                  </View>
                  {queueMode === 'pair' ? (
                    <>
                      <Text style={styles.settingLabel}>함께 대기할 같은 조 파트너</Text>
                      {myTeammates.length === 0 ? (
                        <Text style={styles.emptyText}>같은 조에 함께 페어를 이룰 팀원이 없습니다.</Text>
                      ) : (
                        <View style={styles.chipRow}>
                          {myTeammates.map((member) => (
                            <Pressable
                              key={member.userId}
                              accessibilityRole="button"
                              accessibilityState={{ selected: selectedPartnerId === member.userId }}
                              onPress={() => setQueuePartnerId(member.userId)}
                              style={[styles.chip, selectedPartnerId === member.userId && styles.chipActive]}
                            >
                              <Text
                                style={[styles.chipText, selectedPartnerId === member.userId && styles.chipTextActive]}
                              >
                                {member.nickname}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      )}
                    </>
                  ) : null}
                  <View style={styles.statGrid}>
                    <View style={styles.statBox}>
                      <Text style={styles.statLabel}>내 개인 판수</Text>
                      <Text style={styles.statValue}>
                        {myPoints?.gamesPlayed ?? 0}/{league.rules.maxGamesPerPlayer ?? '∞'}판
                      </Text>
                    </View>
                    <View style={styles.statBox}>
                      <Text style={styles.statLabel}>도감 진행도</Text>
                      <Text style={styles.statValue}>{myPoints ? `${myPoints.dexMet}/${myPoints.dexTarget}명` : '—'}</Text>
                    </View>
                    <View style={styles.statBox}>
                      <Text style={styles.statLabel}>내 승점</Text>
                      <Text style={styles.statValue}>{myPoints ? `${myPoints.totalPoints}점` : '—'}</Text>
                    </View>
                  </View>
                  {myTeam ? (
                    <View style={styles.partnerBox}>
                      <Text style={styles.settingLabel}>오늘 깐부(파트너) 잔여 횟수</Text>
                      {myTeammates.length === 0 ? (
                        <Text style={styles.finePrint}>같은 조 팀원이 없습니다.</Text>
                      ) : (
                        myTeammates.map((member) => {
                          const daily = myPoints?.partnerDailyCounts.find((c) => c.partnerId === member.userId);
                          const count = daily?.count ?? 0;
                          const limit = league.rules.maxGamesPerPartnerPerDay;
                          const over = limit !== null && count >= limit;
                          return (
                            <Text key={member.userId} style={[styles.finePrint, over && { color: colors.warning }]}>
                              • {member.nickname} {count}/{limit ?? '∞'}회{over ? ' — 오늘 제한 도달' : ''}
                            </Text>
                          );
                        })
                      )}
                    </View>
                  ) : (
                    <Text style={styles.finePrint}>팀에 배정된 클랜원만 자동 매칭에 참여할 수 있습니다.</Text>
                  )}
                  {queue?.myEntry ? (
                    <Button
                      label={busy === 'queue:leave' ? '취소 중…' : '자동 매칭 대기 취소'}
                      variant="ghost"
                      small
                      loading={busy === 'queue:leave'}
                      onPress={() => void run('queue:leave', () => appController.leaveLeagueQueue())}
                    />
                  ) : (
                    <Button
                      label={busy === 'queue:join' ? '대기 등록 중…' : queueMode === 'solo' ? '혼자 대기 시작' : '2인 페어로 대기'}
                      icon="🤝"
                      variant="gold"
                      loading={busy === 'queue:join'}
                      disabled={!myTeam || (queueMode === 'pair' && !selectedPartnerId) || busy !== null}
                      onPress={() => void joinQueue()}
                    />
                  )}
                  {queue?.myEntry && (queue.myEntry.blockReasons.length > 0 || queue.myEntry.warnings.length > 0) ? (
                    <Text style={[styles.warningText]}>
                      {[...queue.myEntry.blockReasons, ...queue.myEntry.warnings].join(' ')}
                    </Text>
                  ) : null}

                  <Text style={styles.settingLabel}>현재 선대기 큐 현황</Text>
                  {!queue ? (
                    <Text style={styles.finePrint}>큐 정보를 불러오는 중…</Text>
                  ) : queue.pairs.length === 0 && queue.solos.length === 0 ? (
                    <Text style={styles.emptyText}>현재 대기 중인 페어가 없습니다.</Text>
                  ) : (
                    <>
                      {queue.pairs.map((pair) => (
                        <View key={pair.pairKey} style={styles.queueRow}>
                          <View style={styles.flex}>
                            <Text style={styles.listName} numberOfLines={1}>
                              {pair.nicknames[0]} + {pair.nicknames[1]}
                              {pair.isDexMatch ? ' · 도감' : ''}
                            </Text>
                            <Text style={styles.listMeta}>
                              {pair.teamName} · {pair.waitedLabel}
                              {pair.priority ? ' · ⏳ 선대기 우선' : ''}
                            </Text>
                            {pair.blocked || pair.warnings.length > 0 ? (
                              <Text style={styles.warningText}>{[...pair.blockReasons, ...pair.warnings].join(' ')}</Text>
                            ) : null}
                          </View>
                          {pair.priority ? (
                            <View style={styles.captainBadge}>
                              <Text style={styles.captainBadgeText}>{queue.priorityQueueMinutes}분+</Text>
                            </View>
                          ) : null}
                        </View>
                      ))}
                      {queue.solos.map((solo) => (
                        <View key={solo.userId} style={styles.queueRow}>
                          <View style={styles.flex}>
                            <Text style={styles.listName} numberOfLines={1}>
                              {solo.nickname} · 혼자 대기{solo.isDexMatch ? ' · 도감' : ''}
                            </Text>
                            <Text style={styles.listMeta}>
                              {solo.teamName} · {solo.waitedLabel}
                            </Text>
                            {solo.blockReason ? <Text style={styles.warningText}>{solo.blockReason}</Text> : null}
                          </View>
                        </View>
                      ))}
                    </>
                  )}
                  {autoMatches.length > 0 ? (
                    <>
                      <Text style={styles.settingLabel}>자동 매칭으로 성사된 경기 ({autoMatches.length})</Text>
                      {autoMatches.map((match) => (
                        <View key={match.id} style={styles.matchCard}>
                          <View style={styles.flex}>
                            <Text style={styles.matchTeams} numberOfLines={2}>
                              {match.teamAPlayerNames.join(' + ')} vs {match.teamBPlayerNames.join(' + ')}
                              {match.isDexMatch ? ' · 도감' : ''}
                            </Text>
                            {match.status === 'completed' ? (
                              <Text style={styles.listMeta}>
                                {match.statusType === 'void_disaster'
                                  ? `재난 무효 (점수 차 ${match.disasterScoreDiff ?? '-'})`
                                  : match.statusType === 'forfeit'
                                    ? `탈주 몰수 · ${match.winnerTeamName ?? '-'} 승`
                                    : match.scoreA !== null && match.scoreB !== null
                                      ? `${match.scoreA} : ${match.scoreB} · ${match.winnerTeamId === null ? '무승부' : `${match.winnerTeamName ?? ''} 승`}`
                                      : '완료'}
                              </Text>
                            ) : (
                              <Text style={styles.listMeta}>진행 중 · 시작 {match.startedAt?.slice(0, 16).replace('T', ' ') ?? '-'}</Text>
                            )}
                          </View>
                          {league.status === 'ACTIVE' && canManage ? (
                            <Button
                              label={match.status === 'completed' ? '결과 수정' : '결과 입력'}
                              variant="secondary"
                              small
                              disabled={busy !== null}
                              onPress={() => openResultTarget(match)}
                            />
                          ) : null}
                        </View>
                      ))}
                    </>
                  ) : null}
                </>
              ) : (
                <Text style={styles.finePrint}>종료된 리그입니다. 자동 매칭은 진행 중(ACTIVE) 리그에서만 열립니다.</Text>
              )}
            </View>

            {/* 개인 승점 · 도감 현황 */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>🏅 개인 승점·도감 현황</Text>
              {league.playerPoints.length === 0 ? (
                <Text style={styles.emptyText}>아직 집계된 개인 승점이 없습니다.</Text>
              ) : (
                league.playerPoints.map((row, index) => (
                  <View key={row.userId} style={styles.pointsRow}>
                    <Text style={styles.pointsRank}>{index + 1}</Text>
                    <View style={styles.flex}>
                      <Text style={styles.listName} numberOfLines={1}>
                        {row.nickname} {row.teamName ? `· ${row.teamName}` : ''}
                      </Text>
                      <Text style={styles.listMeta}>
                        {row.gamesPlayed}판 {row.wins}/{row.draws}/{row.losses} · 기본 {row.basePoints} · 도감 {row.dexProgressLabel}
                        {row.dexBonus !== 0 ? ` (+${row.dexBonus})` : ''} · 마일스톤 {row.milestoneBonus}
                        {row.partnerPenalty !== 0 ? ` · 깐부 페널티 ${row.partnerPenalty}` : ''}
                        {row.maxGamesPenalty !== 0 ? ` · 최대 판수 ${row.maxGamesPenalty}` : ''}
                      </Text>
                    </View>
                    <Text style={[styles.pointsTotal, row.totalPoints < 0 && { color: colors.warning }]}>
                      {row.totalPoints}점
                    </Text>
                  </View>
                ))
              )}
              {league.teamPlayerPoints.length > 0 ? (
                <>
                  <Text style={styles.settingLabel}>조별 규정 승점 합산</Text>
                  {league.teamPlayerPoints.map((row, index) => (
                    <Text key={row.teamId} style={styles.finePrint}>
                      {index + 1}. {row.teamName} · {row.totalPoints}점 ({row.memberCount}명 · {row.gamesPlayed}판 · 페널티 {row.penalties})
                    </Text>
                  ))}
                </>
              ) : null}
              <Text style={styles.finePrint}>
                개인 승점 = 승/패/무 기본점 + 도감 완성 보너스 + 마일스톤 보너스 − 깐부 반복/최대 판수 페널티. 재난 무효 경기는 제외합니다.
              </Text>
            </View>

            {/* 규정 & 포스트시즌 */}
            <View style={styles.card}>
              <View style={styles.sectionHeadInline}>
                <Text style={styles.sectionTitle}>📜 규정 & 포스트시즌</Text>
                {canManage && league.status !== 'COMPLETED' ? (
                  <Button label="규정 수정" variant="ghost" small onPress={openRulesEdit} />
                ) : null}
              </View>
              <View style={styles.postseasonBox}>
                <Text style={styles.settingLabel}>포스트시즌 자동 포맷 · 참가 {league.participants.length}명</Text>
                <Text style={styles.postseasonLabel}>{league.postseason.label}</Text>
                <Text style={styles.finePrint}>{league.postseason.description}</Text>
              </View>
              <Text style={styles.ruleLine}>• 승 {league.rules.winPoints}점 · 무 {league.rules.drawPoints}점 · 패 {league.rules.lossPoints}점</Text>
              <Text style={styles.ruleLine}>
                • 도감 완성 +{league.rules.dexBonusFull}점 · 탈주/강퇴 인원 제외 완성 +{league.rules.dexBonusExcludingRemoved}점
              </Text>
              <Text style={styles.ruleLine}>
                • {league.rules.milestoneGames}경기 마일스톤 +{league.rules.milestoneBonus}점
              </Text>
              <Text style={styles.ruleLine}>
                • 깐부 하루 {league.rules.maxGamesPerPartnerPerDay ?? '무제한'}회 (KST 00:00 리셋){' '}
                {league.rules.maxGamesPerPartnerPerDay !== null
                  ? league.rules.partnerLimitMode === 'block'
                    ? '— 초과 조합 차단'
                    : `— 3회째부터 승 ${league.rules.partnerPenaltyWinPoints} / 패 ${league.rules.partnerPenaltyLossPoints}`
                  : ''}
              </Text>
              <Text style={styles.ruleLine}>
                • 개인 최대 {league.rules.maxGamesPerPlayer ?? '무제한'}판{' '}
                {league.rules.maxGamesPerPlayer !== null
                  ? league.rules.maxGamesMode === 'block'
                    ? '— 도달 시 매칭 차단'
                    : `— 초과 1판당 ${league.rules.maxGamesExcessPenalty}`
                  : ''}
              </Text>
              <Text style={styles.ruleLine}>
                • 선대기 기준 {league.rules.priorityQueueMinutes}분 · 재난/버그 무효 기준 점수 차 {league.rules.disasterScoreThreshold}점
              </Text>
              <Text style={styles.ruleLine}>
                • 마지막 픽 시작 조: {league.draftLastRoundStartTeamIndex === null ? '기본 순서' : `${league.draftLastRoundStartTeamIndex + 1}조`}
                {league.endsAt ? ` · 종료 시각 ${league.endsAt.slice(0, 16).replace('T', ' ')} (이전 시작 경기 모두 인정)` : ''}
              </Text>
              <View style={styles.operatingBox}>
                <Text style={styles.settingLabel}>운영진 규정</Text>
                <Text style={styles.ruleLine}>• 패교 중 선스티 금지</Text>
                <Text style={styles.ruleLine}>• 욕설 / 사칭 / 화공(화력 공격)·마이크 / 개인톡 깐부 금지</Text>
              </View>
            </View>
          </>
        ) : null}

        {/* ───────────── 모집 중 ───────────── */}
        {league.status === 'RECRUITING' ? (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>참가 신청 ({league.participants.length}명)</Text>
              {demo ? (
                <Text style={styles.finePrint}>체험 모드: 샘플 멤버 전원이 이미 참가 신청되어 있습니다.</Text>
              ) : league.myRole !== null ? (
                iAmParticipant ? (
                  <Button
                    label={busy === 'leaveLeague' ? '취소 중…' : '참가 취소'}
                    variant="ghost"
                    small
                    onPress={() => void run('leaveLeague', () => appController.leaveLeague())}
                  />
                ) : (
                  <Button
                    label={busy === 'joinLeague' ? '신청 중…' : '리그 참가 신청'}
                    variant="primary"
                    small
                    onPress={() => void run('joinLeague', () => appController.joinLeague())}
                  />
                )
              ) : (
                <Text style={styles.finePrint}>이 클랜의 클랜원만 리그에 참가 신청할 수 있습니다.</Text>
              )}
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeadInline}>
                <Text style={styles.sectionTitle}>
                  조장 선정 ({captainCount}/{league.teamCount})
                </Text>
                <Text style={[styles.captainHint, captainsReady && { color: colors.accent }]}>
                  {captainsReady ? '조장 지정 완료' : `${league.teamCount - captainCount}명 더 지정 필요`}
                </Text>
              </View>
              <Text style={styles.finePrint}>
                팀 수만큼 조장을 지정하면 드래프트를 시작할 수 있습니다. (최소 조건: 팀당 1명 = 조장 · 나머지는 드래프트로
                전원 배정)
              </Text>
              {league.participants.length === 0 ? (
                <Text style={styles.emptyText}>아직 참가 신청한 클랜원이 없습니다.</Text>
              ) : (
                league.participants.map((participant) => (
                  <View key={participant.userId} style={styles.listRow}>
                    <View style={styles.flex}>
                      <Text style={styles.listName} numberOfLines={1}>
                        {participant.nickname}
                      </Text>
                      <Text style={styles.listMeta}>MMR {participant.mmr}</Text>
                    </View>
                    {participant.isCaptain ? (
                      <View style={styles.captainBadge}>
                        <Text style={styles.captainBadgeText}>⭐ 조장</Text>
                      </View>
                    ) : null}
                    {canManage ? (
                      <Button
                        label={participant.isCaptain ? '조장 해제' : '조장 지정'}
                        variant={participant.isCaptain ? 'ghost' : 'secondary'}
                        small
                        disabled={busy !== null}
                        onPress={() =>
                          void run(`captain:${participant.userId}`, () =>
                            appController.setLeagueCaptain(participant.userId, !participant.isCaptain),
                          )
                        }
                      />
                    ) : null}
                  </View>
                ))
              )}
              {canManage ? (
                <Button
                  label={
                    busy === 'startDraft'
                      ? '드래프트 시작 중…'
                      : captainsReady
                        ? '드래프트 시작'
                        : `조장 ${league.teamCount}명을 지정하면 시작`
                  }
                  icon="🎲"
                  variant="gold"
                  loading={busy === 'startDraft'}
                  disabled={!captainsReady || busy !== null}
                  onPress={() => void run('startDraft', () => appController.startLeagueDraft())}
                />
              ) : (
                <Text style={styles.finePrint}>클랜장/부클랜장이 조장을 지정하고 드래프트를 시작합니다.</Text>
              )}
            </View>
          </>
        ) : null}

        {/* ───────────── 드래프트 ───────────── */}
        {league.status === 'DRAFTING' ? (
          <>
            <View style={styles.turnBanner}>
              <Text style={styles.turnLabel}>
                지금은 {draft.currentTeamName ?? '—'} 차례 · 픽 #{draft.currentPickNumber ?? '-'}/{draft.totalPicks}
              </Text>
              <Text style={styles.turnCaptain}>조장 {draft.currentCaptainNickname ?? '—'} 님이 팀원을 지명합니다</Text>
              {!canPick ? (
                <Text style={styles.turnHint}>
                  {canManage
                    ? '클랜장/부클랜장은 대리 지명할 수 있습니다.'
                    : '현재 픽 차례 조장 또는 클랜장/부클랜장만 지명할 수 있어요.'}
                </Text>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>드래프트 순서</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.orderRow}>
                {draft.order.map((slot) => {
                  const isCurrent = slot.pickNumber === draft.currentPickNumber;
                  return (
                    <View
                      key={slot.pickNumber}
                      style={[styles.orderChip, isCurrent && styles.orderChipCurrent, slot.picked && styles.orderChipPicked]}
                    >
                      <Text style={[styles.orderNum, isCurrent && { color: colors.gold }]}>#{slot.pickNumber}</Text>
                      <Text style={styles.orderTeam} numberOfLines={1}>
                        {slot.teamName}
                      </Text>
                      <Text style={styles.orderPick} numberOfLines={1}>
                        {slot.picked ? `✓ ${slot.nickname ?? ''}${slot.proxy ? ' (대리)' : ''}` : isCurrent ? '지명 차례' : '대기'}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>남은 선수 풀 ({draft.pool.length}명)</Text>
              <Text style={styles.finePrint}>
                선수를 탭하면 즉시 지명됩니다. 남은 풀이 0명이 되면 자동으로 대진표가 만들어집니다. (팀당 인원 제한 없음)
              </Text>
              {draft.pool.length === 0 ? (
                <Text style={styles.emptyText}>남은 선수가 없습니다.</Text>
              ) : (
                draft.pool.map((player) => (
                  <Pressable
                    key={player.userId}
                    accessibilityRole="button"
                    accessibilityLabel={`${player.nickname} 지명`}
                    accessibilityState={{ disabled: !canPick }}
                    disabled={!canPick || busy !== null}
                    onPress={() => void run(`pick:${player.userId}`, () => appController.draftLeaguePick(player.userId))}
                    style={({ pressed }) => [
                      styles.poolRow,
                      !canPick && styles.poolDisabled,
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <View style={styles.flex}>
                      <Text style={styles.listName} numberOfLines={1}>
                        {player.nickname}
                      </Text>
                      <Text style={styles.listMeta}>MMR {player.mmr}</Text>
                    </View>
                    {canPick ? (
                      <View style={styles.pickButton}>
                        <Text style={styles.pickButtonText}>지명 →</Text>
                      </View>
                    ) : null}
                  </Pressable>
                ))
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                실시간 팀 로스터 ({league.teams.reduce((sum, team) => sum + team.memberCount, 0)}명 배정 · 인원 제한 없음)
              </Text>
              {league.teams.map((team) => {
                const isTurnTeam = team.id === draft.currentTeamId;
                return (
                  <View
                    key={team.id}
                    style={[styles.teamCard, isTurnTeam && { borderColor: colors.gold, backgroundColor: colors.selfSurface }]}
                  >
                    <View style={styles.teamHead}>
                      <Text style={styles.teamName} numberOfLines={1}>
                        {isTurnTeam ? '⏳ ' : ''}
                        {team.name}
                      </Text>
                      <Text style={styles.teamCount}>{team.memberCount}명</Text>
                    </View>
                    <Text style={styles.teamMembers}>
                      {team.members
                        .map((member) => `${member.isCaptain ? '⭐' : ''}${member.nickname}`)
                        .join(' · ')}
                    </Text>
                  </View>
                );
              })}
            </View>
          </>
        ) : null}

        {/* ───────────── 진행 중 / 종료: 순위표 ───────────── */}
        {league.status === 'ACTIVE' || league.status === 'COMPLETED' ? (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>🏁 팀 순위표</Text>
              <View style={styles.tableHead}>
                <Text style={[styles.th, styles.colRank]}>#</Text>
                <Text style={[styles.th, styles.colTeam]}>팀</Text>
                <Text style={[styles.th, styles.colSmall]}>경기</Text>
                <Text style={[styles.th, styles.colMid]}>승/무/패</Text>
                <Text style={[styles.th, styles.colSmall]}>승점</Text>
                <Text style={[styles.th, styles.colSmall]}>득실</Text>
                <Text style={[styles.th, styles.colSmall]}>승률</Text>
              </View>
              {league.standings.map((row) => (
                <View
                  key={row.teamId}
                  style={[
                    styles.tableRow,
                    row.isChampion && { borderColor: colors.gold, backgroundColor: colors.selfSurface },
                  ]}
                >
                  <Text style={[styles.td, styles.colRank, row.rank === 1 && { color: colors.gold, fontWeight: '900' }]}>
                    {row.rank}
                  </Text>
                  <Text style={[styles.tdName, styles.colTeam]} numberOfLines={1}>
                    {row.isChampion ? '👑 ' : ''}
                    {row.teamName}
                  </Text>
                  <Text style={[styles.td, styles.colSmall]}>{row.played}</Text>
                  <Text style={[styles.td, styles.colMid]}>
                    {row.wins}/{row.draws}/{row.losses}
                  </Text>
                  <Text style={[styles.td, styles.colSmall, { color: colors.goldSoft, fontWeight: '900' }]}>
                    {row.points}
                  </Text>
                  <Text style={[styles.td, styles.colSmall, row.diff > 0 && { color: colors.accent }]}>
                    {row.diff > 0 ? `+${row.diff}` : row.diff}
                  </Text>
                  <Text style={[styles.td, styles.colSmall]}>{row.played > 0 ? `${Math.round(row.winRate * 100)}%` : '—'}</Text>
                </View>
              ))}
              <Text style={styles.finePrint}>
                승 3점 · 무 1점 · 패 0점 · 타이브레이크: 승점 → 득실차 → 득점 → 상대 전적(미니리그) → 조장 순서
              </Text>
            </View>

            {/* 대진표 */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                📋 대진표 ({league.completedMatches}/{league.totalMatches})
              </Text>
              {scheduleRounds.length === 0 ? (
                <Text style={styles.finePrint}>라운드 로빈 대진표는 없고 자동 매칭 경기만 기록되어 있습니다.</Text>
              ) : (
                scheduleRounds.map((round) => (
                  <View key={round} style={styles.roundBlock}>
                    <Text style={styles.roundLabel}>라운드 {round}</Text>
                    {league.matches
                      .filter((match) => match.round === round && match.source !== 'auto')
                      .map((match) => (
                        <View key={match.id} style={styles.matchCard}>
                          <View style={styles.flex}>
                            <Text style={styles.matchTeams} numberOfLines={2}>
                              {match.teamAName} vs {match.teamBName}
                            </Text>
                            {match.status === 'completed' ? (
                              <>
                                <Text style={styles.matchScore}>
                                  {match.statusType === 'void_disaster'
                                    ? '무효'
                                    : match.statusType === 'forfeit'
                                      ? '몰수'
                                      : `${match.scoreA} : ${match.scoreB}`}
                                </Text>
                                <Text style={styles.matchWinner}>
                                  {match.statusType === 'void_disaster'
                                    ? `재난/버그 무효 (점수 차 ${match.disasterScoreDiff ?? '-'})`
                                    : match.winnerTeamId === null
                                      ? '무승부'
                                      : `${match.winnerTeamName ?? '승리 팀'} 승리`}
                                </Text>
                              </>
                            ) : (
                              <Text style={styles.listMeta}>결과 미입력</Text>
                            )}
                          </View>
                          {league.status === 'ACTIVE' && canManage ? (
                            <Button
                              label={
                                busy === `result:${match.id}`
                                  ? '저장 중…'
                                  : match.status === 'completed'
                                    ? '결과 수정'
                                    : '결과 입력'
                              }
                              variant={match.status === 'completed' ? 'secondary' : 'primary'}
                              small
                              disabled={busy !== null}
                              onPress={() => openResultTarget(match)}
                            />
                          ) : null}
                        </View>
                      ))}
                  </View>
                ))
              )}
              {league.status === 'ACTIVE' && canManage ? (
                <Button
                  label={busy === 'complete' ? '종료 중…' : '리그 조기 종료'}
                  variant="ghost"
                  small
                  onPress={() => void run('complete', () => appController.completeLeague())}
                />
              ) : null}
              {league.status === 'COMPLETED' ? (
                <Text style={styles.finePrint}>종료된 리그입니다. 경기 결과는 더 이상 수정할 수 없습니다.</Text>
              ) : null}
            </View>

            {/* 7단계: 포스트시즌 — 조장 엔트리 선별 · 세트/에결 시리즈 · 지각/베네핏/패널티 */}
            {league.status === 'COMPLETED' && postseason ? (
              <PostseasonPanel league={league} postseason={postseason} myId={myId} canManage={canManage} />
            ) : null}

            {/* 팀 로스터 + 진행 중 새 클랜원 추가 */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>팀 로스터 (인원 제한 없음)</Text>
              {league.status === 'ACTIVE' && canManage ? (
                <>
                  <Text style={styles.settingLabel}>진행 중 새 클랜원 추가</Text>
                  <View style={styles.chipRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: !league.allowMidLeagueJoin }}
                      onPress={() => void run('settings', () => appController.setAllowMidLeagueJoin(false))}
                      style={[styles.chip, !league.allowMidLeagueJoin && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, !league.allowMidLeagueJoin && styles.chipTextActive]}>비허용</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: league.allowMidLeagueJoin }}
                      onPress={() => void run('settings', () => appController.setAllowMidLeagueJoin(true))}
                      style={[styles.chip, league.allowMidLeagueJoin && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, league.allowMidLeagueJoin && styles.chipTextActive]}>허용</Text>
                    </Pressable>
                  </View>
                  <Text style={styles.finePrint}>
                    {league.allowMidLeagueJoin
                      ? '허용됨 — 클랜에 새로 들어온 클랜원을 아래 팀의 “클랜원 추가”로 원하는 팀에 넣을 수 있습니다.'
                      : '새 클랜원 추가 비허용 — 허용으로 켜면 진행 중에도 새 클랜원을 원하는 팀에 추가할 수 있습니다.'}
                  </Text>
                </>
              ) : null}
              {league.teams.map((team) => (
                <View key={team.id} style={styles.teamCard}>
                  <View style={styles.teamHead}>
                    <Text style={styles.teamName} numberOfLines={1}>
                      {team.name}
                    </Text>
                    <Text style={styles.teamCount}>{team.memberCount}명</Text>
                  </View>
                  <Text style={styles.teamMembers} numberOfLines={4}>
                    {team.members.map((member) => `${member.isCaptain ? '⭐' : ''}${member.nickname}`).join(' · ')}
                  </Text>
                  {league.status === 'ACTIVE' && canManage ? (
                    league.allowMidLeagueJoin ? (
                      <Button
                        label="클랜원 추가"
                        variant="secondary"
                        small
                        onPress={() => setAddTeam(team)}
                      />
                    ) : (
                      <Text style={styles.disabledHint}>새 클랜원 추가 비허용 — 설정을 허용으로 바꾸면 추가할 수 있습니다.</Text>
                    )
                  ) : null}
                </View>
              ))}
            </View>
          </>
        ) : null}

        {league.status !== 'RECRUITING' && league.status !== 'DRAFTING' && league.status !== 'ACTIVE' && league.status !== 'COMPLETED' ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.gold} />
          </View>
        ) : null}
      </ScrollView>

      <BottomNav active="clan" />

      {/* 경기 결과 입력 모달 */}
      <ModalSheet
        visible={resultTarget !== null}
        title="경기 결과 입력"
        subtitle={
          resultTarget
            ? resultTarget.match.source === 'auto'
              ? `${resultTarget.match.teamAPlayerNames.join(' + ')} vs ${resultTarget.match.teamBPlayerNames.join(' + ')} · 자동 매칭`
              : `${resultTarget.match.teamAName} vs ${resultTarget.match.teamBName} · 라운드 ${resultTarget.match.round}`
            : undefined
        }
        dismissable
        onClose={() => setResultTarget(null)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setResultTarget(null)} />
            <Button
              label={busy ? '저장 중…' : '저장'}
              variant="primary"
              small
              loading={busy !== null && busy.startsWith('result:')}
              onPress={() => void submitResult()}
            />
          </>
        }
      >
        {resultTarget ? (
          <>
            <Text style={styles.fieldLabel}>판정 종류</Text>
            <View style={styles.chipRow}>
              {(
                [
                  ['normal', '일반'],
                  ['forfeit', '탈주 몰수'],
                  ['disaster', '재난/버그'],
                ] as const
              ).map(([type, label]) => (
                <Pressable
                  key={type}
                  accessibilityRole="button"
                  accessibilityState={{ selected: resultTarget.type === type }}
                  onPress={() =>
                    setResultTarget((prev) =>
                      prev
                        ? {
                            ...prev,
                            type,
                            abandonedTeamId: type === 'forfeit' ? (prev.abandonedTeamId ?? prev.match.teamAId) : prev.abandonedTeamId,
                          }
                        : prev,
                    )
                  }
                  style={[styles.chip, resultTarget.type === type && styles.chipActive]}
                >
                  <Text style={[styles.chipText, resultTarget.type === type && styles.chipTextActive]}>{label}</Text>
                </Pressable>
              ))}
            </View>

            {resultTarget.type === 'forfeit' ? (
              <>
                <Text style={styles.fieldLabel}>탈주한 팀 (해당 팀 몰수패)</Text>
                <View style={styles.chipRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: resultTarget.abandonedTeamId === resultTarget.match.teamAId }}
                    onPress={() =>
                      setResultTarget((prev) => (prev ? { ...prev, abandonedTeamId: prev.match.teamAId } : prev))
                    }
                    style={[
                      styles.chip,
                      resultTarget.abandonedTeamId === resultTarget.match.teamAId && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        resultTarget.abandonedTeamId === resultTarget.match.teamAId && styles.chipTextActive,
                      ]}
                    >
                      {resultTarget.match.source === 'auto'
                        ? resultTarget.match.teamAPlayerNames.join(' + ')
                        : resultTarget.match.teamAName}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: resultTarget.abandonedTeamId === resultTarget.match.teamBId }}
                    onPress={() =>
                      setResultTarget((prev) => (prev ? { ...prev, abandonedTeamId: prev.match.teamBId } : prev))
                    }
                    style={[
                      styles.chip,
                      resultTarget.abandonedTeamId === resultTarget.match.teamBId && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        resultTarget.abandonedTeamId === resultTarget.match.teamBId && styles.chipTextActive,
                      ]}
                    >
                      {resultTarget.match.source === 'auto'
                        ? resultTarget.match.teamBPlayerNames.join(' + ')
                        : resultTarget.match.teamBName}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : null}

            {resultTarget.type === 'disaster' ? (
              <>
                <Text style={styles.fieldLabel}>재난/버그 점수 차 (빈칸이면 아래 점수 차로 계산)</Text>
                <TextInput
                  value={resultTarget.disasterScoreDiff}
                  onChangeText={(text) =>
                    setResultTarget((prev) =>
                      prev ? { ...prev, disasterScoreDiff: text.replace(/[^0-9]/g, '').slice(0, 7) } : prev,
                    )
                  }
                  placeholder={`예: ${league.rules.disasterScoreThreshold}`}
                  placeholderTextColor={colors.textDim}
                  keyboardType="number-pad"
                  style={styles.input}
                  accessibilityLabel="재난 점수 차"
                />
                <Text style={styles.fieldLabel}>우세팀 (점수 차가 기준 이상일 때 승리 · 무효면 선택 불필요)</Text>
                <View style={styles.chipRow}>
                  {[resultTarget.match.teamAId, resultTarget.match.teamBId].map((teamId, idx) => (
                    <Pressable
                      key={teamId}
                      accessibilityRole="button"
                      accessibilityState={{ selected: resultTarget.leadingTeamId === teamId }}
                      onPress={() =>
                        setResultTarget((prev) => (prev ? { ...prev, leadingTeamId: teamId } : prev))
                      }
                      style={[styles.chip, resultTarget.leadingTeamId === teamId && styles.chipActive]}
                    >
                      <Text
                        style={[styles.chipText, resultTarget.leadingTeamId === teamId && styles.chipTextActive]}
                      >
                        {resultTarget.match.source === 'auto'
                          ? (idx === 0 ? resultTarget.match.teamAPlayerNames : resultTarget.match.teamBPlayerNames).join(' + ')
                          : idx === 0
                            ? resultTarget.match.teamAName
                            : resultTarget.match.teamBName}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            <Text style={styles.fieldLabel}>
              {resultTarget.match.source === 'auto'
                ? resultTarget.match.teamAPlayerNames.join(' + ')
                : resultTarget.match.teamAName}{' '}
              점수{resultTarget.type === 'forfeit' ? ' (선택)' : ''}
            </Text>
            <TextInput
              value={resultTarget.scoreA}
              onChangeText={(text) =>
                setResultTarget((prev) => (prev ? { ...prev, scoreA: text.replace(/[^0-9]/g, '').slice(0, 6) } : prev))
              }
              placeholder="예: 100"
              placeholderTextColor={colors.textDim}
              keyboardType="number-pad"
              style={styles.input}
              accessibilityLabel="팀 A 점수"
            />
            <Text style={styles.fieldLabel}>
              {resultTarget.match.source === 'auto'
                ? resultTarget.match.teamBPlayerNames.join(' + ')
                : resultTarget.match.teamBName}{' '}
              점수{resultTarget.type === 'forfeit' ? ' (선택)' : ''}
            </Text>
            <TextInput
              value={resultTarget.scoreB}
              onChangeText={(text) =>
                setResultTarget((prev) => (prev ? { ...prev, scoreB: text.replace(/[^0-9]/g, '').slice(0, 6) } : prev))
              }
              placeholder="예: 80"
              placeholderTextColor={colors.textDim}
              keyboardType="number-pad"
              style={styles.input}
              accessibilityLabel="팀 B 점수"
            />
            <Text style={styles.finePrint}>
              {resultTarget.type === 'normal'
                ? '점수가 높은 팀이 승리, 같으면 무승부입니다. 결과를 다시 입력하면 순위표·개인 승점·도감이 자동으로 다시 계산됩니다.'
                : resultTarget.type === 'forfeit'
                  ? '탈주한 팀은 몰수패, 상대 팀은 승리로 처리됩니다. 점수를 비우면 0:0으로 기록됩니다.'
                  : `점수 차가 ${league.rules.disasterScoreThreshold}점 미만이면 무효(void), 이상이면 우세팀 승리로 처리됩니다.`}
            </Text>
          </>
        ) : null}
      </ModalSheet>

      {/* 진행 중 새 클랜원 추가 모달 */}
      <ModalSheet
        visible={addTeam !== null}
        title="팀에 클랜원 추가"
        subtitle={addTeam ? `${addTeam.name} (현재 ${addTeam.memberCount}명 · 인원 제한 없음)` : undefined}
        dismissable
        onClose={() => setAddTeam(null)}
        footer={<Button label="닫기" variant="ghost" small onPress={() => setAddTeam(null)} />}
      >
        {candidates.length === 0 ? (
          <Text style={styles.emptyText}>
            추가할 수 있는 클랜원이 없습니다. 클랜에 새로 가입(승인 완료)한 클랜원이 여기에 표시됩니다.
          </Text>
        ) : (
          candidates.map((member) => (
            <View key={member.userId} style={styles.listRow}>
              <View style={styles.flex}>
                <Text style={styles.listName} numberOfLines={1}>
                  {member.nickname}
                </Text>
                <Text style={styles.listMeta}>MMR {member.mmr}</Text>
              </View>
              <Button
                label={busy ? '추가 중…' : '이 팀에 추가'}
                variant="primary"
                small
                disabled={busy !== null}
                onPress={() => {
                  if (!addTeam) return;
                  const teamId = addTeam.id;
                  void run(`add:${teamId}:${member.userId}`, async () => {
                    const ok = await appController.addLeagueTeamMember(teamId, member.userId);
                    if (ok) setAddTeam(null);
                  });
                }}
              />
            </View>
          ))
        )}
      </ModalSheet>

      {/* 규정 수정 모달 */}
      <ModalSheet
        visible={rulesOpen && editRules !== null}
        title="리그 규정 수정"
        subtitle="승패 포인트 · 도감 · 마일스톤 · 깐부 반복 · 최대 판수 · 선대기 · 재난 기준"
        dismissable
        onClose={() => setRulesOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setRulesOpen(false)} />
            <Button
              label={busy === 'settings:rules' ? '저장 중…' : '규정 저장'}
              variant="primary"
              small
              loading={busy === 'settings:rules'}
              onPress={() => void submitRulesEdit()}
            />
          </>
        }
      >
        {editRules ? (
          <LeagueRuleEditor
            rules={editRules}
            onChange={setEditRules}
            teamCount={league.teamCount}
            lastRoundStart={editLastRoundStart}
            onLastRoundStartChange={setEditLastRoundStart}
            endsAt={editEndsAt}
            onEndsAtChange={setEditEndsAt}
          />
        ) : null}
      </ModalSheet>
    </View>
  );
}

interface PostseasonSetTarget {
  seriesId: string;
  setNumber: number;
  isAceMatch: boolean;
  teamAId: string;
  teamBId: string;
  teamAName: string;
  teamBName: string;
  scoreA: string;
  scoreB: string;
  late: 'auto' | 'none' | '5' | '15';
  lateTeamId: string | null;
  autoLate: PostseasonLatePreview;
  adjustmentA: number;
  adjustmentB: number;
  note: string;
}

type LateBadgeTone = 'normal' | 'penalty' | 'forfeit' | 'idle';

function lateToneOf(preview: PostseasonLatePreview): LateBadgeTone {
  if (preview.forfeit) return 'forfeit';
  if (preview.adjustment !== 0 || preview.label.includes('-100')) return 'penalty';
  if (preview.label === '일정 미설정' || preview.label === '체크인 대기' || preview.label === '지각 없음') return 'idle';
  return 'normal';
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** ISO 시각 → KST 'YYYY-MM-DD HH:mm' */
function formatKstDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const kst = new Date(ms + KST_OFFSET_MS);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mi = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function formatKstClock(iso: string | null | undefined): string {
  const full = formatKstDateTime(iso);
  return full ? full.slice(11) : '—';
}

function kstDatePart(iso: string | null | undefined): string {
  const full = formatKstDateTime(iso);
  return full ? full.slice(0, 10) : '';
}

function kstTimePart(iso: string | null | undefined): string {
  const full = formatKstDateTime(iso);
  return full ? full.slice(11, 16) : '';
}

interface ModifierTeamDraft {
  benefitSetNumbers: string;
  benefitPoints: string;
  penaltySetNumbers: string;
  penaltyPoints: string;
  allGamesPenalty: string;
  bannedCombosMemo: string;
  note: string;
}

function rankEmoji(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return '4️⃣';
}

function modifierSummary(team: PostseasonTeamModifier): string {
  const parts: string[] = [];
  if (team.benefitSetNumbers.length > 0 && team.benefitPoints !== 0) {
    parts.push(
      `랜덤 ${team.benefitSetNumbers.length}게임 ${team.benefitPoints > 0 ? '+' : ''}${team.benefitPoints}점 (${team.benefitSetNumbers.join(', ')}세트)`,
    );
  }
  if (team.penaltySetNumbers.length > 0 && team.penaltyPoints !== 0) {
    parts.push(`랜덤 ${team.penaltySetNumbers.length}게임 ${team.penaltyPoints}점 (${team.penaltySetNumbers.join(', ')}세트)`);
  }
  if (team.allGamesPenalty !== 0) parts.push(`모든 경기 ${team.allGamesPenalty}점`);
  return parts.length > 0 ? parts.join(' · ') : '베네핏/패널티 없음';
}

function parseSetNumberList(text: string): number[] {
  return text
    .split(/[^0-9]+/)
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value >= 1);
}

/** 7단계: 포스트시즌 패널 — 조장 엔트리 선별 · 시리즈 스코어보드 · 세트 결과(지각/베네핏) · 순위별 베네핏/패널티 */
function PostseasonPanel({
  league,
  postseason,
  myId,
  canManage,
}: {
  league: LeagueDetail;
  postseason: PostseasonView;
  myId: string | null;
  canManage: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const [startOpen, setStartOpen] = useState(false);
  const [startMinGames, setStartMinGames] = useState(String(postseason.minGamesForPostseason));
  const [startAllowIneligible, setStartAllowIneligible] = useState(postseason.allowIneligiblePlayers);
  const [startAllowDuplicate, setStartAllowDuplicate] = useState(postseason.allowDuplicateSetPlayers);

  const [lineupTarget, setLineupTarget] = useState<{ seriesId: string; teamId: string } | null>(null);
  const [lineupSets, setLineupSets] = useState<Record<number, string[]>>({});
  const [acePicks, setAcePicks] = useState<string[]>([]);

  const [setTarget, setSetTarget] = useState<PostseasonSetTarget | null>(null);

  const [scheduleTarget, setScheduleTarget] = useState<{
    seriesId: string;
    seriesLabel: string;
    teamAName: string;
    teamBName: string;
    maxSets: number;
    hasAceMatch: boolean;
    target: 'series' | number;
  } | null>(null);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');

  const [drawOpen, setDrawOpen] = useState(false);

  const [modOpen, setModOpen] = useState(false);
  const [modDrafts, setModDrafts] = useState<Record<string, ModifierTeamDraft>>({});
  const [modNotes, setModNotes] = useState('');

  const myTeamId = myId
    ? (league.teams.find((team) => team.members.some((member) => member.userId === myId))?.id ?? null)
    : null;
  const eligibilityByUser = useMemo(
    () => new Map(postseason.eligibility.map((row) => [row.userId, row])),
    [postseason.eligibility],
  );

  const run = async <T,>(key: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(key);
    try {
      return await action();
    } finally {
      setBusy(null);
    }
  };

  const openStart = () => {
    setStartMinGames(String(postseason.minGamesForPostseason));
    setStartAllowIneligible(postseason.allowIneligiblePlayers);
    setStartAllowDuplicate(postseason.allowDuplicateSetPlayers);
    setStartOpen(true);
  };

  const submitStart = async () => {
    const minGames = Number(startMinGames);
    if (!Number.isInteger(minGames) || minGames < 0 || minGames > 1000) {
      appController.showNotice('최소 출전 판수는 0 이상의 정수로 입력하세요.', 'error');
      return;
    }
    const ok = await run('postseason:start', () =>
      appController.startPostseason({
        minGamesForPostseason: minGames,
        allowIneligiblePlayers: startAllowIneligible,
        allowDuplicateSetPlayers: startAllowDuplicate,
        voiceChatRequired: postseason.voiceChatRequired,
      }),
    );
    if (ok) setStartOpen(false);
  };

  const openLineup = (series: PostseasonSeriesView, teamId: string) => {
    const lineup = series.lineups.find((entry) => entry.teamId === teamId);
    const initial: Record<number, string[]> = {};
    for (const set of lineup?.sets ?? []) initial[set.setNumber] = [...set.playerIds];
    setLineupSets(initial);
    setAcePicks(lineup ? [...lineup.acePlayerIds] : []);
    setLineupTarget({ seriesId: series.id, teamId });
  };

  const toggleLineupPlayer = (setNumber: number, userId: string) => {
    setLineupSets((prev) => {
      const current = prev[setNumber] ?? [];
      if (current.includes(userId)) {
        return { ...prev, [setNumber]: current.filter((id) => id !== userId) };
      }
      if (current.length >= 2) {
        appController.showNotice('각 세트는 2명만 선택할 수 있습니다. 한 명을 빼고 다시 선택하세요.', 'info');
        return prev;
      }
      return { ...prev, [setNumber]: [...current, userId] };
    });
  };

  const toggleAcePick = (userId: string) => {
    setAcePicks((prev) => {
      if (prev.includes(userId)) return prev.filter((id) => id !== userId);
      if (prev.length >= 2) {
        appController.showNotice('에결 멤버는 최대 2명까지 선택할 수 있습니다.', 'info');
        return prev;
      }
      return [...prev, userId];
    });
  };

  const submitLineup = async () => {
    if (!lineupTarget) return;
    const series = postseason.series.find((entry) => entry.id === lineupTarget.seriesId);
    if (!series) return;
    const sets = Object.entries(lineupSets)
      .filter(([, ids]) => ids.length > 0)
      .map(([setNumber, ids]) => ({ setNumber: Number(setNumber), playerIds: ids }));
    if (sets.some((entry) => entry.playerIds.length !== 2)) {
      appController.showNotice('각 세트는 정확히 2명을 선택해야 합니다. (선택 중인 세트를 비우거나 2명을 채우세요)', 'error');
      return;
    }
    if (sets.length === 0) {
      appController.showNotice('최소 1개 세트에 2인 페어를 선택하세요.', 'error');
      return;
    }
    const ok = await run(`lineup:${series.id}`, () =>
      appController.submitPostseasonLineup(series.id, {
        teamId: lineupTarget.teamId,
        sets,
        ...(series.hasAceMatch ? { acePlayerIds: acePicks } : {}),
      }),
    );
    if (ok) setLineupTarget(null);
  };

  const openSetTarget = (series: PostseasonSeriesView, set: PostseasonSeriesView['sets'][number]) => {
    let late: PostseasonSetTarget['late'];
    if (set.status === 'completed') {
      if (set.autoLateSource === 'checkin' || set.lateMinutes === null) late = 'auto';
      else if (set.lateMinutes >= 15) late = '15';
      else if (set.lateMinutes >= 5) late = '5';
      else late = 'none';
    } else {
      late = set.scheduledAt ? 'auto' : 'none';
    }
    setSetTarget({
      seriesId: series.id,
      setNumber: set.setNumber,
      isAceMatch: set.isAceMatch,
      teamAId: series.teamAId,
      teamBId: series.teamBId,
      teamAName: series.teamAName,
      teamBName: series.teamBName,
      scoreA: set.scoreA !== null ? String(set.scoreA) : '',
      scoreB: set.scoreB !== null ? String(set.scoreB) : '',
      late,
      lateTeamId: set.lateTeamId ?? series.teamAId,
      autoLate: set.latePreview,
      adjustmentA: set.adjustmentA,
      adjustmentB: set.adjustmentB,
      note: set.note,
    });
  };

  const submitSetResult = async () => {
    if (!setTarget) return;
    const scoreA = Number(setTarget.scoreA);
    const scoreB = Number(setTarget.scoreB);
    if (
      setTarget.scoreA.trim() === '' ||
      setTarget.scoreB.trim() === '' ||
      !Number.isInteger(scoreA) ||
      !Number.isInteger(scoreB) ||
      scoreA < 0 ||
      scoreB < 0
    ) {
      appController.showNotice('두 조 점수를 0 이상의 정수로 입력하세요.', 'error');
      return;
    }
    // auto = lateMinutes 생략 → 서버가 체크인/실제 시작 시각 + 예정 시각으로 자동 계산
    // none = 0(수동 고정, 지각 없음) / 5·15 = 수동 지정
    const latePayload: { lateMinutes?: number; lateTeamId?: string } = {};
    if (setTarget.late === 'none') {
      latePayload.lateMinutes = 0;
    } else if (setTarget.late === '5' || setTarget.late === '15') {
      latePayload.lateMinutes = Number(setTarget.late);
      latePayload.lateTeamId = setTarget.lateTeamId ?? setTarget.teamAId;
    }
    const ok = await run(`set:${setTarget.seriesId}:${setTarget.setNumber}`, () =>
      appController.recordPostseasonSetResult(setTarget.seriesId, setTarget.setNumber, {
        scoreA,
        scoreB,
        adjustmentA: setTarget.adjustmentA,
        adjustmentB: setTarget.adjustmentB,
        ...latePayload,
        ...(setTarget.note.trim().length > 0 ? { note: setTarget.note.trim() } : {}),
      }),
    );
    if (ok) setSetTarget(null);
  };

  const openSchedule = (series: PostseasonSeriesView, target: 'series' | number) => {
    const sourceIso =
      target === 'series'
        ? series.scheduledAt
        : (series.sets.find((entry) => entry.setNumber === target)?.ownScheduledAt ?? null);
    setScheduleDate(kstDatePart(sourceIso));
    setScheduleTime(kstTimePart(sourceIso));
    setScheduleTarget({
      seriesId: series.id,
      seriesLabel: `${series.title} · ${series.teamAName} vs ${series.teamBName}`,
      teamAName: series.teamAName,
      teamBName: series.teamBName,
      maxSets: series.maxSets,
      hasAceMatch: series.hasAceMatch,
      target,
    });
  };

  const submitSchedule = async () => {
    if (!scheduleTarget) return;
    const date = scheduleDate.trim();
    const time = scheduleTime.trim();
    let scheduledAt: string | null = null;
    if (date.length > 0 || time.length > 0) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
        appController.showNotice('날짜는 YYYY-MM-DD, 시각은 HH:mm 형식으로 입력하세요. (예: 2026-12-28 / 20:00)', 'error');
        return;
      }
      scheduledAt = `${date} ${time}`;
    }
    const ok = await run(`postseason:schedule:${scheduleTarget.seriesId}`, () =>
      appController.setPostseasonSchedule(scheduleTarget.seriesId, {
        scheduledAt,
        ...(scheduleTarget.target === 'series' ? {} : { setNumber: scheduleTarget.target }),
      }),
    );
    if (ok) setScheduleTarget(null);
  };

  const checkInSet = async (series: PostseasonSeriesView, set: PostseasonSetView) => {
    if (!myTeamId) return;
    await run(`checkin:${series.id}:${set.setNumber}`, () =>
      appController.checkInPostseasonSet(series.id, set.setNumber, { teamId: myTeamId }),
    );
  };

  const openModifiers = () => {
    const modifiers: PostseasonModifiers | null = postseason.modifiers;
    const drafts: Record<string, ModifierTeamDraft> = {};
    for (const team of modifiers?.teams ?? []) {
      drafts[team.teamId] = {
        benefitSetNumbers: team.benefitSetNumbers.join(', '),
        benefitPoints: String(team.benefitPoints),
        penaltySetNumbers: team.penaltySetNumbers.join(', '),
        penaltyPoints: String(team.penaltyPoints),
        allGamesPenalty: String(team.allGamesPenalty),
        bannedCombosMemo: team.bannedCombosMemo,
        note: team.note,
      };
    }
    setModDrafts(drafts);
    setModNotes((modifiers?.notes ?? []).join('\n'));
    setModOpen(true);
  };

  const submitModifiers = async () => {
    const series = postseason.series[0];
    if (!series) return;
    const teams = (postseason.modifiers?.teams ?? []).map((team) => {
      const draft = modDrafts[team.teamId];
      return {
        teamId: team.teamId,
        benefitSetNumbers: parseSetNumberList(draft?.benefitSetNumbers ?? ''),
        benefitPoints: Number(draft?.benefitPoints ?? '0') || 0,
        penaltySetNumbers: parseSetNumberList(draft?.penaltySetNumbers ?? ''),
        penaltyPoints: Number(draft?.penaltyPoints ?? '0') || 0,
        allGamesPenalty: Number(draft?.allGamesPenalty ?? '0') || 0,
        bannedCombosMemo: draft?.bannedCombosMemo ?? '',
        note: draft?.note ?? '',
      };
    });
    const notes = modNotes
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const ok = await run('postseason:modifiers', () =>
      appController.applyPostseasonModifiers(series.id, { teams, notes, applied: true }),
    );
    if (ok) setModOpen(false);
  };

  const lineupSeries = lineupTarget ? (postseason.series.find((entry) => entry.id === lineupTarget.seriesId) ?? null) : null;
  const lineupTeam = lineupTarget ? (league.teams.find((team) => team.id === lineupTarget.teamId) ?? null) : null;

  return (
    <>
      <View style={styles.card}>
        <View style={styles.sectionHeadInline}>
          <Text style={styles.sectionTitle}>🔥 포스트시즌</Text>
          {postseason.started ? (
            <View style={styles.postSeasonBadge}>
              <Text style={styles.postSeasonBadgeText}>{postseason.status === 'COMPLETED' ? '종료' : '진행 중'}</Text>
            </View>
          ) : null}
        </View>

        {postseason.voiceChatRequired ? (
          <View style={styles.voiceNotice}>
            <Text style={styles.voiceNoticeText}>🎙️ {postseason.voiceChatNotice}</Text>
          </View>
        ) : null}

        {!postseason.started ? (
          <>
            <View style={styles.postseasonBox}>
              <Text style={styles.settingLabel}>포스트시즌 자동 포맷 · 참가 {league.participants.length}명</Text>
              <Text style={styles.postseasonLabel}>{postseason.formatLabel}</Text>
              <Text style={styles.finePrint}>{postseason.format.description}</Text>
            </View>
            <Text style={styles.finePrint}>
              최소 출전 {postseason.minGamesForPostseason}판 자격 · 에결 {postseason.hasAceMatch ? '있음' : '없음'} · 시리즈 내 동일
              멤버 중복 출전 {postseason.allowDuplicateSetPlayers ? '허용(경고)' : '차단'}
            </Text>
            <Text style={styles.settingLabel}>
              최소 출전 자격 현황 ({postseason.eligibility.filter((row) => row.eligible).length}/{postseason.eligibility.length}명
              충족 · 기준 {postseason.minGamesForPostseason}판)
            </Text>
            <View style={styles.chipRow}>
              {postseason.eligibility.map((row) => (
                <View key={row.userId} style={[styles.slotBox, !row.eligible && { borderColor: colors.warning }]}>
                  <Text style={[styles.slotText, !row.eligible && { color: colors.warning }]}>
                    {row.eligible ? '✅' : '⚠️'} {row.nickname} ({row.gamesPlayed}판)
                  </Text>
                </View>
              ))}
            </View>
            {postseason.canStart ? (
              <Button
                label={busy === 'postseason:start' ? '시작 중…' : '🔥 포스트시즌 시작'}
                variant="gold"
                loading={busy === 'postseason:start'}
                onPress={openStart}
              />
            ) : (
              <Text style={styles.finePrint}>
                {league.status === 'COMPLETED'
                  ? '클랜장/부클랜장이 포스트시즌을 시작합니다.'
                  : '리그가 종료(COMPLETED)된 뒤 포스트시즌을 시작할 수 있습니다.'}
              </Text>
            )}
          </>
        ) : (
          <>
            {postseason.championTeamName ? (
              <View style={styles.championBanner}>
                <Text style={styles.championText}>🏆 포스트시즌 우승: {postseason.championTeamName}</Text>
              </View>
            ) : null}
            <Text style={styles.finePrint}>
              {postseason.formatLabel} · 최소 출전 {postseason.minGamesForPostseason}판 자격
              {postseason.allowIneligiblePlayers ? ' (관리자 예외 허용)' : ''} · 동일 멤버 중복 출전{' '}
              {postseason.allowDuplicateSetPlayers ? '허용(경고)' : '차단'}
            </Text>

            {postseason.series.map((series) => (
              <View key={series.id} style={styles.seriesBox}>
                <View style={styles.sectionHeadInline}>
                  <Text style={styles.seriesTitle}>
                    {series.title} · {series.stageLabel}
                  </Text>
                  <View style={styles.captainBadge}>
                    <Text style={styles.captainBadgeText}>
                      {series.status === 'COMPLETED' ? '종료' : series.status === 'IN_PROGRESS' ? '진행 중' : '엔트리 대기'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.seriesScore}>{series.scoreLabel}</Text>
                <Text style={styles.seriesMeta}>
                  {series.teamARank}위 {series.teamAName} vs {series.teamBRank}위 {series.teamBName} · 선승 {series.winsRequired}
                  {series.hasAceMatch ? ` · 에결 있음 (정규 ${series.regularSets}세트 + 에결)` : ''}
                </Text>
                <View style={styles.scheduleRow}>
                  <Text style={styles.scheduleText}>
                    ⏰ 예정 시각: {series.scheduledAt ? `${formatKstDateTime(series.scheduledAt)} (KST)` : '미정'}
                  </Text>
                  {canManage && series.status !== 'COMPLETED' ? (
                    <Button
                      label="일정 설정"
                      variant="secondary"
                      small
                      disabled={busy !== null}
                      onPress={() => openSchedule(series, 'series')}
                    />
                  ) : null}
                </View>
                {series.isRevealed ? (
                  <View style={styles.revealedBadge}>
                    <Text style={styles.revealedBadgeText}>✨ 동시 공개 완료!</Text>
                  </View>
                ) : null}
                {series.winnerTeamName ? (
                  <Text style={styles.matchWinner}>🏆 시리즈 우승: {series.winnerTeamName}</Text>
                ) : series.acePending ? (
                  <Text style={styles.warningText}>정규 세트 동점 — 에결({series.maxSets}세트)로 승부를 가립니다.</Text>
                ) : null}
                {series.aceWinnerName ? <Text style={styles.matchWinner}>에결 승리: {series.aceWinnerName}</Text> : null}

                {series.sets.map((set) => {
                  const aNames = set.teamAPlayers.length > 0 ? set.teamAPlayers.map((p) => p.nickname).join(' + ') : '엔트리 미제출';
                  const bNames = set.teamBPlayers.length > 0 ? set.teamBPlayers.map((p) => p.nickname).join(' + ') : '엔트리 미제출';
                  const lateTone = lateToneOf(set.latePreview);
                  const mySide = myTeamId === series.teamAId ? 'A' : myTeamId === series.teamBId ? 'B' : null;
                  const myCheckInAt = mySide === 'A' ? set.teamACheckInAt : mySide === 'B' ? set.teamBCheckInAt : null;
                  const adjustments: string[] = [];
                  if (set.adjustmentA !== 0) adjustments.push(`${series.teamAName} 보정 ${set.adjustmentA > 0 ? '+' : ''}${set.adjustmentA}`);
                  if (set.adjustmentB !== 0) adjustments.push(`${series.teamBName} 보정 ${set.adjustmentB > 0 ? '+' : ''}${set.adjustmentB}`);
                  if (set.modifierAdjustmentA !== 0)
                    adjustments.push(`${series.teamAName} 베네핏/패널티 ${set.modifierAdjustmentA > 0 ? '+' : ''}${set.modifierAdjustmentA}`);
                  if (set.modifierAdjustmentB !== 0)
                    adjustments.push(`${series.teamBName} 베네핏/패널티 ${set.modifierAdjustmentB > 0 ? '+' : ''}${set.modifierAdjustmentB}`);
                  if (set.lateMinutes !== null && set.lateMinutes > 0) {
                    adjustments.push(
                      set.lateForfeit
                        ? `${set.lateTeamName ?? '지각 조'} ${set.lateMinutes}분 지각 — 탈주패`
                        : `${set.lateTeamName ?? '지각 조'} ${set.lateMinutes}분 지각 ${set.lateAdjustment}점`,
                    );
                  }
                  const hasAdjust =
                    set.adjustmentA !== 0 ||
                    set.adjustmentB !== 0 ||
                    set.modifierAdjustmentA !== 0 ||
                    set.modifierAdjustmentB !== 0 ||
                    set.lateAdjustment !== 0;
                  return (
                    <View key={set.setNumber} style={styles.setRow}>
                      <View style={styles.flex}>
                        <Text style={styles.setTitle}>
                          {set.label}
                          {set.isAceMatch ? ' (에이스 결정전)' : ''}
                        </Text>
                        <Text style={styles.setScheduleLine}>
                          ⏰ {set.scheduledAt ? `${formatKstDateTime(set.scheduledAt)} (KST)` : '미정'}
                          {set.ownScheduledAt ? ' · 세트 지정' : ''}
                        </Text>
                        <Text style={styles.setBreakdown}>
                          {series.teamAName}: {aNames} · {series.teamBName}: {bNames}
                        </Text>
                        <Text style={styles.setBreakdown}>
                          체크인 — {series.teamAName}: {set.teamACheckInAt ? formatKstClock(set.teamACheckInAt) : '—'} ·{' '}
                          {series.teamBName}: {set.teamBCheckInAt ? formatKstClock(set.teamBCheckInAt) : '—'}
                        </Text>
                        <View style={styles.lateBadgeRow}>
                          <View
                            style={[
                              styles.lateBadge,
                              lateTone === 'normal' && styles.lateBadgeNormal,
                              lateTone === 'penalty' && styles.lateBadgePenalty,
                              lateTone === 'forfeit' && styles.lateBadgeForfeit,
                            ]}
                          >
                            <Text
                              style={[
                                styles.lateBadgeText,
                                lateTone === 'normal' && { color: colors.accent },
                                lateTone === 'penalty' && { color: colors.warning },
                                lateTone === 'forfeit' && { color: colors.dangerSoft },
                              ]}
                            >
                              ⏱ {set.latePreview.label}
                              {set.latePreview.lateTeamName ? ` · ${set.latePreview.lateTeamName}` : ''}
                              {set.latePreview.provisional ? ' (잠정)' : ''}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.setBreakdown}>
                          {series.teamAName}: {set.lateTeamA.label} · {series.teamBName}: {set.lateTeamB.label}
                        </Text>
                        {mySide ? (
                          myCheckInAt ? (
                            <Text style={styles.checkedInText}>✅ 우리 팀 체크인 {formatKstClock(myCheckInAt)}</Text>
                          ) : set.status === 'completed' || series.status === 'COMPLETED' ? null : (
                            <Button
                              label={busy === `checkin:${series.id}:${set.setNumber}` ? '체크인 중…' : '우리 팀 체크인'}
                              variant="primary"
                              small
                              disabled={busy !== null}
                              onPress={() => void checkInSet(series, set)}
                            />
                          )
                        ) : null}
                        {set.status === 'completed' ? (
                          <>
                            <Text style={styles.setScore}>
                              {set.effectiveScoreA} : {set.effectiveScoreB}
                              {set.scoreA !== null && set.scoreB !== null && hasAdjust ? ` (원점수 ${set.scoreA} : ${set.scoreB})` : ''}
                            </Text>
                            <Text style={styles.setBreakdown}>
                              {set.winnerTeamName ? `${set.winnerTeamName} 승` : '무승부'}
                              {adjustments.length > 0 ? ` · ${adjustments.join(' · ')}` : ''}
                            </Text>
                          </>
                        ) : (
                          <Text style={styles.setBreakdown}>결과 미입력</Text>
                        )}
                      </View>
                      {canManage && series.status !== 'COMPLETED' && !(set.isAceMatch && !series.acePending) ? (
                        <Button
                          label={
                            busy === `set:${series.id}:${set.setNumber}`
                              ? '저장 중…'
                              : set.status === 'completed'
                                ? '수정'
                                : '결과 입력'
                          }
                          variant={set.status === 'completed' ? 'secondary' : 'primary'}
                          small
                          disabled={busy !== null}
                          onPress={() => openSetTarget(series, set)}
                        />
                      ) : null}
                    </View>
                  );
                })}

                {series.lineups.map((lineup) => (
                  <View key={lineup.teamId} style={styles.lineupBox}>
                    <View style={styles.sectionHeadInline}>
                      <Text style={styles.lineupTitle}>
                        {lineup.teamName}
                        {lineup.teamId === myTeamId ? ' (내 조)' : ''} ·{' '}
                        {lineup.hidden
                          ? '🔒 제출 완료 (양 팀 제출 시 동시 공개)'
                          : lineup.submitted
                            ? '엔트리 제출됨'
                            : '엔트리 미제출'}
                      </Text>
                      {lineup.canSubmit ? (
                        <Button
                          label={lineup.submitted ? '엔트리 수정' : '엔트리 선별'}
                          variant="secondary"
                          small
                          disabled={busy !== null}
                          onPress={() => openLineup(series, lineup.teamId)}
                        />
                      ) : null}
                    </View>
                    {lineup.hidden ? (
                      <Text style={styles.finePrint}>
                        🔒 상대 팀이 제출하면 양 팀 엔트리가 동시에 공개됩니다. 공개 전까지 선수 명단은 서버에서 마스킹됩니다.
                      </Text>
                    ) : lineup.submitted ? (
                      <>
                        {lineup.sets.map((set) => (
                          <Text key={set.setNumber} style={[styles.setBreakdown, !set.eligible && { color: colors.warning }]}>
                            세트 {set.setNumber}: {set.playerNames.join(' + ')}
                            {set.ineligibleNames.length > 0 ? ` ⚠️ 미달 ${set.ineligibleNames.join(', ')}` : ''}
                          </Text>
                        ))}
                        {series.hasAceMatch ? (
                          <Text style={styles.setBreakdown}>
                            에결 멤버: {lineup.acePlayerNames.length > 0 ? lineup.acePlayerNames.join(' + ') : '미지정'}
                          </Text>
                        ) : null}
                        {!lineup.isRevealed ? (
                          <Text style={styles.finePrint}>🔒 상대 제출 대기 중 — 양 팀 제출 시 동시 공개</Text>
                        ) : null}
                        <Text style={styles.finePrint}>
                          제출: {lineup.submittedByName ?? '조장'}
                          {lineup.proxy ? ' (관리자 대리)' : ''} · {lineup.updatedAt?.slice(0, 16).replace('T', ' ') ?? '-'}
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.finePrint}>
                        조장이 세트별 2인 페어{series.hasAceMatch ? '와 에결 멤버' : ''}를 선별해 제출합니다.
                      </Text>
                    )}
                    {lineup.warnings.map((warning, index) => (
                      <Text key={`${lineup.teamId}-warn-${index}`} style={styles.warningText}>
                        ⚠️ {warning}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            ))}
          </>
        )}
      </View>

      {postseason.started ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>🎯 최소 출전 자격 현황 (기준 {postseason.minGamesForPostseason}판)</Text>
          <Text style={styles.finePrint}>
            정규 리그 출전 판수로 포스트시즌 자격을 자동 판정합니다.
            {postseason.allowIneligiblePlayers ? ' 관리자 예외 허용이 켜져 있어 미달 선수도 엔트리에 넣을 수 있습니다.' : ''}
          </Text>
          {postseason.eligibility.map((row) => (
            <View key={row.userId} style={styles.listRow}>
              <View style={styles.flex}>
                <Text style={styles.listName} numberOfLines={1}>
                  {row.nickname} · {row.teamName ?? '—'}
                </Text>
                <Text style={styles.listMeta}>
                  정규 {row.gamesPlayed}판 / 최소 {row.minGames}판
                </Text>
              </View>
              <View style={[styles.captainBadge, !row.eligible && { borderColor: colors.warning }]}>
                <Text style={[styles.captainBadgeText, !row.eligible && { color: colors.warning }]}>{row.label}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {postseason.started && postseason.modifiers ? (
        <View style={styles.card}>
          <View style={styles.sectionHeadInline}>
            <Text style={styles.sectionTitle}>🎁 순위별 베네핏/패널티</Text>
            {canManage ? (
              <View style={styles.inlineButtons}>
                <Button
                  label={postseason.modifiers.draw ? '🪜🎰 추첨 결과 보기' : '🪜🎰 사다리/핀볼 추첨'}
                  variant="gold"
                  small
                  disabled={busy !== null}
                  onPress={() => setDrawOpen(true)}
                />
                <Button
                  label={postseason.modifiers.applied ? '확인·수정' : '확인·적용'}
                  variant="secondary"
                  small
                  disabled={busy !== null}
                  onPress={openModifiers}
                />
              </View>
            ) : null}
          </View>
          <Text style={styles.finePrint}>
            {postseason.modifiers.applied
              ? '적용됨 — 세트 결과에 베네핏/패널티가 자동 반영됩니다.'
              : '자동 초안 — 클랜 관리자가 확인·수정 후 적용하면 세트 결과에 반영됩니다.'}
          </Text>
          {postseason.modifiers.draw ? (
            <Text style={styles.drawSummary}>
              🎲 추첨: {postseason.modifiers.draw.method === 'ladder' ? '🪜 사다리타기' : '🎰 핀볼 추첨'} · 시드{' '}
              {postseason.modifiers.draw.seed}
              {postseason.modifiers.draw.drawnAt ? ` · ${formatKstDateTime(postseason.modifiers.draw.drawnAt)}` : ''}
            </Text>
          ) : null}
          {[...postseason.modifiers.teams]
            .sort((a, b) => a.rank - b.rank)
            .map((team) => (
              <View key={team.teamId} style={styles.modRow}>
                <Text style={styles.modRank}>
                  {rankEmoji(team.rank)} {team.rank}등조
                </Text>
                <View style={styles.flex}>
                  <Text style={styles.listName} numberOfLines={1}>
                    {team.teamName}
                  </Text>
                  <Text style={styles.listMeta}>{modifierSummary(team)}</Text>
                  {team.bannedCombosMemo ? <Text style={styles.warningText}>메모: {team.bannedCombosMemo}</Text> : null}
                  {team.note ? <Text style={styles.finePrint}>{team.note}</Text> : null}
                </View>
              </View>
            ))}
          {postseason.modifiers.notes.map((note, index) => (
            <Text key={`mod-note-${index}`} style={styles.finePrint}>
              • {note}
            </Text>
          ))}
        </View>
      ) : null}

      <ModalSheet
        visible={startOpen}
        title="포스트시즌 시작"
        subtitle={`${postseason.formatLabel} · 참가 ${league.participants.length}명 자동 포맷`}
        dismissable
        onClose={() => setStartOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setStartOpen(false)} />
            <Button
              label={busy === 'postseason:start' ? '시작 중…' : '포스트시즌 시작'}
              variant="gold"
              small
              loading={busy === 'postseason:start'}
              onPress={() => void submitStart()}
            />
          </>
        }
      >
        <Text style={styles.finePrint}>{postseason.voiceChatNotice}</Text>
        <Text style={styles.fieldLabel}>최소 출전 판수 자격 (기본 7판)</Text>
        <TextInput
          value={startMinGames}
          onChangeText={(text) => setStartMinGames(text.replace(/[^0-9]/g, '').slice(0, 4))}
          keyboardType="number-pad"
          style={styles.input}
          accessibilityLabel="포스트시즌 최소 출전 판수"
        />
        <Text style={styles.fieldLabel}>자격 미달 선수 — 관리자 예외</Text>
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !startAllowIneligible }}
            onPress={() => setStartAllowIneligible(false)}
            style={[styles.chip, !startAllowIneligible && styles.chipActive]}
          >
            <Text style={[styles.chipText, !startAllowIneligible && styles.chipTextActive]}>예외 불허 (미달 선수 차단)</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: startAllowIneligible }}
            onPress={() => setStartAllowIneligible(true)}
            style={[styles.chip, startAllowIneligible && styles.chipActive]}
          >
            <Text style={[styles.chipText, startAllowIneligible && styles.chipTextActive]}>예외 허용</Text>
          </Pressable>
        </View>
        <Text style={styles.fieldLabel}>시리즈 내 동일 멤버 중복 출전</Text>
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !startAllowDuplicate }}
            onPress={() => setStartAllowDuplicate(false)}
            style={[styles.chip, !startAllowDuplicate && styles.chipActive]}
          >
            <Text style={[styles.chipText, !startAllowDuplicate && styles.chipTextActive]}>차단 (기본)</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: startAllowDuplicate }}
            onPress={() => setStartAllowDuplicate(true)}
            style={[styles.chip, startAllowDuplicate && styles.chipActive]}
          >
            <Text style={[styles.chipText, startAllowDuplicate && styles.chipTextActive]}>허용 (경고 표시)</Text>
          </Pressable>
        </View>
        <Text style={styles.finePrint}>
          정규 리그 순위로 대진을 만들고, 순위별 베네핏/패널티 초안(1등조 2개 조합 금지·랜덤 2게임 +100 / 3등조 랜덤 3게임 -100 / 4개
          조 이상 꼴등조 전 경기 -100)을 자동 생성합니다.
        </Text>
      </ModalSheet>

      <ModalSheet
        visible={lineupTarget !== null && lineupSeries !== null && lineupTeam !== null}
        title={lineupTeam ? `${lineupTeam.name} 조장 엔트리 선별` : '조장 엔트리 선별'}
        subtitle={lineupSeries ? `${lineupSeries.title} · ${lineupSeries.formatLabel}` : undefined}
        dismissable
        onClose={() => setLineupTarget(null)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setLineupTarget(null)} />
            <Button
              label={busy?.startsWith('lineup:') ? '제출 중…' : '엔트리 제출'}
              variant="gold"
              small
              loading={busy?.startsWith('lineup:') ?? false}
              onPress={() => void submitLineup()}
            />
          </>
        }
      >
        {lineupSeries && lineupTeam ? (
          <>
            <Text style={styles.finePrint}>
              세트별로 같은 조 2인 페어를 탭해서 선택하세요. 자격 배지(✅ 충족 / ⚠️ 미달)는 정규 리그 최소{' '}
              {postseason.minGamesForPostseason}판 기준입니다.
              {postseason.allowDuplicateSetPlayers
                ? ' 동일 멤버 중복 출전은 허용되지만 경고가 표시됩니다.'
                : ' 동일 멤버는 시리즈 내 한 세트에만 출전할 수 있습니다.'}
            </Text>
            {Array.from({ length: lineupSeries.regularSets }, (_, index) => index + 1).map((setNumber) => {
              const selected = lineupSets[setNumber] ?? [];
              return (
                <View key={setNumber} style={styles.lineupSetBlock}>
                  <Text style={styles.settingLabel}>
                    세트 {setNumber} · {selected.length}/2명
                  </Text>
                  <View style={styles.chipRow}>
                    {lineupTeam.members.map((member) => {
                      const active = selected.includes(member.userId);
                      const row = eligibilityByUser.get(member.userId);
                      const eligible = row?.eligible ?? true;
                      return (
                        <Pressable
                          key={member.userId}
                          accessibilityRole="button"
                          accessibilityLabel={`세트 ${setNumber} ${member.nickname}`}
                          accessibilityState={{ selected: active }}
                          onPress={() => toggleLineupPlayer(setNumber, member.userId)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {active ? '✓ ' : ''}
                            {eligible ? '✅' : '⚠️'} {member.nickname}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={styles.finePrint}>
                    선택:{' '}
                    {selected.length === 0
                      ? '미선택'
                      : selected.map((id) => lineupTeam.members.find((m) => m.userId === id)?.nickname ?? id).join(' + ')}
                  </Text>
                </View>
              );
            })}
            {lineupSeries.hasAceMatch ? (
              <View style={styles.lineupSetBlock}>
                <Text style={styles.settingLabel}>에결 멤버 (정규 세트 동점 시 최대 2명)</Text>
                <View style={styles.chipRow}>
                  {lineupTeam.members.map((member) => {
                    const active = acePicks.includes(member.userId);
                    const row = eligibilityByUser.get(member.userId);
                    const eligible = row?.eligible ?? true;
                    return (
                      <Pressable
                        key={member.userId}
                        accessibilityRole="button"
                        accessibilityLabel={`에결 ${member.nickname}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => toggleAcePick(member.userId)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {active ? '✓ ' : ''}
                          {eligible ? '✅' : '⚠️'} {member.nickname}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </>
        ) : null}
      </ModalSheet>

      <ModalSheet
        visible={setTarget !== null}
        title={setTarget ? `${setTarget.isAceMatch ? '에결' : `세트 ${setTarget.setNumber}`} 결과 입력` : '세트 결과 입력'}
        subtitle={setTarget ? `${setTarget.teamAName} vs ${setTarget.teamBName}` : undefined}
        dismissable
        onClose={() => setSetTarget(null)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setSetTarget(null)} />
            <Button
              label={busy?.startsWith('set:') ? '저장 중…' : '저장'}
              variant="primary"
              small
              loading={busy?.startsWith('set:') ?? false}
              onPress={() => void submitSetResult()}
            />
          </>
        }
      >
        {setTarget ? (
          <>
            <Text style={styles.fieldLabel}>{setTarget.teamAName} 점수</Text>
            <TextInput
              value={setTarget.scoreA}
              onChangeText={(text) => setSetTarget((prev) => (prev ? { ...prev, scoreA: text.replace(/[^0-9]/g, '').slice(0, 6) } : prev))}
              placeholder="예: 100"
              placeholderTextColor={colors.textDim}
              keyboardType="number-pad"
              style={styles.input}
              accessibilityLabel="포스트시즌 팀 A 점수"
            />
            <Text style={styles.fieldLabel}>{setTarget.teamBName} 점수</Text>
            <TextInput
              value={setTarget.scoreB}
              onChangeText={(text) => setSetTarget((prev) => (prev ? { ...prev, scoreB: text.replace(/[^0-9]/g, '').slice(0, 6) } : prev))}
              placeholder="예: 80"
              placeholderTextColor={colors.textDim}
              keyboardType="number-pad"
              style={styles.input}
              accessibilityLabel="포스트시즌 팀 B 점수"
            />

            <Text style={styles.fieldLabel}>지각 판정</Text>
            <View style={styles.autoLateBox}>
              <Text style={styles.autoLateTitle}>
                ⏱ 자동 지각 미리보기: {setTarget.autoLate.label}
                {setTarget.autoLate.lateTeamName ? ` · ${setTarget.autoLate.lateTeamName}` : ''}
              </Text>
              <Text style={styles.finePrint}>
                {setTarget.teamAName}: {setTarget.autoLate.teamA.label} · {setTarget.teamBName}: {setTarget.autoLate.teamB.label}
                {setTarget.autoLate.provisional ? ' (예정 시각 경과 — 잠정)' : ''}
              </Text>
            </View>
            <View style={styles.chipRow}>
              {(
                [
                  ['auto', '자동 계산 (체크인 기준)'],
                  ['none', '지각 없음'],
                  ['5', '5분 지각 -100점'],
                  ['15', '15분 지각 탈주패'],
                ] as const
              ).map(([value, label]) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: setTarget.late === value }}
                  onPress={() => setSetTarget((prev) => (prev ? { ...prev, late: value } : prev))}
                  style={[styles.chip, setTarget.late === value && styles.chipActive]}
                >
                  <Text style={[styles.chipText, setTarget.late === value && styles.chipTextActive]}>{label}</Text>
                </Pressable>
              ))}
            </View>
            {setTarget.late === '5' || setTarget.late === '15' ? (
              <>
                <Text style={styles.fieldLabel}>지각한 조</Text>
                <View style={styles.chipRow}>
                  {[
                    { id: setTarget.teamAId, name: setTarget.teamAName },
                    { id: setTarget.teamBId, name: setTarget.teamBName },
                  ].map((team) => (
                    <Pressable
                      key={team.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: setTarget.lateTeamId === team.id }}
                      onPress={() => setSetTarget((prev) => (prev ? { ...prev, lateTeamId: team.id } : prev))}
                      style={[styles.chip, setTarget.lateTeamId === team.id && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, setTarget.lateTeamId === team.id && styles.chipTextActive]}>{team.name}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
            {setTarget.late === 'auto' ? (
              <Text style={styles.finePrint}>
                예정 시각과 체크인/실제 시작 시각을 기준으로 자동 계산합니다. 체크인 기록이 없으면 지각 없음으로 기록됩니다.
                수동 지정 시 관리자 입력값이 우선합니다.
              </Text>
            ) : null}

            <Text style={styles.fieldLabel}>베네핏/패널티 보정 (±100점)</Text>
            {[
              { key: 'A' as const, name: setTarget.teamAName, value: setTarget.adjustmentA },
              { key: 'B' as const, name: setTarget.teamBName, value: setTarget.adjustmentB },
            ].map((team) => (
              <View key={team.key} style={styles.modRow}>
                <Text style={styles.updateTeamLabel} numberOfLines={1}>
                  {team.name}
                </Text>
                <View style={styles.chipRow}>
                  {[-100, 0, 100].map((value) => (
                    <Pressable
                      key={value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: team.value === value }}
                      onPress={() =>
                        setSetTarget((prev) =>
                          prev
                            ? team.key === 'A'
                              ? { ...prev, adjustmentA: value }
                              : { ...prev, adjustmentB: value }
                            : prev,
                        )
                      }
                      style={[styles.chip, team.value === value && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, team.value === value && styles.chipTextActive]}>
                        {value > 0 ? `+${value}` : value}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
            <Text style={styles.finePrint}>
              {postseason.modifiers?.applied
                ? '적용된 순위별 베네핏/패널티는 자동으로 추가 반영됩니다. 위 보정은 관리자가 직접 추가하는 수동 보정입니다.'
                : '점수 + 보정 합산으로 세트 승자를 정합니다. 지각 5분 이상은 -100점, 15분 이상은 탈주패 처리됩니다.'}
            </Text>
          </>
        ) : null}
      </ModalSheet>

      <ModalSheet
        visible={modOpen}
        title="순위별 베네핏/패널티 확인·적용"
        subtitle="1등조: 2개 조합 금지 + 랜덤 2게임 +100 · 3등조: 랜덤 3게임 -100 · 4개 조 이상 꼴등조: 전 경기 -100"
        dismissable
        onClose={() => setModOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setModOpen(false)} />
            <Button
              label={busy === 'postseason:modifiers' ? '적용 중…' : '적용'}
              variant="gold"
              small
              loading={busy === 'postseason:modifiers'}
              onPress={() => void submitModifiers()}
            />
          </>
        }
      >
        {(postseason.modifiers?.teams ?? [])
          .slice()
          .sort((a, b) => a.rank - b.rank)
          .map((team) => {
            const draft = modDrafts[team.teamId];
            if (!draft) return null;
            return (
              <View key={team.teamId} style={styles.lineupBox}>
                <Text style={styles.lineupTitle}>
                  {rankEmoji(team.rank)} {team.rank}등조 · {team.teamName}
                </Text>
                <Text style={styles.fieldLabel}>베네핏 세트 번호 (+100점) — 쉼표로 구분 (예: 2, 5)</Text>
                <TextInput
                  value={draft.benefitSetNumbers}
                  onChangeText={(text) => setModDrafts((prev) => ({ ...prev, [team.teamId]: { ...draft, benefitSetNumbers: text } }))}
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 베네핏 세트`}
                />
                <Text style={styles.fieldLabel}>베네핏 점수</Text>
                <TextInput
                  value={draft.benefitPoints}
                  onChangeText={(text) =>
                    setModDrafts((prev) => ({
                      ...prev,
                      [team.teamId]: { ...draft, benefitPoints: text.replace(/[^0-9-]/g, '').slice(0, 6) },
                    }))
                  }
                  keyboardType="numbers-and-punctuation"
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 베네핏 점수`}
                />
                <Text style={styles.fieldLabel}>패널티 세트 번호 (-100점)</Text>
                <TextInput
                  value={draft.penaltySetNumbers}
                  onChangeText={(text) => setModDrafts((prev) => ({ ...prev, [team.teamId]: { ...draft, penaltySetNumbers: text } }))}
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 패널티 세트`}
                />
                <Text style={styles.fieldLabel}>패널티 점수</Text>
                <TextInput
                  value={draft.penaltyPoints}
                  onChangeText={(text) =>
                    setModDrafts((prev) => ({
                      ...prev,
                      [team.teamId]: { ...draft, penaltyPoints: text.replace(/[^0-9-]/g, '').slice(0, 6) },
                    }))
                  }
                  keyboardType="numbers-and-punctuation"
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 패널티 점수`}
                />
                <Text style={styles.fieldLabel}>모든 경기 패널티 (꼴등조 -100)</Text>
                <TextInput
                  value={draft.allGamesPenalty}
                  onChangeText={(text) =>
                    setModDrafts((prev) => ({
                      ...prev,
                      [team.teamId]: { ...draft, allGamesPenalty: text.replace(/[^0-9-]/g, '').slice(0, 6) },
                    }))
                  }
                  keyboardType="numbers-and-punctuation"
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 전 경기 패널티`}
                />
                <Text style={styles.fieldLabel}>조합 금지 메모 (1등조)</Text>
                <TextInput
                  value={draft.bannedCombosMemo}
                  onChangeText={(text) =>
                    setModDrafts((prev) => ({ ...prev, [team.teamId]: { ...draft, bannedCombosMemo: text } }))
                  }
                  style={styles.input}
                  accessibilityLabel={`${team.teamName} 조합 금지 메모`}
                />
              </View>
            );
          })}
        <Text style={styles.fieldLabel}>공지 메모 (줄바꿈으로 구분)</Text>
        <TextInput
          value={modNotes}
          onChangeText={setModNotes}
          multiline
          style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
          accessibilityLabel="베네핏 패널티 공지 메모"
        />
      </ModalSheet>

      <ModalSheet
        visible={scheduleTarget !== null}
        title="포스트시즌 일정 설정"
        subtitle={scheduleTarget?.seriesLabel}
        dismissable
        onClose={() => setScheduleTarget(null)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setScheduleTarget(null)} />
            <Button
              label={busy?.startsWith('postseason:schedule:') ? '저장 중…' : '일정 저장'}
              variant="gold"
              small
              loading={busy?.startsWith('postseason:schedule:') ?? false}
              onPress={() => void submitSchedule()}
            />
          </>
        }
      >
        {scheduleTarget ? (
          <>
            <Text style={styles.fieldLabel}>적용 대상</Text>
            <View style={styles.chipRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: scheduleTarget.target === 'series' }}
                onPress={() => {
                  const series = postseason.series.find((entry) => entry.id === scheduleTarget.seriesId);
                  setScheduleDate(kstDatePart(series?.scheduledAt ?? null));
                  setScheduleTime(kstTimePart(series?.scheduledAt ?? null));
                  setScheduleTarget((prev) => (prev ? { ...prev, target: 'series' } : prev));
                }}
                style={[styles.chip, scheduleTarget.target === 'series' && styles.chipActive]}
              >
                <Text style={[styles.chipText, scheduleTarget.target === 'series' && styles.chipTextActive]}>
                  시리즈 전체 (기본)
                </Text>
              </Pressable>
              {Array.from({ length: scheduleTarget.maxSets }, (_, index) => index + 1).map((setNumber) => {
                const active = scheduleTarget.target === setNumber;
                const isAce = scheduleTarget.hasAceMatch && setNumber === scheduleTarget.maxSets;
                return (
                  <Pressable
                    key={setNumber}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      const series = postseason.series.find((entry) => entry.id === scheduleTarget.seriesId);
                      const set = series?.sets.find((entry) => entry.setNumber === setNumber);
                      setScheduleDate(kstDatePart(set?.ownScheduledAt ?? null));
                      setScheduleTime(kstTimePart(set?.ownScheduledAt ?? null));
                      setScheduleTarget((prev) => (prev ? { ...prev, target: setNumber } : prev));
                    }}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {isAce ? `에결 (${setNumber}세트)` : `${setNumber}세트`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.fieldLabel}>날짜 (KST)</Text>
            <TextInput
              value={scheduleDate}
              onChangeText={(text) => setScheduleDate(text.replace(/[^0-9-]/g, '').slice(0, 10))}
              placeholder="예: 2026-12-28"
              placeholderTextColor={colors.textDim}
              style={styles.input}
              accessibilityLabel="포스트시즌 예정 날짜"
            />
            <Text style={styles.fieldLabel}>시각 (KST, 24시간제)</Text>
            <TextInput
              value={scheduleTime}
              onChangeText={(text) => setScheduleTime(text.replace(/[^0-9:]/g, '').slice(0, 5))}
              placeholder="예: 20:00"
              placeholderTextColor={colors.textDim}
              style={styles.input}
              accessibilityLabel="포스트시즌 예정 시각"
            />
            <Text style={styles.finePrint}>
              기준 시간대는 KST(한국 표준시)입니다. 시리즈 전체로 저장하면 개별 세트 일정이 없는 세트에 적용됩니다.
              날짜와 시각을 모두 비우고 저장하면 일정이 해제됩니다.
            </Text>
          </>
        ) : null}
      </ModalSheet>

      {postseason.modifiers ? (
        <BenefitDrawModal
          visible={drawOpen}
          onClose={() => setDrawOpen(false)}
          series={postseason.series[0] ?? null}
          modifiers={postseason.modifiers}
          busy={busy === 'postseason:draw' || busy === 'postseason:modifiers'}
          onDraw={async (method, seed) => {
            const series = postseason.series[0];
            if (!series) return false;
            const ok = await run('postseason:draw', () =>
              appController.drawPostseasonBenefit(series.id, { method, ...(seed ? { seed } : {}) }),
            );
            return ok === true;
          }}
          onApply={async () => {
            const series = postseason.series[0];
            if (!series) return false;
            const ok = await run('postseason:modifiers', () =>
              appController.applyPostseasonModifiers(series.id, { applied: true }),
            );
            return ok === true;
          }}
        />
      ) : null}
    </>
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
  flex: { flex: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: font.lg,
    fontWeight: '900',
    flex: 1,
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  statusText: {
    fontSize: font.xs,
    fontWeight: '900',
  },
  queueBase: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  statGrid: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  statBox: {
    flex: 1,
    backgroundColor: colors.bgDeep,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    gap: 2,
  },
  statLabel: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  statValue: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  partnerBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
  warningText: {
    color: colors.warning,
    fontSize: font.xxs,
    lineHeight: 15,
    fontWeight: '700',
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
  },
  pointsRank: {
    width: 22,
    textAlign: 'center',
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  pointsTotal: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  postseasonBox: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.sm,
    gap: 2,
  },
  postseasonLabel: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
  },
  ruleLine: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  operatingBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 2,
  },
  metaText: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  championBanner: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    padding: spacing.sm,
    alignItems: 'center',
  },
  championText: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  sectionHeadInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  captainHint: {
    color: colors.warning,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  finePrint: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
    gap: spacing.sm,
  },
  centerText: {
    color: colors.textMuted,
    fontSize: font.sm,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
  },
  listName: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
  },
  listMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 1,
  },
  captainBadge: {
    borderWidth: 1,
    borderColor: colors.goldDeep,
    backgroundColor: colors.selfSurface,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  captainBadgeText: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  turnBanner: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: 2,
  },
  turnLabel: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
  },
  turnCaptain: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '700',
  },
  turnHint: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 2,
  },
  orderRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  orderChip: {
    minWidth: 96,
    maxWidth: 140,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    backgroundColor: colors.bgDeep,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    gap: 1,
  },
  orderChipCurrent: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  orderChipPicked: {
    opacity: 0.72,
  },
  orderNum: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  orderTeam: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  orderPick: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  poolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  poolDisabled: {
    opacity: 0.5,
  },
  pickButton: {
    backgroundColor: colors.accent,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  pickButtonText: {
    color: '#06231A',
    fontSize: font.xs,
    fontWeight: '900',
  },
  tableHead: {
    flexDirection: 'row',
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  th: {
    color: colors.textDim,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
  },
  colRank: {
    width: 22,
    textAlign: 'center',
  },
  colTeam: {
    flex: 1,
    paddingHorizontal: 4,
  },
  colSmall: {
    width: 38,
    textAlign: 'right',
  },
  colMid: {
    width: 58,
    textAlign: 'right',
  },
  td: {
    color: colors.text,
    fontSize: font.xxs,
    fontVariant: ['tabular-nums'],
  },
  tdName: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  roundBlock: {
    gap: spacing.xs,
  },
  roundLabel: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '800',
    marginTop: spacing.xs,
  },
  matchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  matchTeams: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
  },
  matchScore: {
    color: colors.goldSoft,
    fontSize: font.md,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  matchWinner: {
    color: colors.accent,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  settingLabel: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '800',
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
  teamCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  teamHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  teamName: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
    flex: 1,
  },
  teamCount: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  teamMembers: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  disabledHint: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  postSeasonBadge: {
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  postSeasonBadgeText: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  voiceNotice: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.warning,
    padding: spacing.sm,
  },
  voiceNoticeText: {
    color: colors.warning,
    fontSize: font.xxs,
    lineHeight: 16,
    fontWeight: '800',
  },
  seriesBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  seriesTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    flex: 1,
  },
  seriesScore: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  seriesMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  scheduleText: {
    flex: 1,
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '800',
  },
  revealedBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.feltLight,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  revealedBadgeText: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  setScheduleLine: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  lateBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  lateBadge: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  lateBadgeNormal: {
    borderColor: colors.accent,
  },
  lateBadgePenalty: {
    borderColor: colors.warning,
  },
  lateBadgeForfeit: {
    borderColor: colors.danger,
  },
  lateBadgeText: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  checkedInText: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  inlineButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    justifyContent: 'flex-end',
  },
  drawSummary: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  autoLateBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    marginBottom: spacing.xs,
  },
  autoLateTitle: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
  },
  setRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.bgDeep,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
  },
  setTitle: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '900',
  },
  setScore: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  setBreakdown: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 15,
  },
  lineupBox: {
    backgroundColor: colors.bgDeep,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.sm,
    gap: 2,
  },
  lineupTitle: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '900',
    flex: 1,
  },
  lineupSetBlock: {
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  modRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
  },
  modRank: {
    width: 62,
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
  },
  updateTeamLabel: {
    width: 84,
    color: colors.text,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  slotBox: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  slotText: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  fieldLabel: {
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
    fontSize: font.md,
  },
});
