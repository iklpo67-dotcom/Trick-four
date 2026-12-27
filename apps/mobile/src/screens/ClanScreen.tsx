import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomNav } from '../components/BottomNav';
import { Button } from '../components/Button';
import { LeagueRuleEditor } from '../components/LeagueRuleEditor';
import { ModalSheet } from '../components/ModalSheet';
import { hasServerUrl } from '../net/config';
import type { ClanJoinPolicy, ClanRole, DraftMode, LeagueSummary } from '../net/clanProtocol';
import { DEFAULT_LEAGUE_RULES, type LeagueRules } from '@trickfour/game-engine';
import { appController } from '../state/appController';
import { useAppState } from '../state/useAppStore';
import { colors, font, radius, spacing } from '../theme';

const ROLE_LABEL: Record<ClanRole, string> = { leader: '클랜장', officer: '부클랜장', member: '멤버' };

const STATUS_LABEL: Record<LeagueSummary['status'], string> = {
  RECRUITING: '모집 중',
  DRAFTING: '드래프트',
  ACTIVE: '진행 중',
  COMPLETED: '종료',
};

const STATUS_COLOR: Record<LeagueSummary['status'], string> = {
  RECRUITING: colors.info,
  DRAFTING: colors.gold,
  ACTIVE: colors.accent,
  COMPLETED: colors.textMuted,
};

export function statusLabel(status: LeagueSummary['status']): string {
  return STATUS_LABEL[status];
}

export function statusColor(status: LeagueSummary['status']): string {
  return STATUS_COLOR[status];
}

export function roleLabel(role: ClanRole): string {
  return ROLE_LABEL[role];
}

function roleColor(role: ClanRole): string {
  if (role === 'leader') return colors.gold;
  if (role === 'officer') return colors.info;
  return colors.textMuted;
}

