import { describe, expect, it } from 'vitest';

import { chooseBotAction, type NormalCard, type Seat } from '@trickfour/game-engine';

import type { ClientAction } from '../src/net/protocol';
import { OfflineMatch, applyEngineAction } from '../src/state/offlineMatch';

function humanActionFor(match: OfflineMatch): ClientAction | null {
  const action = chooseBotAction(match.peekState(), match.you);
  return action ? (action as ClientAction) : null;
}

/** 사람=봇 휴리스틱으로 두고 한 판을 끝까지 진행한다 (오프라인 연습의 전체 경로 검증) */
function playMatchToEnd(match: OfflineMatch, maxSteps = 20_000): number {
  let steps = 0;
  while (match.phase !== 'MATCH_END' && steps < maxSteps) {
    steps += 1;
    if (match.phase === 'ROUND_END') {
      const result = match.beginNextRound(1000 + steps);
      expect(result.ok).toBe(true);
      continue;
    }
    if (match.stepBot()) continue;
    if (match.needsHumanAction()) {
      const action = humanActionFor(match);
      expect(action).not.toBeNull();
      const result = match.applyHumanAction(action!);
      expect(result.ok).toBe(true);
      continue;
    }
    throw new Error(`진행할 수 없는 상태: ${match.phase}`);
  }
  return steps;
}

