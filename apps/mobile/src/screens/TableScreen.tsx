import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  detectCombo,
  nextSeat,
  partnerOf,
  previousSeat,
  rankLabel,
  type Card,
  type LegalPlay,
  type Seat,
  type Team,
} from '@trickfour/game-engine';

import { Button } from '../components/Button';
import { DragonGiftModal } from '../components/DragonGiftModal';
import { ExchangeBoard } from '../components/ExchangeBoard';
import { HandFan } from '../components/HandFan';
import { ModalSheet } from '../components/ModalSheet';
import { PlayingCard } from '../components/PlayingCard';
import { ScoreHeader } from '../components/ScoreHeader';
import { SeatBadge, type SeatBadgeProps } from '../components/SeatBadge';
import { TrickArea } from '../components/TrickArea';
import { TurnTimerBar } from '../components/TurnTimerBar';
import { WishModal } from '../components/WishModal';
import { appController } from '../state/appController';
import type { AppState } from '../state/appState';
import {
  EMPTY_EXCHANGE_SLOTS,
  EXCHANGE_SLOT_ORDER,
  assignExchangeCard,
  clearExchangeSlot,
  findHandCard,
  findMatchingPlay,
  firstEmptySlot,
  getViewLegalPlays,
  isExchangeComplete,
  playableCardIds,
  retainSelectedInHand,
  toggleCardSelection,
  type ExchangeSlot,
  type ExchangeSlots,
} from '../state/legal';
import { useAppState } from '../state/useAppStore';
import { cardFace, colors, comboLabel, font, radius, spacing } from '../theme';
import { CALL_VISUAL, activeCalls, callFeltTheme, callOfSeat, callerDisplay } from '../utils/calls';
import { seatRelationLabel, teamRelation } from '../utils/format';

function connectionText(connection: AppState['connection']): string {
  if (connection === 'connected') return '온라인';
  if (connection === 'connecting') return '연결 중…';
  if (connection === 'reconnecting') return '재접속 중…';
  return '오프라인';
}

// 웹에서는 콜 선언 시 펠트 색이 부드럽게 전환되도록 CSS transition을 넣는다(네이티브는 미지원이라 생략).
const webFeltTransition =
  Platform.OS === 'web'
    ? ({ transition: 'background-color 300ms ease, border-color 300ms ease' } as unknown as ViewStyle)
    : undefined;

/**
 * 게임 테이블 (핵심 화면)
 * - 상·좌·우 상대 좌석 + 하단 내 손패, 중앙 트릭 영역, 턴 타이머
 * - 페이즈별 컨트롤: 라지티츄 · 교환 · 플레이/스몰티츄/폭탄/패스 · 용 양도 · 소원 · 라운드/매치 결과
 */
