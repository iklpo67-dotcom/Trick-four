import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { Button } from '../components/Button';
import { ModalSheet } from '../components/ModalSheet';
import type { LeagueMatchInfo, LeagueTeamInfo } from '@trickfour/game-engine';
import { appController } from '../state/appController';
import { DEMO_ME_ID } from '../state/localClanDemo';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';
import { statusColor, statusLabel } from './ClanScreen';

interface ResultTarget {
  match: LeagueMatchInfo;
  scoreA: string;
  scoreB: string;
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

  useEffect(() => {
    if (!league) void appController.refreshLeague();
  }, [league]);

  const myId = clanState.mode === 'demo' ? DEMO_ME_ID : (state.user?.userId ?? null);
  const demo = clanState.mode === 'demo';
  const canManage = league?.canManage ?? false;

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

  const submitResult = async () => {
    if (!resultTarget) return;
    const a = Number(resultTarget.scoreA);
    const b = Number(resultTarget.scoreB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
      appController.showNotice('점수는 0 이상의 정수로 입력하세요.', 'error');
      return;
    }
    const ok = await run(`result:${resultTarget.match.id}`, () =>
      appController.recordLeagueMatchResult(resultTarget.match.id, a, b),
    );
    if (ok) setResultTarget(null);
  };

  const rounds = Array.from(new Set(league.matches.map((m) => m.round))).sort((a, b) => a - b);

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
              {rounds.map((round) => (
                <View key={round} style={styles.roundBlock}>
                  <Text style={styles.roundLabel}>라운드 {round}</Text>
                  {league.matches
                    .filter((match) => match.round === round)
                    .map((match) => (
                      <View key={match.id} style={styles.matchCard}>
                        <View style={styles.flex}>
                          <Text style={styles.matchTeams} numberOfLines={2}>
                            {match.teamAName} vs {match.teamBName}
                          </Text>
                          {match.status === 'completed' ? (
                            <>
                              <Text style={styles.matchScore}>
                                {match.scoreA} : {match.scoreB}
                              </Text>
                              <Text style={styles.matchWinner}>
                                {match.winnerTeamId === null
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
                            onPress={() =>
                              setResultTarget({
                                match,
                                scoreA: match.scoreA !== null ? String(match.scoreA) : '',
                                scoreB: match.scoreB !== null ? String(match.scoreB) : '',
                              })
                            }
                          />
                        ) : null}
                      </View>
                    ))}
                </View>
              ))}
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
            ? `${resultTarget.match.teamAName} vs ${resultTarget.match.teamBName} · 라운드 ${resultTarget.match.round}`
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
            <Text style={styles.fieldLabel}>{resultTarget.match.teamAName} 점수</Text>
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
            <Text style={styles.fieldLabel}>{resultTarget.match.teamBName} 점수</Text>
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
              점수가 높은 팀이 승리, 같으면 무승부입니다. 결과를 다시 입력하면 순위표가 자동으로 다시 계산됩니다.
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