describe('OfflineMatch (오프라인 1인 + AI 3명)', () => {
  it('새 매치는 그랜드 콜 단계에서 8장씩 배분된 뷰를 준다', () => {
    const match = new OfflineMatch({ seed: 42, targetScore: 1000 });
    const view = match.view;
    expect(view.phase).toBe('GRAND_CALL');
    expect(view.you).toBe(0);
    expect(view.hand).toHaveLength(8);
    expect(view.handCounts).toEqual([8, 8, 8, 8]);
    expect(view.deckRemainingCount).toBe(24);
    expect(view.targetScore).toBe(1000);
    expect(view.legal.canCallGrand).toBe(true);
    expect(match.stateVersion).toBe(0);
    expect(match.needsHumanAction()).toBe(true);
    expect(match.id.startsWith('offline-')).toBe(true);
  });

  it('봇들은 그랜드 콜을 먼저 결정하지만 사람 결정 전에는 다음 단계로 넘어가지 않는다', () => {
    const match = new OfflineMatch({ seed: 7 });
    const acted = match.advanceBots();
    expect(acted).toBeGreaterThanOrEqual(1);
    expect(match.phase).toBe('GRAND_CALL');
    expect(match.view.grandDecided.slice(1)).toEqual([true, true, true]);
    expect(match.view.grandDecided[0]).toBe(false);
    expect(match.needsHumanAction()).toBe(true);
    expect(match.nextBotAction()).toBeNull();

    const result = match.applyHumanAction({ type: 'decideGrandCall', call: false });
    expect(result.ok).toBe(true);
    // 사람이 마지막 결정을 내리면 즉시 6장 추가 배분 → EXCHANGE
    expect(match.phase).toBe('EXCHANGE');
    expect(match.view.hand).toHaveLength(14);
    expect(match.view.deckRemainingCount).toBe(0);

    match.advanceBots();
    expect(match.phase).toBe('EXCHANGE');
    expect(match.view.exchangeSubmitted.slice(1)).toEqual([true, true, true]);
    expect(match.needsHumanAction()).toBe(true);
  });

  it('교환 검증: 중복·손에 없는 카드는 거부하고 상태 버전을 바꾸지 않는다', () => {
    const match = new OfflineMatch({ seed: 11 });
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();

    const hand = match.view.hand;
    expect(hand).toHaveLength(14);
    const versionBefore = match.stateVersion;

    const duplicate = match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[0]!.id, toPrevious: hand[1]!.id },
    });
    expect(duplicate).toMatchObject({ ok: false, code: 'INVALID_EXCHANGE' });

    // 손에 없는 카드 ID를 골라 검증한다
    const handIds = new Set(hand.map((card) => card.id));
    const missingId = ['SUN-14', 'MOON-14', 'STAR-14', 'CLOUD-14', 'DRAGON', 'DOG', 'PHOENIX', 'MAHJONG'].find(
      (id) => !handIds.has(id),
    )!;
    const missing = match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: missingId, toPartner: hand[0]!.id, toPrevious: hand[1]!.id },
    });
    expect(missing).toMatchObject({ ok: false, code: 'CARD_NOT_IN_HAND' });
    expect(match.stateVersion).toBe(versionBefore);

    const valid = match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    expect(valid.ok).toBe(true);
    expect(match.stateVersion).toBe(versionBefore + 1);

    match.advanceBots();
    // 교환 완료 → 별도 스몰티츄 대기 단계 없이 바로 PLAY로 진입한다
    expect(match.phase).toBe('PLAY');
    expect(match.view.hand).toHaveLength(14);
  });
  it('교환 직후 PLAY 진입 후 잘못된 플레이는 규칙 코드로 거부된다', () => {
    const match = new OfflineMatch({ seed: 21 });
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();
    const hand = match.view.hand;
    match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    match.advanceBots();
    expect(match.phase).toBe('PLAY');

    // 참새 보유자가 리드 — 사람(0)이 리드가 아니면 봇이 리드할 때까지 진행
    let guard = 0;
    while (match.phase === 'PLAY' && match.view.turnSeat !== 0 && guard < 50) {
      guard += 1;
      if (!match.stepBot()) break;
    }
    if (match.phase === 'PLAY' && match.view.turnSeat === 0) {
      const view = match.view;
      if (view.currentPlay === null) {
        // 리드 차례에는 패스 불가
        const passResult = match.applyHumanAction({ type: 'pass' });
        expect(passResult).toMatchObject({ ok: false, code: 'CANNOT_PASS_ON_LEAD' });
      }
      const version = match.stateVersion;
      const notInHand = match.applyHumanAction({ type: 'playCards', cardIds: ['NOT-A-CARD'] });
      expect(notInHand).toMatchObject({ ok: false, code: 'CARD_NOT_IN_HAND' });
      expect(match.stateVersion).toBe(version);

      // 서로 다른 랭크의 일반 카드 2장은 조합이 아니다
      const normals = view.hand.filter((card): card is NormalCard => card.kind === 'normal');
      const first = normals[0];
      const other = first ? normals.find((card) => card.rank !== first.rank) : undefined;
      if (first && other) {
        const invalidCombo = match.applyHumanAction({ type: 'playCards', cardIds: [first.id, other.id] });
        expect(invalidCombo).toMatchObject({ ok: false, code: 'INVALID_COMBO' });
      }
      const version2 = match.stateVersion;
      const legalAction = humanActionFor(match);
      if (legalAction) {
        const ok = match.applyHumanAction(legalAction);
        expect(ok.ok).toBe(true);
        expect(match.stateVersion).toBe(version2 + 1);
      }
    }
  });

  it('스몰티츄는 교환 직후 PLAY에서 첫 카드를 내기 전이면 내 차례가 아니어도 선언된다', () => {
    const match = new OfflineMatch({ seed: 21 });
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();
    const hand = match.view.hand;
    match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    // 아직 봇이 아무것도 하지 않은 직후 = 교환 완료 직후 PLAY(참새가 나오기 전)
    expect(match.phase).toBe('PLAY');
    expect(match.view.legal.canCallSmall).toBe(true);
    const declared = match.applyHumanAction({ type: 'decideSmallCall', call: true });
    expect(declared.ok).toBe(true);
    expect(match.view.smallCalls[0]).toBe(true);
    expect(match.view.legal.canCallSmall).toBe(false);
    // 한 번 선언하면 다시 선언할 수 없다
    expect(match.applyHumanAction({ type: 'decideSmallCall', call: true })).toMatchObject({
      ok: false,
      code: 'ALREADY_CALLED',
    });
  });

  it('같은 시드는 같은 배분과 같은 뷰를 만든다 (결정적)', () => {
    const a = new OfflineMatch({ seed: 99 });
    const b = new OfflineMatch({ seed: 99 });
    expect(a.view.hand.map((c) => c.id)).toEqual(b.view.hand.map((c) => c.id));
    a.advanceBots();
    b.advanceBots();
    a.applyHumanAction({ type: 'decideGrandCall', call: false });
    b.applyHumanAction({ type: 'decideGrandCall', call: false });
    a.advanceBots();
    b.advanceBots();
    expect(a.view.hand.map((c) => c.id)).toEqual(b.view.hand.map((c) => c.id));
    expect(a.view.grandCalls).toEqual(b.view.grandCalls);
  });

  it('시간 초과 기본 동작(applyTimeout)은 결정을 자동 진행하고, 사람 차례가 아니면 null', () => {
    const match = new OfflineMatch({ seed: 5 });
    // 이미 봇 결정 전이라도 사람은 그랜드 콜 미결정 → 타임아웃은 '안 함'
    const timeout = match.applyTimeout();
    expect(timeout).not.toBeNull();
    expect(timeout!.ok).toBe(true);
    expect(match.view.grandDecided[0]).toBe(true);
    expect(match.view.grandCalls[0]).toBe(false);

    match.advanceBots();
    expect(match.phase).toBe('EXCHANGE');
    const exchangeTimeout = match.applyTimeout();
    expect(exchangeTimeout?.ok).toBe(true);
    expect(match.view.exchangeSubmitted[0]).toBe(true);

    match.advanceBots();
    // 교환 완료 → 바로 PLAY (스몰티츄 일괄 결정 단계 없음)
    expect(match.phase).toBe('PLAY');
    // 봇 차례이고 사람이 결정할 것이 없으면 null
    if (match.view.turnSeat !== 0) {
      expect(match.needsHumanAction()).toBe(false);
      expect(match.applyTimeout()).toBeNull();
    }
  });

  it('봇 진행과 사람 입력으로 1000점 매치를 끝까지 완주한다', () => {
    const match = new OfflineMatch({ seed: 2026, targetScore: 1000 });
    const steps = playMatchToEnd(match);
    expect(steps).toBeGreaterThan(20);
    expect(match.phase).toBe('MATCH_END');
    const view = match.view;
    expect(view.status).toBe('MATCH_END');
    expect(view.matchWinner === 0 || view.matchWinner === 1).toBe(true);
    expect(Math.max(view.scores[0], view.scores[1])).toBeGreaterThanOrEqual(1000);
    expect(view.roundResult).not.toBeNull();
    expect(view.roundResult?.scoresAfter).toEqual(view.scores);
    expect(match.needsHumanAction()).toBe(false);
    expect(match.nextBotAction()).toBeNull();
    expect(match.stateVersion).toBeGreaterThan(50);
    // 매치 종료 후에는 다음 라운드를 시작할 수 없다
    expect(match.beginNextRound()).toMatchObject({ ok: false });
  });

  it('applyEngineAction: ROUND_END가 아니면 beginNextRound가 거부된다', () => {
    const match = new OfflineMatch({ seed: 3 });
    const state = match.peekState();
    expect(() => applyEngineAction(state, 0 as Seat, { type: 'beginNextRound' })).toThrow();
    const result = match.applyHumanAction({ type: 'beginNextRound' });
    expect(result).toMatchObject({ ok: false, code: 'NO_ROUND_TO_START' });
    // 실패한 액션은 상태 버전을 올리지 않는다
    expect(match.stateVersion).toBe(0);
  });

  it('사람 좌석을 바꿀 수 있다 (you=2)', () => {
    const match = new OfflineMatch({ seed: 31, you: 2 });
    expect(match.view.you).toBe(2);
    match.advanceBots();
    expect(match.view.grandDecided[2]).toBe(false);
    expect(match.view.grandDecided.filter((_, i) => i !== 2)).toEqual([true, true, true]);
    expect(match.applyHumanAction({ type: 'decideGrandCall', call: false }).ok).toBe(true);
    expect(match.phase).toBe('EXCHANGE');
    match.advanceBots();
    expect(match.view.exchangeSubmitted[2]).toBe(false);
    expect(match.view.exchangeSubmitted.filter((_, i) => i !== 2)).toEqual([true, true, true]);
  });
});