function isoDay(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 5단계: 클랜 — 생성/초대 코드/공개 목록/가입 승인/멤버/공지/내전 리그 목록 · 오프라인 체험 모드 */
export function ClanScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const clan = state.clan;
  const [busy, setBusy] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [clanName, setClanName] = useState('');
  const [clanTag, setClanTag] = useState('');
  const [clanDesc, setClanDesc] = useState('');
  const [joinPolicy, setJoinPolicy] = useState<ClanJoinPolicy>('open');

  const [code, setCode] = useState('');
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeInput, setNoticeInput] = useState('');

  const [leagueOpen, setLeagueOpen] = useState(false);
  const [leagueTitle, setLeagueTitle] = useState('수요일 내전 리그');
  const [leagueStart, setLeagueStart] = useState(isoDay(0));
  const [leagueEnd, setLeagueEnd] = useState(isoDay(14));
  const [leagueTeams, setLeagueTeams] = useState('3');
  const [leagueMode, setLeagueMode] = useState<DraftMode>('snake');
  const [allowMid, setAllowMid] = useState(false);
  const [leagueRules, setLeagueRules] = useState<LeagueRules>({ ...DEFAULT_LEAGUE_RULES });
  const [lastRoundStart, setLastRoundStart] = useState<number | null>(null);
  const [leagueEndsAt, setLeagueEndsAt] = useState('');

  const [hofOpen, setHofOpen] = useState(false);
  const [hofSeason, setHofSeason] = useState('');
  const [hofChampionTeam, setHofChampionTeam] = useState('');
  const [hofCaptain, setHofCaptain] = useState('');
  const [hofMvp, setHofMvp] = useState('');
  const [hofPointsKing, setHofPointsKing] = useState('');
  const [hofPointsKingPoints, setHofPointsKingPoints] = useState('');
  const [hofMembers, setHofMembers] = useState('');

  useEffect(() => {
    void appController.loadClanHub();
  }, []);

  const serverConfigured = hasServerUrl(state.settings.serverUrl);
  const demo = clan.mode === 'demo';
  const detail = clan.detail;
  const isMember = Boolean(detail && detail.isMember);
  const canManage = detail?.myRole === 'leader' || detail?.myRole === 'officer';
  const isLeader = detail?.myRole === 'leader';
  const hallOfFame = clan.hallOfFame.length > 0 ? clan.hallOfFame : (detail?.hallOfFame ?? []);

  const run = async <T,>(key: string, action: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(key);
    try {
      return await action();
    } finally {
      setBusy(null);
    }
  };

  const copyInvite = async (inviteCode: string) => {
    try {
      await Clipboard.setStringAsync(inviteCode);
      appController.showNotice('초대 코드를 복사했습니다.', 'success');
    } catch {
      appController.showNotice('초대 코드를 복사하지 못했습니다.', 'error');
    }
  };

  const submitCreateClan = async () => {
    const ok = await run('createClan', () =>
      appController.createClan({ name: clanName, tag: clanTag, description: clanDesc, joinPolicy }),
    );
    if (ok) {
      setCreateOpen(false);
      setClanName('');
      setClanTag('');
      setClanDesc('');
      setJoinPolicy('open');
    }
  };

  const submitNotice = async () => {
    await run('notice', async () => {
      await appController.updateClanNotice(noticeInput);
    });
    setNoticeOpen(false);
  };

  const submitLeague = async () => {
    const teamCount = Number(leagueTeams);
    if (!Number.isInteger(teamCount) || teamCount < 2) {
      appController.showNotice('팀 수는 2 이상의 정수로 입력하세요. (상한 없음)', 'error');
      return;
    }
    if (leagueTitle.trim().length < 2) {
      appController.showNotice('리그 제목은 2자 이상 입력하세요.', 'error');
      return;
    }
    const ok = await run('createLeague', () =>
      appController.createLeague({
        title: leagueTitle.trim(),
        startDate: leagueStart.trim(),
        endDate: leagueEnd.trim(),
        teamCount,
        draftMode: leagueMode,
        allowMidLeagueJoin: allowMid,
        rules: leagueRules,
        draftLastRoundStartTeamIndex: lastRoundStart,
        endsAt: leagueEndsAt.trim().length > 0 ? leagueEndsAt.trim() : null,
      }),
    );
    if (ok) setLeagueOpen(false);
  };

  const submitHallOfFame = async () => {
    if (hofSeason.trim().length === 0 || hofChampionTeam.trim().length === 0) {
      appController.showNotice('회차와 우승 조를 입력하세요.', 'error');
      return;
    }
    const pointsRaw = hofPointsKingPoints.replace(/[^0-9-]/g, '');
    const pointsValue = pointsRaw === '' || pointsRaw === '-' ? null : Number(pointsRaw);
    const members = hofMembers
      .split(/[,\n]/)
      .map((name) => name.trim())
      .filter((name) => name.length > 0)
      .map((nickname) => ({ nickname }));
    const ok = await run('hallOfFame:add', () =>
      appController.addHallOfFame({
        season: hofSeason.trim(),
        championTeamName: hofChampionTeam.trim(),
        championCaptainNickname: hofCaptain.trim(),
        mvpNickname: hofMvp.trim(),
        pointsKingNickname: hofPointsKing.trim(),
        pointsKingPoints: pointsValue,
        members,
      }),
    );
    if (ok) {
      setHofOpen(false);
      setHofSeason('');
      setHofChampionTeam('');
      setHofCaptain('');
      setHofMvp('');
      setHofPointsKing('');
      setHofPointsKingPoints('');
      setHofMembers('');
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.titleRow}>
          <View style={styles.flex}>
            <Text style={styles.title}>클랜</Text>
            <Text style={styles.subtitle}>
              클랜을 만들고 초대 코드로 모인 뒤, 조장 선정 · 스네이크 드래프트로 기간제 내전 리그를 진행합니다.
            </Text>
          </View>
          {!demo && serverConfigured ? (
            <Button label="새로고침" variant="ghost" small onPress={() => void appController.loadClanHub()} />
          ) : null}
        </View>

        {demo ? (
          <View style={styles.demoBanner}>
            <Text style={styles.demoTitle}>🧪 클랜·드래프트 체험 모드</Text>
            <Text style={styles.demoText}>
              서버 없이 샘플 멤버 8명으로 진행합니다. 조장 3명을 지정하고 드래프트를 시작해 보세요. (팀당 인원 제한 없음 ·
              팀 수 자유)
            </Text>
            <View style={styles.rowGap}>
              <Button
                label="체험 다시 시작"
                variant="secondary"
                small
                onPress={() => appController.resetClanDemo()}
              />
              <Button label="체험 종료" variant="ghost" small onPress={() => appController.exitClanDemo()} />
            </View>
          </View>
        ) : null}

        {!demo && !serverConfigured ? (
          <View style={styles.heroCard}>
            <Text style={styles.heroTitle}>🛡️ 클랜 · 드래프트 내전 리그 체험</Text>
            <Text style={styles.heroText}>
              서버가 아직 연결되지 않았어요. 아래 체험 모드로 샘플 멤버 8명과 함께 클랜 생성 → 조장 선정 → 스네이크 드래프트 →
              대진표 · 결과 입력 → 순위표까지 바로 100% 체험할 수 있습니다.
            </Text>
            <View style={styles.bulletList}>
              <Text style={styles.bullet}>• 샘플 멤버 8명 (클랜장 = 나) · 대기 중 가입 신청 1명</Text>
              <Text style={styles.bullet}>• 조장 3명 지정 → 스네이크 드래프트 1-2-3 → 3-2-1</Text>
              <Text style={styles.bullet}>• 팀당 인원 상한 없음 · 팀 수는 2 이상 자유 (직접 입력)</Text>
              <Text style={styles.bullet}>• 진행 중 새 클랜원 추가는 리그 설정에서 허용/비허용 선택</Text>
            </View>
            <Button
              label="클랜·드래프트 체험 모드 시작"
              icon="🧪"
              variant="gold"
              onPress={() => appController.startClanDemo()}
              accessibilityHint="서버 없이 샘플 멤버 8명으로 클랜과 드래프트 내전 리그를 체험합니다"
            />
            <Text style={styles.heroFine}>온라인 클랜은 설정 → 서버 주소를 연결하면 자동으로 켜집니다.</Text>
          </View>
        ) : null}

        {!demo && serverConfigured && clan.status === 'loading' ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.gold} />
            <Text style={styles.centerText}>클랜 정보를 불러오는 중…</Text>
          </View>
        ) : null}

        {!demo && serverConfigured && clan.status === 'error' ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorTitle}>📡 클랜 정보를 불러올 수 없습니다</Text>
            <Text style={styles.errorText}>{clan.error}</Text>
            <View style={styles.rowGap}>
              <Button label="다시 시도" variant="secondary" small onPress={() => void appController.loadClanHub()} />
              <Button
                label="클랜·드래프트 체험 모드 시작"
                variant="gold"
                small
                onPress={() => appController.startClanDemo()}
              />
            </View>
          </View>
        ) : null}

        {/* 내 클랜 */}
        {detail && isMember ? (
          <>
            <View style={styles.card}>
              <View style={styles.clanHeadRow}>
                <View style={styles.flex}>
                  <Text style={styles.clanName} numberOfLines={2}>
                    {detail.name}
                  </Text>
                  <Text style={styles.clanMeta}>
                    {detail.leaderNickname} 클랜장 · {detail.memberCount}명 ·{' '}
                    {detail.joinPolicy === 'open' ? '공개 가입' : '승인제 가입'}
                  </Text>
                </View>
                <View style={styles.tagBadge}>
                  <Text style={styles.tagText}>{detail.tag}</Text>
                </View>
              </View>
              {detail.description ? <Text style={styles.clanDesc}>{detail.description}</Text> : null}

              {detail.inviteCode ? (
                <View style={styles.inviteRow}>
                  <View style={styles.flex}>
                    <Text style={styles.inviteLabel}>초대 코드</Text>
                    <Text style={styles.inviteCode}>{detail.inviteCode}</Text>
                  </View>
                  <Button
                    label="복사"
                    variant="secondary"
                    small
                    onPress={() => void copyInvite(detail.inviteCode!)}
                    testID="clan-copy-invite"
                  />
                </View>
              ) : null}

              <View style={styles.noticeBox}>
                <Text style={styles.noticeLabel}>📢 클랜 공지</Text>
                <Text style={styles.noticeText}>{detail.notice.length > 0 ? detail.notice : '등록된 공지가 없습니다.'}</Text>
                {canManage ? (
                  <Button
                    label="공지 수정"
                    variant="ghost"
                    small
                    onPress={() => {
                      setNoticeInput(detail.notice);
                      setNoticeOpen(true);
                    }}
                  />
                ) : null}
              </View>

              {!demo ? (
                <Button
                  label={isLeader ? '클랜 탈퇴 (클랜장은 위임 후)' : '클랜 탈퇴'}
                  variant="ghost"
                  small
                  onPress={() => void run('leaveClan', () => appController.leaveClan())}
                />
              ) : null}
            </View>

            {/* 가입 신청 (관리자) */}
            {canManage ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>가입 신청 ({detail.requests.length})</Text>
                {detail.requests.length === 0 ? (
                  <Text style={styles.emptyText}>대기 중인 가입 신청이 없습니다.</Text>
                ) : (
                  detail.requests.map((request) => (
                    <View key={request.id} style={styles.requestRow}>
                      <View style={styles.flex}>
                        <Text style={styles.memberName}>{request.nickname}</Text>
                        <Text style={styles.memberMeta}>
                          MMR {request.mmr}
                          {request.message ? ` · ${request.message}` : ''}
                        </Text>
                      </View>
                      <View style={styles.rowGap}>
                        <Button
                          label="승인"
                          variant="primary"
                          small
                          disabled={busy !== null}
                          onPress={() => void run(`req:${request.id}`, () => appController.decideJoinRequest(request.id, 'approve'))}
                        />
                        <Button
                          label="거절"
                          variant="ghost"
                          small
                          disabled={busy !== null}
                          onPress={() => void run(`req:${request.id}`, () => appController.decideJoinRequest(request.id, 'reject'))}
                        />
                      </View>
                    </View>
                  ))
                )}
              </View>
            ) : null}

            {/* 멤버 목록 */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>클랜원 ({detail.memberCount})</Text>
              {detail.members.map((member) => (
                <View key={member.userId} style={styles.memberRow}>
                  <View style={styles.memberHead}>
                    <View style={[styles.roleBadge, { borderColor: roleColor(member.role) }]}>
                      <Text style={[styles.roleText, { color: roleColor(member.role) }]}>{member.roleLabel}</Text>
                    </View>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {member.nickname}
                    </Text>
                    <Text style={styles.memberMmr}>{member.mmr} MMR</Text>
                  </View>
                  {canManage && !demo && member.role !== 'leader' ? (
                    <View style={styles.memberActions}>
                      {isLeader && member.role === 'member' ? (
                        <Button
                          label="부클랜장 지정"
                          variant="ghost"
                          small
                          onPress={() => void run(`m:${member.userId}`, () => appController.updateClanMember(member.userId, { role: 'officer' }))}
                        />
                      ) : null}
                      {isLeader && member.role === 'officer' ? (
                        <Button
                          label="멤버로"
                          variant="ghost"
                          small
                          onPress={() => void run(`m:${member.userId}`, () => appController.updateClanMember(member.userId, { role: 'member' }))}
                        />
                      ) : null}
                      {isLeader ? (
                        <Button
                          label="클랜장 위임"
                          variant="ghost"
                          small
                          onPress={() => void run(`m:${member.userId}`, () => appController.updateClanMember(member.userId, { role: 'leader' }))}
                        />
                      ) : null}
                      {isLeader || member.role === 'member' ? (
                        <Button
                          label="추방"
                          variant="ghost"
                          small
                          onPress={() => void run(`m:${member.userId}`, () => appController.updateClanMember(member.userId, { kick: true }))}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ))}
              {demo ? (
                <Text style={styles.finePrint}>
                  체험 모드에서는 역할 변경·추방 버튼을 숨겼습니다. 가입 승인 버튼은 그대로 동작합니다.
                </Text>
              ) : null}
            </View>

            {/* 내전 리그 */}
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>내전 리그 ({detail.leagues.length})</Text>
              {canManage ? (
                <Button label="새 리그 만들기" variant="gold" small onPress={() => setLeagueOpen(true)} />
              ) : null}
            </View>
            {detail.leagues.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>아직 내전 리그가 없습니다</Text>
                <Text style={styles.emptyText}>
                  {canManage
                    ? '“새 리그 만들기”로 기간과 팀 수(2 이상 자유)를 정해 리그를 열어 보세요.'
                    : '클랜장/부클랜장이 리그를 만들면 여기에 나타납니다.'}
                </Text>
              </View>
            ) : (
              detail.leagues.map((league) => (
                <Pressable
                  key={league.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${league.title} 리그 열기`}
                  onPress={() => void run('openLeague', () => appController.openLeague(league.id))}
                  style={({ pressed }) => [styles.leagueCard, pressed && { opacity: 0.8 }]}
                >
                  <View style={styles.leagueHead}>
                    <Text style={styles.leagueTitle} numberOfLines={2}>
                      {league.title}
                    </Text>
                    <View style={[styles.statusBadge, { borderColor: STATUS_COLOR[league.status] }]}>
                      <Text style={[styles.statusText, { color: STATUS_COLOR[league.status] }]}>
                        {STATUS_LABEL[league.status]}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.leagueMeta}>
                    {league.startDate} ~ {league.endDate} · {league.teamCount}팀 · 참가 {league.participantCount}명 ·{' '}
                    {league.draftMode === 'snake' ? '스네이크' : '순차'} 드래프트
                  </Text>
                  <Text style={styles.leagueMeta}>
                    경기 {league.completedMatches}/{league.totalMatches}
                    {league.championTeamName ? ` · 🏆 우승 ${league.championTeamName}` : ''}
                    {league.allowMidLeagueJoin ? ' · 새 클랜원 추가 허용' : ' · 새 클랜원 추가 비허용'}
                  </Text>
                </Pressable>
              ))
            )}

            {/* 6단계: 명예의 전당 */}
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>🏆 명예의 전당 ({hallOfFame.length})</Text>
              {canManage ? (
                <Button label="명예의 전당 등록" variant="gold" small onPress={() => setHofOpen(true)} />
              ) : null}
            </View>
            {hallOfFame.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>아직 명예의 전당 기록이 없습니다</Text>
                <Text style={styles.emptyText}>회차별 우승 조·조장·MVP·승점왕·조원 명단을 등록하면 여기에 보관됩니다.</Text>
              </View>
            ) : (
              hallOfFame.map((entry) => (
                <View key={entry.id} style={styles.hofCard}>
                  <View style={styles.leagueHead}>
                    <Text style={styles.leagueTitle} numberOfLines={1}>
                      {entry.season} · {entry.championTeamName}
                    </Text>
                    <View style={styles.tagBadge}>
                      <Text style={styles.tagText}>우승</Text>
                    </View>
                  </View>
                  {entry.championCaptainNickname ? (
                    <Text style={styles.leagueMeta}>우승 조장 · {entry.championCaptainNickname}</Text>
                  ) : null}
                  <Text style={styles.leagueMeta}>
                    MVP · {entry.mvpNickname || '—'} · 승점왕 · {entry.pointsKingNickname || '—'}
                    {entry.pointsKingPoints !== null ? ` (${entry.pointsKingPoints}점)` : ''}
                  </Text>
                  {entry.members.length > 0 ? (
                    <Text style={styles.leagueMeta} numberOfLines={3}>
                      조원 · {entry.members.map((m) => m.nickname).join(' · ')}
                    </Text>
                  ) : null}
                  <Text style={styles.finePrint}>기록일 {entry.recordedAt.slice(0, 10)}</Text>
                </View>
              ))
            )}
          </>
        ) : null}

        {/* 미가입: 클랜 만들기 + 초대 코드 + 공개 클랜 목록 */}
        {!isMember && (!serverConfigured || clan.status === 'ready') && !demo ? (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>클랜 만들기</Text>
              <Text style={styles.emptyText}>
                이름(2~24자)과 태그(2~5자)를 정해 클랜을 만들면 내가 클랜장이 됩니다. 초대 코드(6자리)로 클랜원을 모으세요.
              </Text>
              <Button
                label="클랜 만들기"
                icon="🛡️"
                variant="gold"
                onPress={() => setCreateOpen(true)}
                accessibilityHint="클랜 이름과 태그, 가입 방식을 정해 새 클랜을 만듭니다"
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>초대 코드로 참가</Text>
              <View style={styles.joinRow}>
                <TextInput
                  value={code}
                  onChangeText={(text) => setCode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                  placeholder="초대 코드 6자리"
                  placeholderTextColor={colors.textDim}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  maxLength={6}
                  accessibilityLabel="클랜 초대 코드 입력"
                  style={styles.codeInput}
                />
                <Button
                  label={busy === 'joinClan' ? '참가 중…' : '참가'}
                  variant="primary"
                  loading={busy === 'joinClan'}
                  disabled={(busy !== null && busy !== 'joinClan') || code.length !== 6}
                  onPress={() =>
                    void run('joinClan', async () => {
                      const ok = await appController.joinClanWithCode(code);
                      if (ok) setCode('');
                    })
                  }
                  style={styles.joinButton}
                />
              </View>
              <Text style={styles.finePrint}>승인제 클랜도 초대 코드를 입력하면 바로 가입됩니다.</Text>
            </View>

            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>공개 클랜 ({clan.list.length})</Text>
              <Button label="새로고침" variant="ghost" small onPress={() => void appController.loadClanHub()} />
            </View>
            {clan.list.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>아직 공개된 클랜이 없습니다</Text>
                <Text style={styles.emptyText}>첫 클랜을 만들어 초대 코드로 클랜원을 모아 보세요.</Text>
              </View>
            ) : (
              clan.list.map((item) => (
                <View key={item.id} style={styles.publicCard}>
                  <View style={styles.leagueHead}>
                    <Text style={styles.leagueTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <View style={styles.tagBadge}>
                      <Text style={styles.tagText}>{item.tag}</Text>
                    </View>
                  </View>
                  {item.description ? (
                    <Text style={styles.leagueMeta} numberOfLines={2}>
                      {item.description}
                    </Text>
                  ) : null}
                  <View style={styles.publicFoot}>
                    <Text style={styles.leagueMeta}>
                      {item.leaderNickname} 클랜장 · {item.memberCount}명 · 리그 {item.leagueCount} ·{' '}
                      {item.joinPolicy === 'open' ? '공개 가입' : '승인제'}
                    </Text>
                    <Button
                      label={item.joinPolicy === 'open' ? '가입' : '가입 신청'}
                      variant={item.joinPolicy === 'open' ? 'primary' : 'secondary'}
                      small
                      disabled={busy !== null}
                      onPress={() => void run('joinClan', () => appController.applyToClan(item.id))}
                    />
                  </View>
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>

      <BottomNav active="clan" />

      {/* 클랜 만들기 모달 */}
      <ModalSheet
        visible={createOpen}
        title="클랜 만들기"
        subtitle="이름 2~24자 · 태그 2~5자 (영문/숫자/한글)"
        dismissable
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setCreateOpen(false)} />
            <Button
              label={busy === 'createClan' ? '만드는 중…' : '만들기'}
              variant="gold"
              small
              loading={busy === 'createClan'}
              disabled={clanName.trim().length < 2 || clanTag.trim().length < 2}
              onPress={() => void submitCreateClan()}
            />
          </>
        }
      >
        <Text style={styles.fieldLabel}>클랜 이름</Text>
        <TextInput
          value={clanName}
          onChangeText={setClanName}
          placeholder="예: 전기 실무 클랜"
          placeholderTextColor={colors.textDim}
          maxLength={24}
          style={styles.input}
          accessibilityLabel="클랜 이름"
        />
        <Text style={styles.fieldLabel}>태그</Text>
        <TextInput
          value={clanTag}
          onChangeText={(text) => setClanTag(text.toUpperCase().replace(/[^A-Z0-9가-힣]/g, '').slice(0, 5))}
          placeholder="예: ELEC"
          placeholderTextColor={colors.textDim}
          maxLength={5}
          autoCapitalize="characters"
          style={styles.input}
          accessibilityLabel="클랜 태그"
        />
        <Text style={styles.fieldLabel}>소개 (선택)</Text>
        <TextInput
          value={clanDesc}
          onChangeText={setClanDesc}
          placeholder="클랜 소개 한 줄"
          placeholderTextColor={colors.textDim}
          maxLength={200}
          style={styles.input}
          accessibilityLabel="클랜 소개"
        />
        <Text style={styles.fieldLabel}>가입 방식</Text>
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: joinPolicy === 'open' }}
            onPress={() => setJoinPolicy('open')}
            style={[styles.chip, joinPolicy === 'open' && styles.chipActive]}
          >
            <Text style={[styles.chipText, joinPolicy === 'open' && styles.chipTextActive]}>공개 가입</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: joinPolicy === 'approval' }}
            onPress={() => setJoinPolicy('approval')}
            style={[styles.chip, joinPolicy === 'approval' && styles.chipActive]}
          >
            <Text style={[styles.chipText, joinPolicy === 'approval' && styles.chipTextActive]}>승인제</Text>
          </Pressable>
        </View>
        <Text style={styles.finePrint}>
          공개 가입: 목록에서 바로 가입 · 승인제: 클랜장/부클랜장이 승인해야 가입 · 초대 코드 입력은 두 방식 모두 바로 가입
        </Text>
      </ModalSheet>

      {/* 공지 수정 모달 */}
      <ModalSheet
        visible={noticeOpen}
        title="클랜 공지 수정"
        subtitle="한 줄 공지 (최대 120자)"
        dismissable
        onClose={() => setNoticeOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setNoticeOpen(false)} />
            <Button label="저장" variant="primary" small loading={busy === 'notice'} onPress={() => void submitNotice()} />
          </>
        }
      >
        <TextInput
          value={noticeInput}
          onChangeText={setNoticeInput}
          placeholder="예: 이번 주 내전은 수요일 밤 9시!"
          placeholderTextColor={colors.textDim}
          maxLength={120}
          style={styles.input}
          accessibilityLabel="클랜 공지"
        />
      </ModalSheet>

      {/* 새 리그 만들기 모달 */}
      <ModalSheet
        visible={leagueOpen}
        title="새 내전 리그 만들기"
        subtitle="기간 · 팀 수(2 이상 자유) · 드래프트 방식 · 진행 중 새 클랜원 추가 허용 여부"
        dismissable
        onClose={() => setLeagueOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setLeagueOpen(false)} />
            <Button
              label={busy === 'createLeague' ? '만드는 중…' : '리그 만들기'}
              variant="gold"
              small
              loading={busy === 'createLeague'}
              onPress={() => void submitLeague()}
            />
          </>
        }
      >
        <Text style={styles.fieldLabel}>리그 제목</Text>
        <TextInput
          value={leagueTitle}
          onChangeText={setLeagueTitle}
          placeholder="예: 12월 전기인 내전"
          placeholderTextColor={colors.textDim}
          maxLength={40}
          style={styles.input}
          accessibilityLabel="리그 제목"
        />
        <View style={styles.twoCol}>
          <View style={styles.flex}>
            <Text style={styles.fieldLabel}>시작일 (YYYY-MM-DD)</Text>
            <TextInput
              value={leagueStart}
              onChangeText={setLeagueStart}
              placeholder="2026-12-27"
              placeholderTextColor={colors.textDim}
              maxLength={10}
              style={styles.input}
              accessibilityLabel="리그 시작일"
            />
          </View>
          <View style={styles.flex}>
            <Text style={styles.fieldLabel}>종료일 (YYYY-MM-DD)</Text>
            <TextInput
              value={leagueEnd}
              onChangeText={setLeagueEnd}
              placeholder="2027-01-10"
              placeholderTextColor={colors.textDim}
              maxLength={10}
              style={styles.input}
              accessibilityLabel="리그 종료일"
            />
          </View>
        </View>
        <Text style={styles.fieldLabel}>팀 수 — 2 이상 자유 (상한 없음)</Text>
        <View style={styles.chipRow}>
          {['2', '3', '4', '6', '8'].map((value) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: leagueTeams === value }}
              onPress={() => setLeagueTeams(value)}
              style={[styles.chip, leagueTeams === value && styles.chipActive]}
            >
              <Text style={[styles.chipText, leagueTeams === value && styles.chipTextActive]}>{value}팀</Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={leagueTeams}
          onChangeText={(text) => setLeagueTeams(text.replace(/[^0-9]/g, '').slice(0, 3))}
          placeholder="직접 입력 (예: 5, 9, 12)"
          placeholderTextColor={colors.textDim}
          keyboardType="number-pad"
          style={[styles.input, styles.mtSmall]}
          accessibilityLabel="리그 팀 수 직접 입력"
        />
        <Text style={styles.finePrint}>팀 수만큼 조장을 지정하면 드래프트를 시작할 수 있습니다. 팀당 인원 상한은 없습니다.</Text>

        <Text style={styles.fieldLabel}>드래프트 방식</Text>
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: leagueMode === 'snake' }}
            onPress={() => setLeagueMode('snake')}
            style={[styles.chip, leagueMode === 'snake' && styles.chipActive]}
          >
            <Text style={[styles.chipText, leagueMode === 'snake' && styles.chipTextActive]}>스네이크 (기본)</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: leagueMode === 'linear' }}
            onPress={() => setLeagueMode('linear')}
            style={[styles.chip, leagueMode === 'linear' && styles.chipActive]}
          >
            <Text style={[styles.chipText, leagueMode === 'linear' && styles.chipTextActive]}>순차 (리니어)</Text>
          </Pressable>
        </View>
        <Text style={styles.finePrint}>스네이크: 1라운드 1→N, 2라운드 N→1 로 되돌아가며 뽑습니다.</Text>

        <Text style={styles.fieldLabel}>진행 중 새 클랜원 추가 허용</Text>
        <View style={styles.chipRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !allowMid }}
            onPress={() => setAllowMid(false)}
            style={[styles.chip, !allowMid && styles.chipActive]}
          >
            <Text style={[styles.chipText, !allowMid && styles.chipTextActive]}>비허용 (기본 · 닫힌 리그)</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: allowMid }}
            onPress={() => setAllowMid(true)}
            style={[styles.chip, allowMid && styles.chipActive]}
          >
            <Text style={[styles.chipText, allowMid && styles.chipTextActive]}>허용</Text>
          </Pressable>
        </View>
        <Text style={styles.finePrint}>
          기본은 비허용입니다. 허용으로 켜면 리그 진행 중(ACTIVE)에도 클랜장/부클랜장이 새 클랜원을 원하는 팀에 자유롭게(인원
          제한 없이) 추가 배정할 수 있습니다. 리그를 만든 뒤에도 설정에서 바꿀 수 있어요.
        </Text>
        <LeagueRuleEditor
          rules={leagueRules}
          onChange={setLeagueRules}
          teamCount={Number(leagueTeams) || 2}
          lastRoundStart={lastRoundStart}
          onLastRoundStartChange={setLastRoundStart}
          endsAt={leagueEndsAt}
          onEndsAtChange={setLeagueEndsAt}
        />
      </ModalSheet>

      {/* 명예의 전당 등록 모달 */}
      <ModalSheet
        visible={hofOpen}
        title="명예의 전당 등록"
        subtitle="회차 · 우승 조/조장 · MVP · 승점왕 · 조원 명단"
        dismissable
        onClose={() => setHofOpen(false)}
        footer={
          <>
            <Button label="취소" variant="ghost" small onPress={() => setHofOpen(false)} />
            <Button
              label={busy === 'hallOfFame:add' ? '등록 중…' : '등록'}
              variant="gold"
              small
              loading={busy === 'hallOfFame:add'}
              onPress={() => void submitHallOfFame()}
            />
          </>
        }
      >
        <Text style={styles.fieldLabel}>회차</Text>
        <TextInput
          value={hofSeason}
          onChangeText={setHofSeason}
          placeholder="예: 39회"
          placeholderTextColor={colors.textDim}
          maxLength={40}
          style={styles.input}
          accessibilityLabel="명예의 전당 회차"
        />
        <Text style={styles.fieldLabel}>우승 조</Text>
        <TextInput
          value={hofChampionTeam}
          onChangeText={setHofChampionTeam}
          placeholder="예: 번개 조"
          placeholderTextColor={colors.textDim}
          maxLength={40}
          style={styles.input}
          accessibilityLabel="우승 조"
        />
        <Text style={styles.fieldLabel}>우승 조장</Text>
        <TextInput
          value={hofCaptain}
          onChangeText={setHofCaptain}
          placeholder="조장 닉네임"
          placeholderTextColor={colors.textDim}
          maxLength={24}
          style={styles.input}
          accessibilityLabel="우승 조장"
        />
        <Text style={styles.fieldLabel}>MVP</Text>
        <TextInput
          value={hofMvp}
          onChangeText={setHofMvp}
          placeholder="MVP 닉네임"
          placeholderTextColor={colors.textDim}
          maxLength={24}
          style={styles.input}
          accessibilityLabel="MVP"
        />
        <Text style={styles.fieldLabel}>승점왕</Text>
        <View style={styles.twoCol}>
          <TextInput
            value={hofPointsKing}
            onChangeText={setHofPointsKing}
            placeholder="승점왕 닉네임"
            placeholderTextColor={colors.textDim}
            maxLength={24}
            style={[styles.input, styles.flex]}
            accessibilityLabel="승점왕"
          />
          <TextInput
            value={hofPointsKingPoints}
            onChangeText={(text) => setHofPointsKingPoints(text.replace(/[^0-9-]/g, '').slice(0, 7))}
            placeholder="점수"
            placeholderTextColor={colors.textDim}
            keyboardType="numbers-and-punctuation"
            style={[styles.input, styles.hofPointsInput]}
            accessibilityLabel="승점왕 점수"
          />
        </View>
        <Text style={styles.fieldLabel}>조원 명단 (쉼표로 구분)</Text>
        <TextInput
          value={hofMembers}
          onChangeText={setHofMembers}
          placeholder="예: 불꽃전기, 접지요정, 변압기맨"
          placeholderTextColor={colors.textDim}
          style={[styles.input, styles.hofMembersInput]}
          multiline
          accessibilityLabel="조원 명단"
        />
        <Text style={styles.finePrint}>
          공개 저장소에는 실제 회차의 개인 닉네임 원문을 넣지 않고, 클랜에서 직접 등록한 기록만 보관합니다.
        </Text>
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginBottom: spacing.md,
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
    lineHeight: 16,
  },
  demoBanner: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  demoTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  demoText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.lg,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  heroTitle: {
    color: colors.goldSoft,
    fontSize: font.lg,
    fontWeight: '900',
  },
  heroText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  bulletList: {
    gap: 4,
    marginVertical: spacing.xs,
  },
  bullet: {
    color: colors.text,
    fontSize: font.xs,
    lineHeight: 18,
  },
  heroFine: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  rowGap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  centerText: {
    color: colors.textMuted,
    fontSize: font.sm,
  },
  errorBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  errorTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
  },
  errorText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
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
  clanHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  clanName: {
    color: colors.text,
    fontSize: font.lg,
    fontWeight: '900',
  },
  clanMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 2,
  },
  tagBadge: {
    borderWidth: 1,
    borderColor: colors.goldDeep,
    backgroundColor: colors.selfSurface,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  tagText: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
    letterSpacing: 1,
  },
  clanDesc: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.bgDeep,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  inviteLabel: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  inviteCode: {
    color: colors.goldSoft,
    fontSize: font.lg,
    fontWeight: '900',
    letterSpacing: 4,
  },
  noticeBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  noticeLabel: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  noticeText: {
    color: colors.text,
    fontSize: font.sm,
    lineHeight: 19,
  },
  sectionTitle: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  emptyBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: font.xs,
    lineHeight: 18,
  },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
  },
  memberRow: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  memberHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  roleBadge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  roleText: {
    fontSize: font.xxs,
    fontWeight: '900',
  },
  memberName: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
    flexShrink: 1,
    flex: 1,
  },
  memberMmr: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '800',
  },
  memberMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    marginTop: 2,
  },
  memberActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginLeft: 2,
  },
  finePrint: {
    color: colors.textDim,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  leagueCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  leagueHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  leagueTitle: {
    color: colors.text,
    fontSize: font.md,
    fontWeight: '800',
    flex: 1,
  },
  leagueMeta: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  statusText: {
    fontSize: font.xxs,
    fontWeight: '900',
  },
  publicCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  hofCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.goldDeep,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xs,
  },
  hofPointsInput: {
    width: 88,
  },
  hofMembersInput: {
    minHeight: 72,
    textAlignVertical: 'top',
    paddingTop: spacing.sm,
  },
  publicFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  joinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  codeInput: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgDeep,
    color: colors.text,
    paddingHorizontal: spacing.md,
    fontSize: font.lg,
    fontWeight: '900',
    letterSpacing: 4,
    textAlign: 'center',
  },
  joinButton: {
    minWidth: 96,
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
    fontSize: font.sm,
  },
  mtSmall: {
    marginTop: spacing.xs,
  },
  twoCol: {
    flexDirection: 'row',
    gap: spacing.sm,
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
});
