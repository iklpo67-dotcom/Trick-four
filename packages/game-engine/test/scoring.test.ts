import { describe, expect, it } from 'vitest';
import { CARD_POINT_TOTAL, calculateRoundScore, cardPoints, cardsPoints, createDeck } from '../src';
import { C } from './helpers';

const noCalls = [false, false, false, false];

describe('calculateRoundScore — 일반 라운드 (3명 아웃)', () => {
  it('꼴찌 손패는 상대 팀으로, 꼴찌 트릭은 첫 아웃 플레이어의 팀으로 간다', () => {
    const result = calculateRoundScore({
      captured: [
        C('SUN-5', 'MOON-10', 'STAR-13', 'DRAGON'), // 50 (팀0)
        C('SUN-5', 'MOON-5', 'STAR-10'), // 20 (팀1)
        C('CLOUD-5', 'SUN-13', 'PHOENIX'), // -10 (팀0)
        C('MOON-13', 'STAR-5'), // 15 (팀1, 꼴찌)
      ],
      remainingHands: [[], [], [], C('CLOUD-10')], // 꼴찌 손패 10점
      finishOrder: [0, 1, 2],
      grandCalls: noCalls,
      smallCalls: noCalls,
    });

    expect(result.doubleVictory).toBe(false);
    expect(result.doubleVictoryTeam).toBeNull();
    expect(result.capturedPoints).toEqual([50, 20, -10, 15]);
    expect(result.firstOutSeat).toBe(0);
    expect(result.tailSeat).toBe(3);
    expect(result.tailHandPoints).toBe(10);
    expect(result.tailTrickPoints).toBe(15);

    // 팀0: 트릭 50 + (-10) + 꼴찌 트릭 15 + 꼴찌 손패 10 = 65
    // 팀1: 트릭 20
    expect(result.cardPoints).toEqual([65, 20]);
    expect(result.callPoints).toEqual([0, 0]);
    expect(result.roundDelta).toEqual([65, 20]);
    expect(result.callEvents).toEqual([]);
  });

  it('꼴찌가 첫 아웃 플레이어와 같은 팀이어도 규칙대로 이동한다', () => {
    // 첫 아웃 1(팀1), 꼴찌 0(팀0)
    const result = calculateRoundScore({
      captured: [C('SUN-10'), C('MOON-5'), C('STAR-5'), C('CLOUD-10')], // 10, 5, 5, 10
      remainingHands: [C('SUN-5'), [], [], []], // 꼴찌 0의 남은 손패 5
      finishOrder: [1, 2, 3],
      grandCalls: noCalls,
      smallCalls: noCalls,
    });
    expect(result.tailSeat).toBe(0);
    expect(result.firstOutSeat).toBe(1);
    expect(result.tailTrickPoints).toBe(10);
    expect(result.tailHandPoints).toBe(5);
    // 팀1(좌석1, 3): 5 + 10(좌석3 트릭) + 10(꼴찌 트릭 → 첫 아웃 팀1) + 5(꼴찌 손패 → 상대 팀1) = 30
    // 팀0(좌석2): 5
    expect(result.cardPoints).toEqual([5, 30]);
    expect(result.cardPoints[0] + result.cardPoints[1]).toBe(35); // 이 가상 카드들의 총점 35
  });

  it('실제 덱 56장 전체를 분배하면 팀 카드 점수 합계는 항상 100점이다', () => {
    const deck = createDeck();
    const captured = [
      deck.slice(0, 25),
      deck.slice(25, 45),
      deck.slice(45, 52),
      deck.slice(52, 54),
    ];
    const remainingHands = [[], [], [], deck.slice(54, 56)];
    const result = calculateRoundScore({
      captured,
      remainingHands,
      finishOrder: [0, 1, 2],
      grandCalls: noCalls,
      smallCalls: noCalls,
    });
    expect(cardPoints(deck[4]!)).toBeDefined();
    expect(cardsPoints(deck)).toBe(CARD_POINT_TOTAL);
    expect(result.cardPoints[0] + result.cardPoints[1]).toBe(100);
    expect(result.roundDelta[0] + result.roundDelta[1]).toBe(100);
  });
});