export function TableScreen() {
  const state = useAppState();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // 폰 세로 화면(예: 360~414 폭)에서는 좌석 배지를 한 줄 슬림 바로 바꾸고,
  // 내 프로필 바를 tableFelt 바깥으로 내려 중앙 트릭 영역이 겹치지 않고 넉넉하게 보이도록 한다.
  const compactLayout = (width > 0 && width < 520) || (height > 0 && height < 760);

  const { match, settings, playMode, connection, finalize, room } = state;
  const view = match?.view ?? null;
  const version = match?.stateVersion ?? 0;

  const [selected, setSelected] = useState<string[]>([]);
  const [wishOpen, setWishOpen] = useState(false);
  const [pendingPlay, setPendingPlay] = useState<LegalPlay | null>(null);
  const [slots, setSlots] = useState<ExchangeSlots>(EMPTY_EXCHANGE_SLOTS);
  const [activeSlot, setActiveSlot] = useState<ExchangeSlot>('toPrevious');
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [exchangeResultOpen, setExchangeResultOpen] = useState(false);
  const exchangeShownRoundRef = useRef<number | null>(null);

  // 새 상태 버전이 올 때:
  // - 미리 골라 둔 카드 선택은 유지하되, 손패에 더 이상 없는 카드만 걷어 낸다
  //   (내가 내서 손패가 줄었거나, 새 라운드·교환으로 손패가 바뀐 경우 자연스럽게 정리된다).
  // - PLAY 단계가 아니면(라운드/매치 종료·콜·교환 등) 선택을 비운다.
  // - 소원 모달과 보류 중인 제출은 안전하게 닫는다.
  useEffect(() => {
    setSelected((prev) => {
      const next = view ? retainSelectedInHand(prev, view) : [];
      return next.length === prev.length ? prev : next;
    });
    setPendingPlay(null);
    setWishOpen(false);
  }, [version, view]);

  // 교환 단계 진입/이탈 시 슬롯 초기화
  useEffect(() => {
    if (view?.phase !== 'EXCHANGE') {
      setSlots(EMPTY_EXCHANGE_SLOTS);
      setActiveSlot('toPrevious');
    }
  }, [view?.phase]);

  // 4명 교환이 끝나 PLAY로 넘어가는 순간, 보낸/받은 카드 결과를 한 번 크게 띄운다.
  // (교환 완료 → 별도 스몰티츄 대기 단계 없이 바로 PLAY로 들어간다. 보낸 카드는 엔진이
  //  view.yourSent로, 받은 카드는 view.received로 알려 준다)
  const phase = view?.phase ?? null;
  const roundNumber = view?.roundNumber ?? null;
  const receivedCount = view?.received.length ?? 0;
  const sentCount = view?.yourSent.length ?? 0;
  useEffect(() => {
    if (
      (phase === 'PLAY' || phase === 'SMALL_CALL') &&
      receivedCount === 3 &&
      sentCount === 3 &&
      roundNumber !== null &&
      exchangeShownRoundRef.current !== roundNumber
    ) {
      exchangeShownRoundRef.current = roundNumber;
      setExchangeResultOpen(true);
    }
  }, [phase, receivedCount, sentCount, roundNumber]);

  // 내 차례/결정 차례가 되면 진동 피드백
  const status = view?.status;
  useEffect(() => {
    if (status === 'YOUR_LEAD' || status === 'YOUR_TURN' || status === 'GRAND_DECISION' || status === 'SMALL_DECISION' || status === 'EXCHANGE_PICK') {
      appController.pulseHaptic();
    }
    // version이 바뀔 때만 울리도록 status 의존 대신 version을 감시한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const legalPlays = useMemo(() => (view ? getViewLegalPlays(view) : []), [view]);
  const playableIds = useMemo(() => playableCardIds(legalPlays), [legalPlays]);
  const matchedPlay = useMemo(() => findMatchingPlay(legalPlays, selected), [legalPlays, selected]);

  if (!match || !view) {
    return (
      <View style={[styles.root, styles.center, { paddingTop: insets.top + spacing.xl }]}>
        <Text style={styles.loadingTitle}>게임 상태를 불러오는 중…</Text>
        <Text style={styles.loadingDesc}>서버에서 좌석별 화면을 받으면 테이블이 열립니다.</Text>
        <View style={{ marginTop: spacing.xl, minWidth: 180 }}>
          <Button label="로비로 돌아가기" variant="secondary" onPress={() => appController.leaveRoom()} />
        </View>
      </View>
    );
  }

  const you = view.you;
  const topSeat = partnerOf(you);
  const leftSeat = previousSeat(you);
  const rightSeat = nextSeat(you);
  const ourTeam = (you % 2) as Team;
  const theirTeam = ((ourTeam + 1) % 2) as Team;

  const names: Record<Seat, string> = { 0: '플레이어 1', 1: '플레이어 2', 2: '플레이어 3', 3: '플레이어 4' };
  for (const seatInfo of match.seats) names[seatInfo.seat] = seatInfo.nickname;

  const seatMeta = (seat: Seat) => match.seats.find((info) => info.seat === seat);
  const seatConn = (seat: Seat) => state.connections?.find((entry) => entry.seat === seat);

  const badgeProps = (seat: Seat): SeatBadgeProps => {
    const info = seatMeta(seat);
    const conn = seatConn(seat);
    const finished = view.finishOrder.includes(seat);
    const call: 'GRAND' | 'SMALL' | null = callOfSeat(view, seat);
    return {
      seat,
      nickname: names[seat]!,
      relation: teamRelation(you, seat),
      handCount: view.handCounts[seat],
      isTurn: (view.phase === 'PLAY' || view.phase === 'DRAGON_GIFT') && view.turnSeat === seat && !finished,
      isBot: info?.isBot ?? false,
      connected: conn ? conn.connected : true,
      botControlled: conn ? conn.botControlled : false,
      abandoned: false,
      call,
      finished,
      isDealer: view.dealerSeat === seat,
    };
  };

  const exchangeMode = view.phase === 'EXCHANGE' && view.legal.mustSubmitExchange;
  const exchangeSelected = exchangeMode
    ? EXCHANGE_SLOT_ORDER.map((key) => slots[key]).filter((id): id is string => id !== null)
    : selected;
  const slotLabels: Record<string, string> = {};
  if (exchangeMode) {
    if (slots.toPrevious) slotLabels[slots.toPrevious] = '왼쪽';
    if (slots.toPartner) slotLabels[slots.toPartner] = '팀원';
    if (slots.toNext) slotLabels[slots.toNext] = '오른쪽';
  }

  const isMyTurn = view.status === 'YOUR_LEAD' || view.status === 'YOUR_TURN';
  // 대기 중 미리 골라 둔 카드의 조합 미리보기 (내 차례가 오면 matchedPlay가 정식 판정을 맡는다)
  const selectedCards = selected
    .map((id) => view.hand.find((card) => card.id === id))
    .filter((card): card is Card => card !== undefined);
  const selectedNames = selectedCards.map((card) => cardFace(card).name).join(' · ');
  const waitingComboResult = !isMyTurn && selectedCards.length > 0 ? detectCombo(selectedCards) : null;
  const waitingComboLabel = waitingComboResult?.ok ? comboLabel(waitingComboResult.combo.type) : null;

  const handleCardPress = (cardId: string) => {
    if (exchangeMode) {
      const existing = EXCHANGE_SLOT_ORDER.find((key) => slots[key] === cardId);
      if (existing) {
        setSlots((prev) => clearExchangeSlot(prev, existing));
        setActiveSlot(existing);
        return;
      }
      const next = assignExchangeCard(slots, activeSlot, cardId);
      setSlots(next);
      const nextEmpty = firstEmptySlot(next);
      if (nextEmpty) setActiveSlot(nextEmpty);
      return;
    }
    setSelected((prev) => toggleCardSelection(prev, cardId));
  };

  const handleSlotPress = (slot: ExchangeSlot) => {
    if (slots[slot] !== null) setSlots((prev) => clearExchangeSlot(prev, slot));
    setActiveSlot(slot);
  };

  const submitExchange = () => {
    if (!isExchangeComplete(slots)) return;
    appController.sendAction({
      type: 'submitExchange',
      pick: { toNext: slots.toNext as string, toPartner: slots.toPartner as string, toPrevious: slots.toPrevious as string },
    });
  };

  const handlePass = () => {
    appController.sendAction({ type: 'pass' });
    setSelected([]);
  };

  const handleSubmitPlay = () => {
    if (!matchedPlay) return;
    if (matchedPlay.canDeclareWish) {
      setPendingPlay(matchedPlay);
      setWishOpen(true);
      return;
    }
    appController.sendAction({ type: 'playCards', cardIds: matchedPlay.cardIds });
    setSelected([]);
  };

  const handleWishSelect = (rank: number | null) => {
    const play = pendingPlay;
    setWishOpen(false);
    setPendingPlay(null);
    if (!play) return;
    appController.sendAction({
      type: 'playCards',
      cardIds: play.cardIds,
      ...(rank !== null ? { wish: rank } : {}),
    });
    setSelected([]);
  };

  const opponentSeats = ([0, 1, 2, 3] as Seat[])
    .filter((seat) => seat % 2 !== you % 2)
    .map((seat) => ({ seat, nickname: names[seat]! }));

  const sentBySeat = new Map<Seat, Card>();
  for (const item of view.yourSent) sentBySeat.set(item.to, item.card);
  // 보낸 카드 표시 순서도 교환 진행 순서(왼쪽 상대 → 오른쪽 상대 → 팀원)와 맞춘다.
  const sentEntries = [
    { slot: 'toPrevious' as const, dir: '← 왼쪽', seat: leftSeat, card: sentBySeat.get(leftSeat) },
    { slot: 'toNext' as const, dir: '→ 오른쪽', seat: rightSeat, card: sentBySeat.get(rightSeat) },
    { slot: 'toPartner' as const, dir: '↑ 팀원', seat: topSeat, card: sentBySeat.get(topSeat) },
  ].filter((entry): entry is { slot: 'toPrevious' | 'toPartner' | 'toNext'; dir: string; seat: Seat; card: Card } => entry.card !== undefined);
  const receivedEntries = view.received.map((item) => ({ seat: item.from, card: item.card }));
  const exchangeSummaryReady = sentEntries.length === 3 && receivedEntries.length === 3;

  const roundResult = view.roundResult;
  const canAdvanceEarly = playMode === 'offline' || match.mode !== 'custom' || room?.hostSeat === you;

  // 이번 라운드에 선언된 콜 현황 (라지티츄 / 스몰티츄) — 선언이 있으면 테이블 상단에 항상 굵게 표시
  const callEntries = activeCalls(view);
  const showCallStrip = callEntries.length > 0 && view.phase !== 'ROUND_END' && view.phase !== 'MATCH_END';
  // 활성 콜이 있으면 테이블 펠트 배경·테두리 색을 바꿔 한눈에 보이게 한다 (선언이 없으면 기본 다크 그린)
  const feltTheme = showCallStrip ? callFeltTheme(view) : null;

  const timerLabel = state.timer
    ? state.timer.phase === 'PLAY'
      ? state.timer.seat === you
        ? '내 턴 제한 시간'
        : `${names[state.timer.seat]} 턴 제한 시간`
      : state.timer.seat === you
        ? '내 결정 제한 시간'
        : `${names[state.timer.seat]} 결정 제한 시간`
    : '';

  // -------------------------------------------------------------------------
  // 페이즈별 액션 컨트롤
  // -------------------------------------------------------------------------

  const renderActionPanel = () => {
    switch (view.status) {
      case 'GRAND_DECISION':
        return (
          <View style={styles.panelBox}>
            <View style={[styles.callPromptBox, { borderColor: CALL_VISUAL.GRAND.border, backgroundColor: CALL_VISUAL.GRAND.surface }]}>
              <Text style={[styles.promptTitle, { color: CALL_VISUAL.GRAND.badgeBg }]}>🔥 라지티츄를 선언하시겠습니까?</Text>
              <Text style={styles.promptDesc}>8장을 확인한 직후 한 번만 선언 · 내가 첫 번째로 아웃하면 우리 팀 +200, 아니면 −200</Text>
            </View>
            <View style={styles.actionRow}>
              <Button
                label="🔥 라지티츄 선언 (+200/−200)"
                variant="gold"
                style={styles.flex}
                onPress={() => appController.sendAction({ type: 'decideGrandCall', call: true })}
              />
              <Button
                label="안 함"
                variant="secondary"
                style={styles.flex}
                onPress={() => appController.sendAction({ type: 'decideGrandCall', call: false })}
              />
            </View>
          </View>
        );

      case 'GRAND_WAITING': {
        const decided = view.grandDecided.filter(Boolean).length;
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>다른 플레이어의 라지티츄 결정을 기다리는 중… ({decided}/4)</Text>
            <Text style={styles.waitDesc}>모두 결정하면 카드 6장을 더 받고 교환 단계로 넘어갑니다.</Text>
          </View>
        );
      }

      case 'EXCHANGE_PICK': {
        const pickCards: Record<ExchangeSlot, Card | null> = {
          toPrevious: slots.toPrevious ? findHandCard(view, slots.toPrevious) : null,
          toPartner: slots.toPartner ? findHandCard(view, slots.toPartner) : null,
          toNext: slots.toNext ? findHandCard(view, slots.toNext) : null,
        };
        const activeSeat = activeSlot === 'toPrevious' ? leftSeat : activeSlot === 'toPartner' ? topSeat : rightSeat;
        const activeDir = activeSlot === 'toPrevious' ? '← 왼쪽' : activeSlot === 'toPartner' ? '↑ 팀원' : '→ 오른쪽';
        const complete = isExchangeComplete(slots);
        return (
          <View style={styles.panelBox}>
            <Text style={styles.promptTitle}>카드 3장 교환 — ← 왼쪽 · → 오른쪽 · ↑ 팀원 순</Text>
            <ExchangeBoard
              you={you}
              names={names}
              cards={pickCards}
              activeSlot={activeSlot}
              onSlotPress={handleSlotPress}
            />
            <Text style={[styles.exchangeHint, complete && { color: colors.goldSoft }]} numberOfLines={2}>
              {complete
                ? '3장 모두 골랐습니다 — 교환 제출을 누르세요'
                : `지금 ${activeDir} ${names[activeSeat]}에게 줄 카드를 아래 손패에서 누르세요`}
            </Text>
            <Button
              label={complete ? '교환 제출' : `교환 제출 (${exchangeSelected.length}/3)`}
              variant="gold"
              disabled={!complete}
              onPress={submitExchange}
            />
          </View>
        );
      }

      case 'EXCHANGE_WAITING': {
        const submitted = view.exchangeSubmitted.filter(Boolean).length;
        const pick = view.yourExchangePick;
        const waitingCards: Record<ExchangeSlot, Card | null> = {
          toPrevious: pick ? findHandCard(view, pick.toPrevious) : null,
          toPartner: pick ? findHandCard(view, pick.toPartner) : null,
          toNext: pick ? findHandCard(view, pick.toNext) : null,
        };
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>카드 교환 중… ({submitted}/4명 제출)</Text>
            <ExchangeBoard you={you} names={names} cards={waitingCards} readOnly />
            <Text style={styles.hintText}>4명 모두 제출하면 동시에 카드가 오갑니다. 받은 카드는 교환 직후 크게 보여 드려요.</Text>
          </View>
        );
      }

      case 'SMALL_DECISION':
        return (
          <View style={styles.panelBox}>
            <View style={[styles.callPromptBox, { borderColor: CALL_VISUAL.SMALL.border, backgroundColor: CALL_VISUAL.SMALL.surface }]}>
              <Text style={[styles.promptTitle, { color: CALL_VISUAL.SMALL.badgeBg }]}>★ 스몰티츄를 선언하시겠습니까?</Text>
              <Text style={styles.promptDesc}>내가 첫 번째로 아웃하면 우리 팀 +100, 아니면 −100</Text>
            </View>
            {exchangeSummaryReady ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="교환한 카드 다시 보기"
                onPress={() => setExchangeResultOpen(true)}
                style={styles.exchangeLink}
              >
                <Text style={styles.exchangeLinkText}>📨 보낸·받은 카드 다시 보기</Text>
              </Pressable>
            ) : null}
            <View style={styles.actionRow}>
              <Button
                label="★ 스몰티츄 선언 (+100/−100)"
                variant="gold"
                style={styles.flex}
                onPress={() => appController.sendAction({ type: 'decideSmallCall', call: true })}
              />
              <Button
                label="안 함"
                variant="secondary"
                style={styles.flex}
                onPress={() => appController.sendAction({ type: 'decideSmallCall', call: false })}
              />
            </View>
          </View>
        );

      case 'SMALL_WAITING': {
        const decided = view.smallDecided.filter(Boolean).length;
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>다른 플레이어의 스몰티츄 결정을 기다리는 중… ({decided}/4)</Text>
            <Text style={styles.waitDesc}>모두 결정하면 참새를 가진 플레이어가 첫 트릭을 리드합니다.</Text>
          </View>
        );
      }

      case 'DRAGON_GIFT_DECISION':
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>🐉 용의 트릭을 양도할 상대를 선택하세요</Text>
          </View>
        );

      case 'DRAGON_GIFT_WAITING':
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>용을 낸 플레이어가 양도 대상을 고르는 중…</Text>
          </View>
        );

      case 'OUT':
        return (
          <View style={styles.panelBox}>
            <Text style={styles.waitTitle}>카드를 모두 냈습니다 — 관전 중</Text>
            <Text style={styles.waitDesc}>남은 플레이어가 라운드를 마치면 결과가 표시됩니다.</Text>
          </View>
        );

      case 'ROUND_END':
      case 'MATCH_END':
        return null;

      default: {
        // PLAY 단계: YOUR_LEAD / YOUR_TURN / WAITING
        const canBomb = view.legal.canPlayOutOfTurnBomb && legalPlays.length > 0;
        return (
          <View style={styles.panelBox}>
            {view.legal.canCallSmall ? (
              <View
                style={[
                  styles.smallCallBar,
                  compactLayout && styles.smallCallBarCompact,
                  { borderColor: CALL_VISUAL.SMALL.border, backgroundColor: CALL_VISUAL.SMALL.surface },
                ]}
              >
                <View style={styles.flex}>
                  <Text
                    style={[styles.smallCallTitle, { color: CALL_VISUAL.SMALL.badgeBg }]}
                    numberOfLines={compactLayout ? 2 : undefined}
                  >
                    ★ 스몰티츄 — 첫 카드를 내기 전이면 지금 선언!
                  </Text>
                  <Text style={styles.smallCallDesc} numberOfLines={compactLayout ? 1 : undefined}>
                    {compactLayout
                      ? '차례 아니어도 가능 · 첫 아웃 +100, 아니면 −100'
                      : '참새가 나오기 전부터 내 차례가 아니어도 언제든 가능 · 첫 아웃이면 +100, 아니면 −100'}
                  </Text>
                </View>
                <Button
                  label="★ 스몰티츄 (+100/−100)"
                  variant="gold"
                  small
                  onPress={() => appController.sendAction({ type: 'decideSmallCall', call: true })}
                />
              </View>
            ) : null}
            <View style={styles.playHeadRow}>
              <Text style={[styles.turnText, isMyTurn && { color: colors.accentSoft }]} numberOfLines={1}>
                {isMyTurn
                  ? view.status === 'YOUR_LEAD'
                    ? '🟢 내 리드 차례 — 낼 조합을 고르세요'
                    : '🟢 내 차례 — 조합을 고르거나 패스하세요'
                  : `⏳ ${names[view.turnSeat]}(${seatRelationLabel(you, view.turnSeat)}) 차례…`}
              </Text>
            </View>

            {view.legal.mustFulfillWish && view.wish ? (
              <Text style={styles.wishWarn}>🌟 소원 {rankLabel(view.wish.rank)}를 포함해 내야 합니다 (패스 불가)</Text>
            ) : null}

            {selected.length > 0 && isMyTurn ? (
              <Text style={[styles.comboText, matchedPlay === null && { color: colors.dangerSoft }]}>
                {matchedPlay
                  ? `선택: ${comboLabel(matchedPlay.combo.type)}${matchedPlay.outOfTurnBomb ? ' · 오프턴 폭탄' : ''}${matchedPlay.canDeclareWish ? ' · 참새 → 소원 선택' : ''}`
                  : '선택한 카드로 낼 수 있는 조합이 없습니다'}
              </Text>
            ) : null}

            {selected.length > 0 && !isMyTurn ? (
              <View style={styles.preSelectBox}>
                <View style={styles.flex}>
                  <Text
                    style={[styles.preSelectTitle, matchedPlay !== null && { color: colors.accentSoft }]}
                    numberOfLines={1}
                  >
                    {matchedPlay
                      ? `💥 선택: ${comboLabel(matchedPlay.combo.type)} · 오프턴 폭탄`
                      : `✋ 미리 선택 ${selected.length}장${waitingComboLabel ? ` · ${waitingComboLabel}` : ''}`}
                  </Text>
                  <Text style={styles.preSelectNames} numberOfLines={1}>
                    {selectedNames} · 내 차례에 그대로 낼 수 있어요
                  </Text>
                </View>
                <Button label="선택 해제" variant="ghost" small onPress={() => setSelected([])} />
              </View>
            ) : null}

            {!isMyTurn && selected.length === 0 ? (
              <Text style={styles.hintText}>💡 기다리는 동안 카드를 미리 골라 둘 수 있어요.</Text>
            ) : null}

            {!isMyTurn && canBomb && !matchedPlay ? (
              <Text style={styles.hintText}>💥 오프턴 폭탄: 현재 트릭을 이기는 폭탄을 고르면 끼어들 수 있어요.</Text>
            ) : null}

            {isMyTurn || matchedPlay ? (
              <View style={styles.actionRow}>
                {isMyTurn ? (
                  <Button
                    label="선택 해제"
                    variant="ghost"
                    small
                    disabled={selected.length === 0}
                    onPress={() => setSelected([])}
                  />
                ) : null}
                <View style={styles.flex} />
                {isMyTurn && view.legal.canPass ? (
                  <Button label="패스" variant="secondary" small onPress={handlePass} style={styles.actionBtn} />
                ) : null}
                {matchedPlay ? (
                  <Button
                    label={matchedPlay.outOfTurnBomb ? '폭탄!' : '내기'}
                    variant={matchedPlay.outOfTurnBomb ? 'danger' : 'gold'}
                    small
                    onPress={handleSubmitPlay}
                    style={styles.actionBtn}
                  />
                ) : null}
              </View>
            ) : null}

            {exchangeSummaryReady ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="교환한 카드 보기"
                onPress={() => setExchangeResultOpen(true)}
                style={styles.exchangeLink}
              >
                <Text style={styles.exchangeLinkText}>📨 교환한 카드 보기 (보낸 3장 · 받은 3장)</Text>
              </Pressable>
            ) : null}
          </View>
        );
      }
    }
  };

  // -------------------------------------------------------------------------
  // 결과 오버레이
  // -------------------------------------------------------------------------

  const matchEndVisible = view.phase === 'MATCH_END';
  const winnerTeam = view.matchWinner;
  const outcome = winnerTeam === null ? '무승부' : winnerTeam === ourTeam ? '승리!' : '패배';
  const outcomeColor = winnerTeam === null ? colors.textMuted : winnerTeam === ourTeam ? colors.gold : colors.rival;
  const myMmr = finalize?.mmr.find((entry) => entry.seat === you) ?? null;

  const mmrLine = (() => {
    if (playMode === 'offline' || finalize?.practice) return '오프라인 연습 — 랭크·전적에 반영되지 않습니다.';
    if (finalize?.ranked && myMmr && myMmr.before !== null && myMmr.after !== null && myMmr.delta !== null) {
      const sign = myMmr.delta > 0 ? '+' : '';
      const abandonedNote = myMmr.abandoned ? ' · 탈주 페널티 포함' : '';
      return `MMR ${myMmr.before} → ${myMmr.after} (${sign}${myMmr.delta})${abandonedNote}`;
    }
    if (finalize && !finalize.ranked) return '일반전 · 친선 방 — MMR 변동 없음';
    return finalize ? 'MMR 정보 없음' : '정산 결과를 기다리는 중…';
  })();

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScoreHeader
        view={view}
        title={
          playMode === 'offline'
            ? '오프라인 연습 (AI 3명)'
            : match.mode === 'ranked'
              ? '랭크전'
              : match.mode === 'casual'
                ? '일반전'
                : '친선 방'
        }
        connectionLabel={playMode === 'offline' ? 'AI 봇 3명' : connectionText(connection)}
        connectionTone={playMode === 'offline' || connection === 'connected' ? 'ok' : connection === 'idle' ? 'muted' : 'warn'}
        onLeave={() => setLeaveOpen(true)}
        leaveLabel={playMode === 'offline' ? '연습 종료' : '나가기'}
      />

      {showCallStrip ? (
        <View
          accessibilityLabel={`활성 콜 선언: ${callEntries
            .map(
              (entry) =>
                `${CALL_VISUAL[entry.kind].label} ${callerDisplay(entry.seat, you, (seat) => names[seat]!, (seat) => seatRelationLabel(you, seat))}`,
            )
            .join(', ')}`}
          style={styles.callStrip}
        >
          <Text style={styles.callStripTitle}>📣 콜 선언</Text>
          <View style={styles.callStripChips}>
            {callEntries.map((entry) => {
              const visual = CALL_VISUAL[entry.kind];
              return (
                <View
                  key={`${entry.kind}-${entry.seat}`}
                  style={[styles.callStripChip, { backgroundColor: visual.badgeBg, borderColor: visual.glow }]}
                >
                  <Text style={[styles.callStripChipText, { color: visual.badgeText }]} numberOfLines={1}>
                    {visual.badge}: {callerDisplay(entry.seat, you, (seat) => names[seat]!, (seat) => seatRelationLabel(you, seat))}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      <View
        testID="table-felt"
        style={[
          styles.tableFelt,
          compactLayout && styles.tableFeltCompact,
          feltTheme && {
            backgroundColor: feltTheme.backgroundColor,
            borderColor: feltTheme.borderColor,
            borderWidth: 1.5,
          },
          webFeltTransition,
        ]}
      >
        <View style={[styles.topSeat, compactLayout && styles.topSeatCompact]}>
          <SeatBadge {...badgeProps(topSeat)} variant={compactLayout ? 'bar' : 'card'} />
        </View>
        <View style={styles.middleRow}>
          <View style={styles.sideSeat}>
            <SeatBadge {...badgeProps(leftSeat)} compact />
          </View>
          <TrickArea
            view={view}
            names={names}
            bombDeadlineEpochMs={settings.effects ? (state.bombWindow?.deadlineEpochMs ?? null) : null}
          />
          <View style={styles.sideSeat}>
            <SeatBadge {...badgeProps(rightSeat)} compact />
          </View>
        </View>
        {!compactLayout ? (
          <View style={styles.bottomSeat}>
            <SeatBadge {...badgeProps(you)} />
          </View>
        ) : null}
      </View>

      {compactLayout ? (
        <View style={styles.selfBar}>
          <SeatBadge {...badgeProps(you)} variant="bar" />
        </View>
      ) : null}

      {state.timer ? (
        <TurnTimerBar
          deadlineEpochMs={state.timer.deadlineEpochMs}
          totalMs={state.timer.remainingMs}
          label={timerLabel}
        />
      ) : null}

      <View style={styles.panel}>{renderActionPanel()}</View>

      <View style={styles.handArea}>
        <HandFan
          view={view}
          selectedIds={exchangeSelected}
          playableIds={playableIds}
          onCardPress={handleCardPress}
          exchangeMode={exchangeMode}
          slotLabels={slotLabels}
          cardSize={width < 380 ? 'sm' : 'md'}
          availableWidth={width}
          disabled={view.phase === 'ROUND_END' || view.phase === 'MATCH_END'}
        />
      </View>

      {/* 소원 선택 */}
      <WishModal visible={wishOpen && pendingPlay !== null} onSelect={handleWishSelect} onCancel={() => {
        setWishOpen(false);
        setPendingPlay(null);
      }} />

      {/* 용 트릭 양도 */}
      <DragonGiftModal
        visible={view.phase === 'DRAGON_GIFT' && view.legal.mustChooseDragonGift}
        opponents={opponentSeats}
        onSelect={(targetSeat) => appController.sendAction({ type: 'chooseDragonGift', targetSeat })}
      />

      {/* 라운드 종료 요약 */}
      <ModalSheet
        visible={view.phase === 'ROUND_END'}
        title={`라운드 ${view.roundNumber} 종료`}
        subtitle={roundResult?.doubleVictory ? '더블 승리! 같은 팀 1·2등 (카드 200점 고정 · 콜 보너스 별도)' : '점수 정산이 끝났습니다'}
        footer={
          <>
            <Button label="홈으로" variant="ghost" small onPress={() => appController.leaveRoom()} />
            <Button
              label={canAdvanceEarly ? '다음 라운드' : '방장이 시작합니다'}
              variant="gold"
              disabled={!canAdvanceEarly}
              style={styles.flex}
              onPress={() => appController.beginNextRound()}
            />
          </>
        }
      >
        {roundResult ? (
          <View style={styles.summaryBox}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>카드 점수</Text>
              <Text style={styles.summaryValue}>
                우리 {roundResult.cardPoints[ourTeam]} : {roundResult.cardPoints[theirTeam]} 상대
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>콜 보너스</Text>
              <Text style={styles.summaryValue}>
                우리 {roundResult.callPoints[ourTeam] >= 0 ? '+' : ''}
                {roundResult.callPoints[ourTeam]} : {roundResult.callPoints[theirTeam] >= 0 ? '+' : ''}
                {roundResult.callPoints[theirTeam]} 상대
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>라운드 변동</Text>
              <Text style={[styles.summaryValue, { color: colors.goldSoft, fontWeight: '900' }]}>
                우리 {roundResult.roundDelta[ourTeam] >= 0 ? '+' : ''}
                {roundResult.roundDelta[ourTeam]} : {roundResult.roundDelta[theirTeam] >= 0 ? '+' : ''}
                {roundResult.roundDelta[theirTeam]} 상대
              </Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>누적 점수</Text>
              <Text style={[styles.summaryValue, { fontWeight: '900' }]}>
                우리 {roundResult.scoresAfter[ourTeam]} : {roundResult.scoresAfter[theirTeam]} 상대 (목표 {view.targetScore})
              </Text>
            </View>

            {roundResult.callEvents.length > 0 ? (
              <View style={styles.callEvents}>
                {roundResult.callEvents.map((event) => (
                  <Text key={`${event.seat}-${event.kind}`} style={styles.callEventText}>
                    • {names[event.seat]}({seatRelationLabel(you, event.seat)}){' '}
                    {event.kind === 'GRAND' ? '🔥 라지티츄' : '★ 스몰티츄'} {event.success ? '성공' : '실패'}{' '}
                    {event.points > 0 ? `+${event.points}` : `${event.points}`}
                  </Text>
                ))}
              </View>
            ) : null}

            <Text style={styles.summarySmall}>
              아웃 순서: {roundResult.finishOrder.map((seat) => `${names[seat]}(${seatRelationLabel(you, seat)})`).join(' → ') || '—'}
            </Text>
            {roundResult.tailSeat !== null ? (
              <Text style={styles.summarySmall}>
                꼴찌 {names[roundResult.tailSeat]}: 남은 손패 {roundResult.tailHandPoints}점 →{' '}
                {teamRelation(you, roundResult.tailSeat) === 'opponent' ? '우리 팀' : '상대 팀'}, 모은 트릭{' '}
                {roundResult.tailTrickPoints}점 → 첫 아웃 팀
              </Text>
            ) : null}
            {playMode === 'network' ? (
              <Text style={styles.summarySmall}>잠시 후 자동으로 다음 라운드가 시작됩니다. (약 6초)</Text>
            ) : null}
          </View>
        ) : (
          <Text style={styles.summarySmall}>라운드 결과를 불러오는 중…</Text>
        )}
      </ModalSheet>

      {/* 매치 종료 결과 */}
      <ModalSheet
        visible={matchEndVisible}
        title="매치 종료"
        subtitle={playMode === 'offline' ? '오프라인 AI 연습 결과' : match.mode === 'ranked' ? '랭크전 정산' : '일반전 · 친선 방 결과'}
        footer={
          <Button
            label="로비로 돌아가기"
            variant="gold"
            style={styles.flex}
            onPress={() => appController.leaveRoom()}
          />
        }
      >
        <View style={styles.matchResultBox}>
          <Text style={[styles.outcomeText, { color: outcomeColor }]}>{outcome}</Text>
          <View style={styles.finalScoreRow}>
            <View style={styles.finalScoreCell}>
              <Text style={[styles.finalTeam, { color: colors.ally }]}>우리 팀</Text>
              <Text style={styles.finalScore}>{view.scores[ourTeam]}</Text>
            </View>
            <Text style={styles.finalColon}>:</Text>
            <View style={styles.finalScoreCell}>
              <Text style={[styles.finalTeam, { color: colors.rival }]}>상대 팀</Text>
              <Text style={styles.finalScore}>{view.scores[theirTeam]}</Text>
            </View>
          </View>
          <Text style={styles.targetNote}>목표 {view.targetScore}점 · 총 {view.roundNumber}라운드</Text>
          <View style={styles.mmrBox}>
            <Text style={styles.mmrLabel}>MMR</Text>
            <Text style={styles.mmrValue}>{mmrLine}</Text>
          </View>
          {finalize && finalize.ranked && finalize.mmr.length > 0 ? (
            <View style={styles.mmrTable}>
              {finalize.mmr.map((entry) => (
                <Text key={entry.seat} style={styles.mmrRowText}>
                  • {names[entry.seat]}({seatRelationLabel(you, entry.seat)}):{' '}
                  {entry.before !== null && entry.after !== null
                    ? `${entry.before} → ${entry.after} (${(entry.delta ?? 0) > 0 ? '+' : ''}${entry.delta ?? 0})`
                    : '변동 없음 (봇/비참가)'}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </ModalSheet>

      {/* 카드 교환 결과 — 누구에게 어떤 카드를 주고 받았는지 */}
      <ModalSheet
        visible={exchangeResultOpen && exchangeSummaryReady}
        title="카드 교환 완료"
        subtitle="누구에게 어떤 카드를 주고 받았는지 확인하세요"
        footer={
          <Button label="확인" variant="gold" style={styles.flex} onPress={() => setExchangeResultOpen(false)} />
        }
      >
        <View style={styles.exchangeResultBox}>
          <Text style={styles.exchangeResultHeading}>보낸 카드 {sentEntries.length}장</Text>
          <View style={styles.exchangeResultRow}>
            {sentEntries.map((entry) => (
              <View key={entry.slot} style={styles.exchangeResultItem}>
                <Text style={styles.exchangeResultDir}>{entry.dir}</Text>
                <Text style={styles.exchangeResultName} numberOfLines={1}>
                  {names[entry.seat]}
                </Text>
                <PlayingCard card={entry.card} width={46} />
              </View>
            ))}
          </View>
          <Text style={styles.exchangeResultHeading}>받은 카드 {receivedEntries.length}장</Text>
          <View style={styles.exchangeResultRow}>
            {receivedEntries.map((item) => (
              <View key={`${item.seat}-${item.card.id}`} style={styles.exchangeResultItem}>
                <Text style={styles.exchangeResultDir}>{seatRelationLabel(you, item.seat)}</Text>
                <Text style={styles.exchangeResultName} numberOfLines={1}>
                  {names[item.seat]}
                </Text>
                <PlayingCard card={item.card} width={46} />
              </View>
            ))}
          </View>
        </View>
      </ModalSheet>

      {/* 나가기 확인 */}
      <ModalSheet
        visible={leaveOpen}
        title={playMode === 'offline' ? '연습을 종료할까요?' : '게임에서 나갈까요?'}
        subtitle={
          playMode === 'offline'
            ? '오프라인 연습을 끝내고 홈으로 돌아갑니다.'
            : view.phase === 'ROUND_END' || view.phase === 'MATCH_END'
              ? '게임이 끝난 상태입니다. 로비로 돌아갑니다.'
              : '진행 중인 게임에서 나가면 탈주로 기록됩니다. 남은 자리는 AI 봇 대리로 게임을 마무리하며, 랭크전이면 탈주 페널티가 적용됩니다.'
        }
        dismissable
        onClose={() => setLeaveOpen(false)}
        footer={
          <>
            <Button label="계속하기" variant="secondary" style={styles.flex} onPress={() => setLeaveOpen(false)} />
            <Button
              label={playMode === 'offline' ? '연습 종료' : view.phase === 'ROUND_END' || view.phase === 'MATCH_END' ? '로비로' : '나가기 (탈주)'}
              variant="danger"
              style={styles.flex}
              onPress={() => {
                setLeaveOpen(false);
                appController.leaveRoom();
              }}
            />
          </>
        }
      >
        <Text style={styles.hintText}>
          {playMode === 'offline'
            ? '연습 기록은 랭크·전적에 반영되지 않습니다.'
            : '같은 기기(토큰)로 다시 접속하면 연결이 끊긴 경우에 한해 같은 좌석으로 복귀할 수 있습니다. 명시적으로 나가면 같은 좌석으로 돌아갈 수 없습니다.'}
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
  center: {
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  loadingTitle: {
    color: colors.text,
    fontSize: font.lg,
    fontWeight: '900',
    textAlign: 'center',
  },
  loadingDesc: {
    color: colors.textMuted,
    fontSize: font.sm,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  tableFelt: {
    flex: 1,
    backgroundColor: colors.felt,
    marginHorizontal: spacing.sm,
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    paddingVertical: spacing.xs,
    overflow: 'hidden',
  },
  tableFeltCompact: {
    paddingVertical: 3,
  },
  callStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.sm,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.gold,
    backgroundColor: colors.surfaceAlt,
  },
  callStripTitle: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  callStripChips: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    justifyContent: 'flex-end',
  },
  callStripChip: {
    borderWidth: 2,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  callStripChipText: {
    fontSize: font.xs,
    fontWeight: '900',
  },
  topSeat: {
    alignItems: 'center',
    paddingTop: spacing.xs,
  },
  topSeatCompact: {
    alignItems: 'center',
    paddingTop: 2,
    paddingHorizontal: spacing.xs,
  },
  middleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 0,
  },
  sideSeat: {
    justifyContent: 'center',
    paddingHorizontal: 2,
    flexShrink: 0,
  },
  bottomSeat: {
    alignItems: 'center',
    paddingBottom: spacing.xs,
  },
  selfBar: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
  },
  panel: {
    backgroundColor: colors.bgDeep,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
  panelBox: {
    gap: spacing.xs,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  exchangeHint: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
    textAlign: 'center',
  },
  exchangeLink: {
    alignSelf: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  exchangeLinkText: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '800',
  },
  exchangeResultBox: {
    gap: spacing.sm,
  },
  exchangeResultHeading: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
    textAlign: 'center',
  },
  exchangeResultRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  exchangeResultItem: {
    alignItems: 'center',
    gap: 3,
    minWidth: 72,
  },
  exchangeResultDir: {
    color: colors.accentSoft,
    fontSize: font.xxs,
    fontWeight: '900',
  },
  exchangeResultName: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
    maxWidth: 84,
  },
  callPromptBox: {
    borderWidth: 2,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
    gap: 2,
  },
  smallCallBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 2,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs + 2,
  },
  smallCallBarCompact: {
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  smallCallTitle: {
    fontSize: font.xs,
    fontWeight: '900',
  },
  smallCallDesc: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  promptTitle: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '900',
    textAlign: 'center',
  },
  promptDesc: {
    color: colors.textMuted,
    fontSize: font.xxs,
    textAlign: 'center',
  },
  waitTitle: {
    color: colors.text,
    fontSize: font.sm,
    fontWeight: '800',
    textAlign: 'center',
  },
  waitDesc: {
    color: colors.textMuted,
    fontSize: font.xxs,
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: 2,
  },
  actionBtn: {
    minWidth: 84,
  },
  flex: {
    flex: 1,
  },
  playHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    justifyContent: 'space-between',
  },
  turnText: {
    flex: 1,
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '800',
  },
  wishWarn: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '800',
    textAlign: 'center',
  },
  comboText: {
    color: colors.accentSoft,
    fontSize: font.xs,
    fontWeight: '900',
    textAlign: 'center',
  },
  preSelectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  preSelectTitle: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
  },
  preSelectNames: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  hintText: {
    color: colors.textDim,
    fontSize: font.xxs,
    textAlign: 'center',
    lineHeight: 15,
  },
  slotRow: {
    flexDirection: 'row',
    gap: 5,
  },
  slotChip: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 4,
    paddingVertical: 5,
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  slotChipActive: {
    borderColor: colors.gold,
    backgroundColor: colors.selfSurface,
  },
  slotChipFilled: {
    borderColor: colors.accent,
  },
  slotRole: {
    color: colors.textMuted,
    fontSize: font.xxs - 1,
    fontWeight: '700',
  },
  slotValue: {
    color: colors.goldSoft,
    fontSize: font.xs,
    fontWeight: '900',
  },
  slotValueEmpty: {
    color: colors.textDim,
    fontWeight: '600',
  },
  handArea: {
    backgroundColor: colors.bg,
  },
  summaryBox: {
    gap: spacing.xs + 2,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs + 2,
  },
  summaryLabel: {
    color: colors.textMuted,
    fontSize: font.xs,
    fontWeight: '700',
  },
  summaryValue: {
    color: colors.text,
    fontSize: font.xs,
    fontWeight: '800',
    textAlign: 'right',
    flexShrink: 1,
  },
  callEvents: {
    backgroundColor: colors.selfSurface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    gap: 2,
  },
  callEventText: {
    color: colors.goldSoft,
    fontSize: font.xxs,
    fontWeight: '700',
  },
  summarySmall: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
  matchResultBox: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  outcomeText: {
    fontSize: font.huge,
    fontWeight: '900',
    letterSpacing: 2,
  },
  finalScoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  finalScoreCell: {
    alignItems: 'center',
  },
  finalTeam: {
    fontSize: font.xs,
    fontWeight: '800',
  },
  finalScore: {
    color: colors.text,
    fontSize: font.xxl,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  finalColon: {
    color: colors.textDim,
    fontSize: font.xl,
    fontWeight: '900',
  },
  targetNote: {
    color: colors.textDim,
    fontSize: font.xxs,
  },
  mmrBox: {
    width: '100%',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
    alignItems: 'center',
    gap: 2,
  },
  mmrLabel: {
    color: colors.textMuted,
    fontSize: font.xxs,
    fontWeight: '800',
    letterSpacing: 1,
  },
  mmrValue: {
    color: colors.goldSoft,
    fontSize: font.sm,
    fontWeight: '900',
    textAlign: 'center',
  },
  mmrTable: {
    width: '100%',
    gap: 2,
  },
  mmrRowText: {
    color: colors.textMuted,
    fontSize: font.xxs,
    lineHeight: 16,
  },
});
