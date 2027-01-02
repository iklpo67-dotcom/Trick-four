/**
 * UI 컴포넌트 렌더 스모크 테스트 (react-dom/server + react-native-web)
 * - 브라우저 없이도 핵심 컴포넌트가 런타임 예외 없이 HTML 문자열을 만드는지 확인한다.
 * - 문양/특수패 라벨(접근성 라벨 포함)과 점수 표시가 실제로 렌더되는지 검증한다.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { createMatch, getPlayerView, makeNormalCard, makeSpecialCard, type PlayerView } from '@trickfour/game-engine';

import { HandFan } from '../src/components/HandFan';
import { PlayingCard } from '../src/components/PlayingCard';
import { RuleSummaryCard, RuleSummaryList } from '../src/components/RuleSummary';
import { ScoreHeader } from '../src/components/ScoreHeader';
import { SeatBadge } from '../src/components/SeatBadge';
import { TrickArea } from '../src/components/TrickArea';
import { TurnTimerBar } from '../src/components/TurnTimerBar';
import type { ClientAction } from '../src/net/protocol';
import { getViewLegalPlays, playableCardIds } from '../src/state/legal';
import { OfflineMatch } from '../src/state/offlineMatch';

describe('PlayingCard 렌더 스모크', () => {
  it('일반 카드(해 5): 랭크·문양 기호·점수 칩과 접근성 라벨을 렌더한다', () => {
    const html = renderToStaticMarkup(<PlayingCard card={makeNormalCard('SUN', 5)} />);
    expect(html).toContain('해 5 (+5점)');
    expect(html).toContain('☀');
    expect(html).toContain('+5');
    expect(html).toContain('5');
  });

  it('특수패 4종은 각각의 아이콘·라벨·점수를 렌더한다', () => {
    const dragon = renderToStaticMarkup(<PlayingCard card={makeSpecialCard('DRAGON')} size="lg" />);
    expect(dragon).toContain('용 (+25점)');
    expect(dragon).toContain('🐉');
    expect(dragon).toContain('+25');

    const phoenix = renderToStaticMarkup(<PlayingCard card={makeSpecialCard('PHOENIX')} size="lg" />);
    expect(phoenix).toContain('봉황 (-25점)');
    expect(phoenix).toContain('-25');

    const mahjong = renderToStaticMarkup(<PlayingCard card={makeSpecialCard('MAHJONG')} />);
    expect(mahjong).toContain('참새(마작)');
    expect(mahjong).toContain('🐦');

    const dog = renderToStaticMarkup(<PlayingCard card={makeSpecialCard('DOG')} />);
    expect(dog).toContain('개');
    expect(dog).toContain('🐕');
  });

  it('뒷면·선택·낼 수 있음 상태가 라벨에 반영된다', () => {
    expect(renderToStaticMarkup(<PlayingCard faceDown />)).toContain('카드 뒷면');
    const selected = renderToStaticMarkup(<PlayingCard card={makeNormalCard('MOON', 14)} selected playable />);
    expect(selected).toContain('달 A'); // A는 점수 0이라 점수 괄호가 붙지 않는다
    expect(selected).toContain('낼 수 있음');
    expect(selected).toContain('선택됨');
  });
});

describe('HandFan · SeatBadge · TurnTimerBar · ScoreHeader 렌더 스모크', () => {
  it('HandFan은 손패 카드 수만큼 카드를 렌더하고 선택 카드에 슬롯 라벨을 붙인다', () => {
    const view = getPlayerView(createMatch({ seed: 3 }), 0);
    const first = view.hand[0]!;
    const html = renderToStaticMarkup(
      <HandFan
        view={view}
        selectedIds={[first.id]}
        playableIds={new Set([first.id])}
        onCardPress={() => undefined}
        slotLabels={{ [first.id]: '왼쪽' }}
      />,
    );
    expect((html.match(/aria-label="/g) ?? []).length).toBe(view.hand.length);
    expect(html).toContain('선택됨');
    expect(html).toContain('왼쪽');
  });

  it('WAITING 상태에서도 카드를 미리 고를 수 있고, 미리 선택한 카드는 선명하게(활성) 렌더된다', () => {
    const base = getPlayerView(createMatch({ seed: 3 }), 0);
    const waitingView: PlayerView = {
      ...base,
      phase: 'PLAY',
      status: 'WAITING',
      legal: { ...base.legal, isYourTurn: false, canPass: false },
    };
    const first = waitingView.hand[0]!;
    const html = renderToStaticMarkup(
      <HandFan
        view={waitingView}
        selectedIds={[first.id]}
        playableIds={new Set()}
        onCardPress={() => undefined}
      />,
    );
    const buttons = html
      .split('<button')
      .slice(1)
      .map((chunk) => chunk.slice(0, chunk.indexOf('>')));
    // 대기 중에는 낼 수 있는 카드가 없어도 모든 손패 카드를 눌러 미리 고를 수 있다
    expect(buttons.length).toBe(waitingView.hand.length);
    for (const button of buttons) expect(button).not.toContain('disabled');
    // 미리 고른 카드는 선택됨 표시 + 금색 테두리 + opacity 1 (흐려지지 않음)
    const selectedButton = buttons.find((button) => button.includes('선택됨'));
    expect(selectedButton).toBeDefined();
    expect(selectedButton).toContain('opacity:1');
    expect(selectedButton).toContain('border-top-width:3px');
    // 아직 고르지 않은 카드는 opacity 0.78로 덜 밝게 표시된다
    expect(html).toContain('opacity:0.78');

    // PLAY 단계가 아니면(라지티츄 결정 등) 손패 카드는 비활성 상태로 남는다
    const nonPlay = getPlayerView(createMatch({ seed: 3 }), 0);
    const locked = renderToStaticMarkup(
      <HandFan view={nonPlay} selectedIds={[]} playableIds={new Set()} onCardPress={() => undefined} />,
    );
    expect(locked).toContain('aria-disabled="true"');
  });

  it('SeatBadge는 관계·카드 수·콜·봇 대리·차례 배지를 보여준다', () => {
    const html = renderToStaticMarkup(
      <SeatBadge
        seat={2}
        nickname="AI 별"
        relation="partner"
        handCount={8}
        isTurn
        isBot
        botControlled
        call="GRAND"
        isDealer
      />,
    );
    expect(html).toContain('팀원');
    expect(html).toContain('AI 별');
    expect(html).toContain('패 8');
    expect(html).toContain('차례');
    expect(html).toContain('🔥 라지티츄');
    expect(html).toContain('라지티츄 선언');
    expect(html).toContain('border-top-width:3px'); // 콜 선언 좌석은 굵은 강조 테두리
    expect(html).toContain('AI');
    expect(html).toContain('딜러');
    // 봇 좌석은 isBot이므로 사람 전용 '봇 대리' 배지는 붙지 않는다
    expect(html).not.toContain('봇 대리');

    const human = renderToStaticMarkup(
      <SeatBadge seat={1} nickname="길현" relation="opponent" handCount={0} isTurn={false} connected={false} botControlled abandoned finished />,
    );
    expect(human).toContain('상대');
    expect(human).toContain('연결 끊김');
    expect(human).toContain('봇 대리');
    expect(human).toContain('탈주');
    expect(human).toContain('아웃');

    // 스몰티츄 선언 좌석: 스카이 계열 강조 테두리(3px)·배경 + 큰 ★ 스몰티츄 배지
    const small = renderToStaticMarkup(
      <SeatBadge seat={1} nickname="AI 달" relation="opponent" handCount={14} isTurn={false} isBot call="SMALL" compact />,
    );
    expect(small).toContain('★ 스몰티츄');
    expect(small).toContain('스몰티츄 선언');
    expect(small).toContain('border-top-width:3px');
    expect(small).toContain('background-color:rgba(10,53,80,1.00)');
    expect(small).toContain('border-top-color:rgba(56,189,248,1.00)');
    expect(small).not.toContain('그랜드');
    expect(small).not.toContain('스몰 콜');
  });

  it('SeatBadge 한 줄 가로형(bar)은 이름·패 수·콜 칩을 한 줄에 유지하고 콜 강조(3px 테두리)를 지킨다', () => {
    const bar = renderToStaticMarkup(
      <SeatBadge seat={0} nickname="길현" relation="self" handCount={14} isTurn call="SMALL" isDealer variant="bar" />,
    );
    expect(bar).toContain('나');
    expect(bar).toContain('길현');
    expect(bar).toContain('패 14');
    expect(bar).toContain('차례');
    expect(bar).toContain('딜러');
    expect(bar).toContain('★ 스몰티츄');
    expect(bar).toContain('스몰티츄 선언');
    expect(bar).toContain('border-top-width:3px');
    expect(bar).toContain('background-color:rgba(10,53,80,1.00)');
    expect(bar).toContain('border-top-color:rgba(56,189,248,1.00)');
    // 카드형의 세로 액션(배지가 위/아래로 쌓이는 배너 블록)이 아니라 콜 칩이 inline으로 붙는다
    expect(bar).not.toContain('border-top-width:3px;padding');

    const plain = renderToStaticMarkup(
      <SeatBadge seat={0} nickname="길현" relation="self" handCount={8} isTurn={false} variant="bar" />,
    );
    expect(plain).toContain('길현');
    expect(plain).toContain('패 8');
    expect(plain).not.toContain('스몰티츄');
    expect(plain).not.toContain('라지티츄');
  });

  it('TurnTimerBar는 라벨과 남은 시간을 렌더한다', () => {
    const html = renderToStaticMarkup(
      <TurnTimerBar deadlineEpochMs={Date.now() + 30_000} totalMs={30_000} label="내 턴 제한 시간" />,
    );
    expect(html).toContain('내 턴 제한 시간');
    expect(html).toMatch(/0:(29|30)/);
  });

  it('ScoreHeader는 우리/상대 팀 점수와 라운드·목표 점수를 보여준다 (시청자 기준 팀)', () => {
    const view = getPlayerView(createMatch({ seed: 3 }), 2);
    const html = renderToStaticMarkup(
      <ScoreHeader view={view} title="랭크전" onLeave={() => undefined} connectionLabel="온라인" connectionTone="ok" />,
    );
    expect(html).toContain('랭크전');
    expect(html).toContain('라운드 1');
    expect(html).toContain('목표 1000점');
    expect(html).toContain('우리 팀');
    expect(html).toContain('상대 팀');
    expect(html).toContain('온라인');
    expect(html).toContain('나가기');
  });
});

describe('TrickArea 렌더 스모크', () => {
  it('트릭이 비었을 때 안내 문구를 렌더한다', () => {
    const view = getPlayerView(createMatch({ seed: 3 }), 0);
    const names = { 0: '나', 1: 'AI 달', 2: 'AI 별', 3: 'AI 구름' } as const;
    const html = renderToStaticMarkup(<TrickArea view={view} names={names} />);
    expect(html).toContain('아직 낸 카드가 없습니다');
  });

  it('실제 진행 중 뷰에서 제출된 카드·족보 라벨·폭탄 기회 배지를 렌더한다', () => {
    const match = new OfflineMatch({ seed: 77 });
    match.advanceBots();
    match.applyHumanAction({ type: 'decideGrandCall', call: false });
    match.advanceBots();
    const hand = match.view.hand;
    match.applyHumanAction({
      type: 'submitExchange',
      pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
    });
    // PLAY 단계에서 트릭에 카드가 쌓일 때까지 진행
    let guard = 0;
    while (guard < 200) {
      guard += 1;
      if (match.phase === 'PLAY' && match.view.trickPlays.length > 0) break;
      if (match.stepBot()) continue;
      if (match.needsHumanAction()) {
        const view = match.view;
        const legal = getViewLegalPlays(view);
        const play = legal[0];
        if (play) {
          const action: ClientAction = { type: 'playCards', cardIds: play.cardIds, ...(play.canDeclareWish ? { wish: 14 } : {}) };
          match.applyHumanAction(action);
        } else {
          match.applyHumanAction({ type: 'pass' });
        }
        continue;
      }
      break;
    }
    expect(match.phase).toBe('PLAY');
    const view = match.view;
    expect(view.trickPlays.length).toBeGreaterThan(0);
    const names = { 0: '나', 1: 'AI 달', 2: 'AI 별', 3: 'AI 구름' } as const;
    const html = renderToStaticMarkup(
      <TrickArea view={view} names={names} bombDeadlineEpochMs={Date.now() + 2000} />,
    );
    const combo = view.trickPlays[view.trickPlays.length - 1]!.combo;
    expect(combo.cards.length).toBeGreaterThan(0);
    expect(html).toContain('폭탄 기회');
    expect(html).toMatch(/싱글|페어|트리플|풀하우스|연속 페어|스트레이트|개|폭탄/);
    expect(html).toMatch(/나|AI 달|AI 별|AI 구름/);
    // 아직 쓰지 않은 변수 경고 방지용 (playableCardIds도 뷰 렌더 경로에서 사용됨을 확인)
    expect(playableCardIds(getViewLegalPlays(view))).toBeInstanceOf(Set);
  });
});

describe('RuleSummary 렌더 스모크', () => {
  it('RuleSummaryList는 라지티츄·스몰티츄 콜 · 특수패 4종 · 폭탄 · 원투를 렌더한다', () => {
    const html = renderToStaticMarkup(<RuleSummaryList />);
    expect(html).toContain('라지티츄');
    expect(html).toContain('스몰티츄');
    expect(html).toContain('참새');
    expect(html).toContain('봉황');
    expect(html).toContain('포카드');
    expect(html).toContain('원투');
  });

  it('RuleSummaryCard는 기본 접힘 상태로 제목·키워드만 보여 준다', () => {
    const html = renderToStaticMarkup(<RuleSummaryCard />);
    expect(html).toContain('30초 퀵 가이드');
    expect(html).toContain('펼치기');
    expect(html).not.toContain('🎴 구성 · 목표');
    expect(html).not.toContain('라지티츄:');
  });
});