describe('calculateRoundScore — 더블 승리 (같은 팀 1·2등)', () => {
  it('카드 점수는 무시하고 승리 팀에 200점 고정', () => {
    const result = calculateRoundScore({
      captured: [C('DRAGON'), C('PHOENIX'), C('SUN-10'), C('MOON-10')],
      remainingHands: [C('SUN-5'), C('MOON-5'), C('STAR-5'), C('CLOUD-5')],
      finishOrder: [1, 3],
      grandCalls: noCalls,
      smallCalls: noCalls,
    });
    expect(result.doubleVictory).toBe(true);
    expect(result.doubleVictoryTeam).toBe(1);
    expect(result.cardPoints).toEqual([0, 200]);
    expect(result.tailSeat).toBeNull();
    expect(result.tailHandPoints).toBe(0);
    expect(result.tailTrickPoints).toBe(0);
    expect(result.roundDelta).toEqual([0, 200]);
  });
});

describe('calculateRoundScore — 콜 보너스 (그랜드 ±200 / 스몰 ±100)', () => {
  it('콜한 본인이 첫 아웃이면 성공, 아니면 실패 — 파트너 승리도 소용없다', () => {
    const captured = [
      C('SUN-10'), // 10 (팀0)
      C('MOON-10'), // 10 (팀1)
      C('STAR-10'), // 10 (팀0)
      C('CLOUD-5'), // 꼴찌 팀1 트릭 5
    ];
    const result = calculateRoundScore({
      captured,
      remainingHands: [[], [], [], C('SUN-5')], // 꼴찌 손패 5
      finishOrder: [0, 2, 1], // 팀0이 1·2등? 0,2 → 더블 승리! (의도와 다르므로 아래 테스트 분리)
      grandCalls: [true, false, true, false],
      smallCalls: [false, true, false, true],
    });
    // finishOrder [0,2,...] 는 같은 팀 1·2등 → 더블 승리 (카드 200, 팀0)
    expect(result.doubleVictory).toBe(true);
    expect(result.cardPoints).toEqual([200, 0]);
    // seat0 그랜드 성공 +200 (팀0), seat2 그랜드 실패 -200 (팀0) → 상쇄
    // seat1 스몰 실패 -100 (팀1), seat3 스몰 실패 -100 (팀1)
    expect(result.callEvents).toEqual([
      { seat: 0, kind: 'GRAND', success: true, points: 200 },
      { seat: 1, kind: 'SMALL', success: false, points: -100 },
      { seat: 2, kind: 'GRAND', success: false, points: -200 },
      { seat: 3, kind: 'SMALL', success: false, points: -100 },
    ]);
    expect(result.callPoints).toEqual([0, -200]);
    expect(result.roundDelta).toEqual([200, -200]);
  });

  it('일반 라운드에서 콜 성공/실패가 팀 점수에 더해진다', () => {
    const result = calculateRoundScore({
      captured: [
        C('SUN-10'), // 팀0
        C('MOON-10'), // 팀1
        C('STAR-10'), // 팀0
        C('CLOUD-5'), // 꼴찌(팀1) 트릭
      ],
      remainingHands: [[], [], [], C('SUN-5')], // 꼴찌(팀1) 손패
      finishOrder: [0, 1, 2], // 1등 0(팀0), 2등 1(팀1), 3등 2(팀0), 꼴찌 3(팀1)
      grandCalls: [true, false, false, false], // seat0 그랜드
      smallCalls: [false, true, false, false], // seat1 스몰
    });
    // 카드: 팀0 = 10 + 10 + 꼴찌 트릭 5 + 꼴찌 손패 5 = 30, 팀1 = 10
    expect(result.cardPoints).toEqual([30, 10]);
    // seat0 그랜드 성공 +200(팀0), seat1 스몰 실패 -100(팀1)
    expect(result.callPoints).toEqual([200, -100]);
    expect(result.roundDelta).toEqual([230, -90]);
    expect(result.callEvents).toEqual([
      { seat: 0, kind: 'GRAND', success: true, points: 200 },
      { seat: 1, kind: 'SMALL', success: false, points: -100 },
    ]);
  });

  it('그랜드 콜과 스몰 콜이 같은 좌석에 둘 다 표시돼도 그랜드만 적용한다', () => {
    const result = calculateRoundScore({
      captured: [C('SUN-10'), C('MOON-10'), C('STAR-10'), C('CLOUD-10')],
      remainingHands: [[], [], [], []],
      finishOrder: [3, 1, 2],
      grandCalls: [false, false, false, true],
      smallCalls: [false, false, false, true],
    });
    expect(result.callEvents).toEqual([{ seat: 3, kind: 'GRAND', success: true, points: 200 }]);
    expect(result.callPoints).toEqual([0, 200]);
  });
});
