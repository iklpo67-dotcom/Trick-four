import { describe, expect, it } from 'vitest';
import {
  type Combo,
  bombStrength,
  canBeat,
  canFulfillWish,
  comboContainsNaturalRank,
  detectCombo,
  evaluatePlay,
} from '../src';
import { C } from './helpers';

function combo(...ids: string[]): Combo {
  const result = detectCombo(C(...ids));
  if (!result.ok) throw new Error(`${ids.join(', ')} 판정 실패: ${result.code} ${result.message}`);
  return result.combo;
}

function detectError(...ids: string[]): { code: string; message: string } {
  const result = detectCombo(C(...ids));
  if (result.ok) throw new Error(`${ids.join(', ')} 는 오류여야 하는데 ${result.combo.type} 로 판정됨`);
  return { code: result.code, message: result.message };
}

function expectPlay(ids: string[], top: Combo | null): Combo {
  const result = evaluatePlay(C(...ids), top);
  if (!result.ok) throw new Error(`${ids.join(', ')} 플레이 실패: ${result.code} ${result.message}`);
  return result.combo;
}

function playError(ids: string[], top: Combo | null): string {
  const result = evaluatePlay(C(...ids), top);
  if (result.ok) throw new Error(`${ids.join(', ')} 는 오류여야 하는데 ${result.combo.type} 로 통과됨`);
  return result.code;
}

describe('단일 카드(SINGLE)와 봉황/용/개', () => {
  it('기본 서열: 마작(1) < 2 < … < A(14) < 용(15)', () => {
    expect(combo('MAHJONG')).toMatchObject({ type: 'SINGLE', rank: 1, containsMahjong: true });
    expect(combo('SUN-2').rank).toBe(2);
    expect(combo('SUN-14').rank).toBe(14);
    expect(combo('DRAGON')).toMatchObject({ type: 'SINGLE', rank: 15, containsDragon: true });
  });

  it('개(DOG)는 단일 리드 전용 카드로 판정되고, 다른 카드와 조합할 수 없다', () => {
    expect(combo('DOG')).toMatchObject({ type: 'DOG', isBomb: false, containsDog: true });
    expect(detectError('DOG', 'SUN-3').code).toBe('DOG_IN_COMBO');
    expect(playError(['DOG'], combo('SUN-3'))).toBe('DOG_REQUIRES_LEAD');
    expect(expectPlay(['DOG'], null).type).toBe('DOG');
  });

  it('봉황 단일 카드: 리드 시 1.5, 올라탈 때는 직전 카드 + 0.5', () => {
    expect(combo('PHOENIX')).toMatchObject({ type: 'SINGLE', rank: 1.5, containsPhoenix: true });
    expect(expectPlay(['PHOENIX'], null).rank).toBe(1.5);
    expect(expectPlay(['PHOENIX'], combo('MOON-8')).rank).toBe(8.5);
  });

  it('2는 봉황(리드 1.5)을 이긴다', () => {
    const phoenixLed = expectPlay(['PHOENIX'], null);
    expect(expectPlay(['SUN-2'], phoenixLed).rank).toBe(2);
  });

  it('봉황은 8 위에서 8.5가 되어 8에는 이기고 9에는 진다', () => {
    const phoenixOn8 = expectPlay(['PHOENIX'], combo('MOON-8'));
    expect(phoenixOn8.rank).toBe(8.5);
    expect(phoenixOn8.phoenixAs).toBe(8.5);
    expect(playError(['STAR-8'], phoenixOn8)).toBe('DOES_NOT_BEAT');
    expect(expectPlay(['STAR-9'], phoenixOn8).rank).toBe(9);
  });

  it('봉황은 A도 이기지만(14.5) 용은 이기지 못한다', () => {
    const phoenixOnAce = expectPlay(['PHOENIX'], combo('SUN-14'));
    expect(phoenixOnAce.rank).toBe(14.5);
    expect(playError(['SUN-14'], phoenixOnAce)).toBe('DOES_NOT_BEAT');
    expect(playError(['PHOENIX'], combo('DRAGON'))).toBe('PHOENIX_CANNOT_BEAT_DRAGON');
    expect(playError(['SUN-14'], combo('DRAGON'))).toBe('DOES_NOT_BEAT');
    expect(expectPlay(['DRAGON'], combo('SUN-14')).rank).toBe(15);
    expect(expectPlay(['DRAGON'], phoenixOnAce).rank).toBe(15);
  });

  it('용은 단일 카드로만 낼 수 있다', () => {
    expect(detectError('DRAGON', 'SUN-5').code).toBe('DRAGON_IN_COMBO');
  });
});

describe('페어/트리플', () => {
  it('같은 랭크 2장은 페어, 1장 + 봉황도 페어', () => {
    expect(combo('SUN-8', 'MOON-8')).toMatchObject({ type: 'PAIR', rank: 8 });
    expect(combo('SUN-8', 'PHOENIX')).toMatchObject({ type: 'PAIR', rank: 8, phoenixAs: 8 });
    expect(detectError('SUN-8', 'MOON-9').code).toBe('INVALID_COMBO');
    expect(detectError('MAHJONG', 'PHOENIX').code).toBe('MAHJONG_IN_COMBO');
    expect(detectError('MAHJONG', 'SUN-8').code).toBe('MAHJONG_IN_COMBO');
  });

  it('페어 비교: 더 높은 랭크만 이긴다', () => {
    const pair8 = combo('SUN-8', 'MOON-8');
    expect(playError(['SUN-8', 'STAR-8'], pair8)).toBe('DOES_NOT_BEAT');
    expect(expectPlay(['SUN-9', 'MOON-9'], pair8).rank).toBe(9);
    expect(expectPlay(['SUN-14', 'PHOENIX'], pair8).rank).toBe(14);
  });

  it('트리플: 3장 또는 2장 + 봉황', () => {
    expect(combo('SUN-8', 'MOON-8', 'STAR-8')).toMatchObject({ type: 'TRIPLE', rank: 8 });
    expect(combo('SUN-8', 'MOON-8', 'PHOENIX')).toMatchObject({ type: 'TRIPLE', rank: 8, phoenixAs: 8 });
    expect(detectError('SUN-8', 'MOON-8', 'STAR-9').code).toBe('INVALID_COMBO');
    expect(detectError('MAHJONG', 'SUN-8', 'MOON-8').code).toBe('MAHJONG_IN_COMBO');
    const top = combo('SUN-8', 'MOON-8', 'STAR-8');
    expect(playError(['SUN-8', 'MOON-8', 'STAR-8'], top)).toBe('DOES_NOT_BEAT');
    expect(expectPlay(['SUN-9', 'MOON-9', 'PHOENIX'], top).rank).toBe(9);
  });
});

describe('풀하우스(FULL_HOUSE)', () => {
  it('트리플 + 페어, 비교는 트리플 랭크만 본다', () => {
    expect(combo('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-9', 'SUN-9')).toMatchObject({
      type: 'FULL_HOUSE',
      rank: 5,
      pairRank: 9,
    });
    const fh5 = combo('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-9', 'SUN-9');
    const fh6lowPair = combo('SUN-6', 'MOON-6', 'STAR-6', 'CLOUD-2', 'SUN-2');
    expect(expectPlay(['SUN-6', 'MOON-6', 'STAR-6', 'CLOUD-2', 'SUN-2'], fh5).rank).toBe(6);
    expect(playError(['SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-14', 'SUN-14'], fh5)).toBe('DOES_NOT_BEAT');
    expect(expectPlay(['SUN-13', 'MOON-13', 'STAR-13', 'CLOUD-2', 'MOON-2'], fh6lowPair).rank).toBe(13);
  });

  it('봉황으로 트리플 또는 페어를 완성할 수 있다', () => {
    // 5,5,5 + 9 + 봉황 → 트리플 5, 페어 9
    expect(combo('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-9', 'PHOENIX')).toMatchObject({
      type: 'FULL_HOUSE',
      rank: 5,
      pairRank: 9,
      phoenixAs: 9,
    });
    // 5,5 + 9,9 + 봉황 → 두 해석 모두 가능하므로 더 강한 쪽(트리플 9, 페어 5)으로 확정
    expect(combo('SUN-5', 'MOON-5', 'STAR-9', 'CLOUD-9', 'PHOENIX')).toMatchObject({
      type: 'FULL_HOUSE',
      rank: 9,
      pairRank: 5,
      phoenixAs: 9,
    });
  });

  it('2+2+봉황은 더 높은 랭크를 트리플로 해석한다(가장 강한 해석)', () => {
    expect(combo('SUN-8', 'MOON-8', 'STAR-9', 'CLOUD-9', 'PHOENIX')).toMatchObject({
      type: 'FULL_HOUSE',
      rank: 9,
      pairRank: 8,
      phoenixAs: 9,
    });
  });

  it('마작이 낀 풀하우스, 봉황을 낀 포카드성 조합은 무효', () => {
    expect(detectError('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-9', 'MAHJONG').code).toBe('INVALID_COMBO');
    expect(detectError('SUN-3', 'MOON-3', 'STAR-3', 'CLOUD-3', 'PHOENIX').code).toBe('PHOENIX_IN_BOMB');
  });
});

describe('연속 페어/계단(PAIR_SEQUENCE)', () => {
  it('2쌍 이상 연속된 랭크만 유효하다', () => {
    expect(combo('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-6')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 6,
      cardCount: 4,
    });
    expect(combo('SUN-9', 'MOON-9', 'STAR-10', 'CLOUD-10', 'SUN-11', 'MOON-11')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 11,
      cardCount: 6,
    });
    expect(combo('SUN-2', 'MOON-2', 'STAR-3', 'CLOUD-3')).toMatchObject({ type: 'PAIR_SEQUENCE', rank: 3 });
    expect(combo('SUN-13', 'MOON-13', 'STAR-14', 'CLOUD-14')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 14,
    });
    expect(detectError('SUN-5', 'MOON-5', 'STAR-7', 'CLOUD-7').code).toBe('INVALID_COMBO');
  });

  it('길이(쌍 수)가 같아야 이기고, 최고 랭크로 비교한다', () => {
    const ps5566 = combo('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-6');
    expect(expectPlay(['SUN-6', 'MOON-6', 'STAR-7', 'CLOUD-7'], ps5566).rank).toBe(7);
    expect(playError(['SUN-4', 'MOON-4', 'STAR-5', 'CLOUD-5'], ps5566)).toBe('DOES_NOT_BEAT');
    expect(playError(['SUN-4', 'MOON-4'], ps5566)).toBe('TYPE_MISMATCH');
    const ps3 = combo('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-6', 'SUN-7', 'MOON-7');
    expect(playError(['SUN-7', 'MOON-7', 'STAR-8', 'CLOUD-8'], ps3)).toBe('LENGTH_MISMATCH');
    expect(expectPlay(['SUN-7', 'MOON-7', 'STAR-8', 'CLOUD-8', 'SUN-9', 'MOON-9'], ps3).rank).toBe(9);
  });

  it('봉황은 계단에서 빠진 페어 한 장을 채운다', () => {
    expect(combo('SUN-5', 'MOON-5', 'STAR-6', 'PHOENIX')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 6,
      phoenixAs: 6,
    });
    expect(combo('SUN-5', 'STAR-6', 'CLOUD-6', 'PHOENIX')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 6,
      phoenixAs: 5,
    });
    expect(combo('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-6', 'SUN-7', 'PHOENIX')).toMatchObject({
      type: 'PAIR_SEQUENCE',
      rank: 7,
      phoenixAs: 7,
    });
    // 봉황이 2장을 채워야 하는 경우는 무효
    expect(detectError('SUN-5', 'MOON-5', 'STAR-7', 'PHOENIX').code).toBe('INVALID_COMBO');
  });

  it('마작은 계단에 쓸 수 없다', () => {
    expect(detectError('MAHJONG', 'SUN-2', 'MOON-2', 'STAR-3', 'CLOUD-3').code).toBe('INVALID_COMBO');
  });
});

describe('스트레이트(STRAIGHT)와 스트레이트 플러시 폭탄', () => {
  it('5장 이상 연속 랭크가 스트레이트다', () => {
    expect(combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8')).toMatchObject({
      type: 'STRAIGHT',
      rank: 8,
      cardCount: 5,
    });
    const st5 = combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8');
    expect(playError(['SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7'], st5)).toBe('INVALID_COMBO'); // 4장 스트레이트 불가
  });

  it('스트레이트 비교: 길이 동일 + 최고 랭크', () => {
    const st5 = combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8');
    expect(expectPlay(['SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'SUN-9'], st5).rank).toBe(9);
    const st6 = combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8', 'MOON-9');
    expect(playError(['SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'SUN-9'], st6)).toBe('LENGTH_MISMATCH');
    expect(playError(['SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8'], st5)).toBe('DOES_NOT_BEAT');
  });

  it('10-J-Q-K-A는 유효, A-2-3-4-5(래핑/에이스 로우)는 무효', () => {
    expect(combo('SUN-10', 'MOON-11', 'STAR-12', 'CLOUD-13', 'SUN-14')).toMatchObject({
      type: 'STRAIGHT',
      rank: 14,
    });
    expect(detectError('SUN-14', 'MOON-2', 'STAR-3', 'CLOUD-4', 'SUN-5').code).toBe('INVALID_COMBO');
  });

  it('마작은 1로 스트레이트에 포함된다 (마작-2-3-4-5)', () => {
    expect(combo('MAHJONG', 'SUN-2', 'MOON-3', 'STAR-4', 'CLOUD-5')).toMatchObject({
      type: 'STRAIGHT',
      rank: 5,
      containsMahjong: true,
    });
  });

  it('봉황은 스트레이트의 빈 랭크를 채우고, 가능한 가장 높은 창으로 해석한다', () => {
    // 5,6,7,8 + 봉황 → 5-9 (봉황=9, 랭크 9)
    expect(combo('SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'PHOENIX')).toMatchObject({
      type: 'STRAIGHT',
      rank: 9,
      phoenixAs: 9,
      containsPhoenix: true,
    });
    // 2,3,4,5 + 봉황 → 봉황은 1(마작)이 될 수 없으므로 2-6 (봉황=6)
    expect(combo('SUN-2', 'MOON-3', 'STAR-4', 'CLOUD-5', 'PHOENIX')).toMatchObject({
      type: 'STRAIGHT',
      rank: 6,
      phoenixAs: 6,
    });
    // 9,10,J,Q,K,A + 봉황은 7장으로 8..A(봉황=8)
    expect(
      combo('SUN-9', 'MOON-10', 'STAR-11', 'CLOUD-12', 'SUN-13', 'MOON-14', 'PHOENIX'),
    ).toMatchObject({ type: 'STRAIGHT', rank: 14, phoenixAs: 8, cardCount: 7 });
  });

  it('같은 랭크 중복이 있으면 스트레이트가 아니다', () => {
    expect(detectError('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8').code).toBe('INVALID_COMBO');
  });

  it('같은 문양 5장 이상 연속은 스트레이트가 아니라 스트레이트 플러시 폭탄이다', () => {
    expect(combo('SUN-5', 'SUN-6', 'SUN-7', 'SUN-8', 'SUN-9')).toMatchObject({
      type: 'BOMB_STRAIGHT_FLUSH',
      isBomb: true,
      rank: 9,
      cardCount: 5,
    });
    expect(combo('SUN-10', 'SUN-11', 'SUN-12', 'SUN-13', 'SUN-14')).toMatchObject({
      type: 'BOMB_STRAIGHT_FLUSH',
      rank: 14,
    });
    // 서로 다른 문양이 섞이면 일반 스트레이트
    expect(combo('SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'SUN-9').type).toBe('STRAIGHT');
    // 봉황이 낀 스트레이트는 같은 문양이어도 폭탄으로 분류하지 않는다
    expect(combo('SUN-5', 'SUN-6', 'SUN-7', 'SUN-8', 'PHOENIX').type).toBe('STRAIGHT');
    // 마작이 낀 스트레이트도 폭탄이 아니다
    expect(combo('MAHJONG', 'SUN-2', 'SUN-3', 'SUN-4', 'SUN-5').type).toBe('STRAIGHT');
    // A-2-3-4-5 같은 문양은 래핑 불가로 무효
    expect(detectError('SUN-14', 'SUN-2', 'SUN-3', 'SUN-4', 'SUN-5').code).toBe('INVALID_COMBO');
  });
});

describe('폭탄(BOMB): 포카드 / 스트레이트 플러시', () => {
  const quadA = ['SUN-14', 'MOON-14', 'STAR-14', 'CLOUD-14'];
  const quad7 = ['SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7'];
  const quad2 = ['SUN-2', 'MOON-2', 'STAR-2', 'CLOUD-2'];
  const sf5low = ['SUN-2', 'SUN-3', 'SUN-4', 'SUN-5', 'SUN-6'];
  const sf5high = ['MOON-10', 'MOON-11', 'MOON-12', 'MOON-13', 'MOON-14'];
  const sf5mid = ['STAR-3', 'STAR-4', 'STAR-5', 'STAR-6', 'STAR-7'];
  const sf6low = ['CLOUD-2', 'CLOUD-3', 'CLOUD-4', 'CLOUD-5', 'CLOUD-6', 'CLOUD-7'];

  it('포카드는 같은 랭크 4장, 봉황은 사용할 수 없다', () => {
    expect(combo(...quad7)).toMatchObject({ type: 'BOMB_FOUR', isBomb: true, rank: 7, cardCount: 4 });
    expect(detectError('SUN-7', 'MOON-7', 'STAR-7', 'PHOENIX').code).toBe('PHOENIX_IN_BOMB');
    expect(detectError('SUN-7', 'MOON-7', 'STAR-7', 'CLOUD-7', 'PHOENIX').code).toBe('PHOENIX_IN_BOMB');
  });

  it('폭탄 서열: 카드 수 우선, 같으면 랭크 — 포카드 < 5장 스티플 < 6장 스티플', () => {
    expect(bombStrength(combo(...quadA))).toBe(4014);
    expect(bombStrength(combo(...sf5low))).toBe(5006);
    expect(bombStrength(combo(...sf6low))).toBe(6007);
    expect(bombStrength(combo(...sf6low))).toBeGreaterThan(bombStrength(combo(...sf5high)));
    // 포카드는 서열대로
    const cQuadA = combo(...quadA);
    expect(expectPlay(quadA, combo(...quad7)).rank).toBe(14);
    expect(playError(quad7, cQuadA)).toBe('DOES_NOT_BEAT');
    // 어떤 5장 스티플이든 포카드 A를 이긴다
    expect(expectPlay(sf5low, cQuadA).type).toBe('BOMB_STRAIGHT_FLUSH');
    // 6장 스티플은 5장 스티플(최고 랭크 A)을 이긴다
    expect(expectPlay(sf6low, combo(...sf5high)).cardCount).toBe(6);
    // 같은 5장끼리는 최고 랭크로
    expect(playError(sf5low, combo(...sf5mid))).toBe('DOES_NOT_BEAT');
    expect(expectPlay(sf5mid, combo(...sf5low)).rank).toBe(7);
    // 같은 랭크·같은 길이의 다른 문양 스티플은 이기지 못한다
    expect(playError(['SUN-2', 'SUN-3', 'SUN-4', 'SUN-5', 'SUN-6'], combo(...sf5low))).toBe('DOES_NOT_BEAT');
  });

  it('폭탄은 어떤 비폭탄 조합도 이긴다 (용 단일, 최고 스트레이트 포함)', () => {
    expect(expectPlay(quad2, combo('DRAGON')).type).toBe('BOMB_FOUR');
    expect(expectPlay(sf5low, combo('SUN-14')).type).toBe('BOMB_STRAIGHT_FLUSH');
    const straightHigh = combo('SUN-10', 'MOON-11', 'STAR-12', 'CLOUD-13', 'SUN-14');
    expect(expectPlay(quad2, straightHigh).type).toBe('BOMB_FOUR');
    expect(playError(['SUN-3', 'MOON-4', 'STAR-5', 'CLOUD-6', 'SUN-7'], straightHigh)).toBe('DOES_NOT_BEAT');
  });

  it('폭탄에는 비폭탄으로 이길 수 없다', () => {
    expect(playError(['SUN-14'], combo(...quad7))).toBe('BOMB_REQUIRED');
    expect(playError(['SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8'], combo(...quad7))).toBe('BOMB_REQUIRED');
    const longerStraight = combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8', 'MOON-9');
    expect(playError(longerStraight.cards.map((c) => c.id), combo(...quad2))).toBe('BOMB_REQUIRED');
  });

  it('폭탄은 리드로도 낼 수 있다', () => {
    expect(expectPlay(quad7, null).type).toBe('BOMB_FOUR');
    expect(expectPlay(sf5low, null).type).toBe('BOMB_STRAIGHT_FLUSH');
  });
});

describe('detectCombo 입력 검증', () => {
  it('빈 입력/중복 카드', () => {
    expect(detectCombo([])).toMatchObject({ ok: false, code: 'EMPTY_PLAY' });
    expect(detectCombo(C('SUN-5', 'SUN-5'))).toMatchObject({ ok: false, code: 'DUPLICATE_CARD' });
  });

  it('같은 종류가 아니면 타입 불일치', () => {
    const pair = combo('SUN-8', 'MOON-8');
    expect(playError(['SUN-9'], pair)).toBe('TYPE_MISMATCH');
    expect(playError(['SUN-9', 'MOON-9', 'STAR-9'], pair)).toBe('TYPE_MISMATCH');
  });

  it('canBeat는 top=null이면 유효 조합 모두 true', () => {
    expect(canBeat(null, combo('DOG'))).toBe(true);
    expect(canBeat(null, combo('SUN-3'))).toBe(true);
  });
});

describe('마작 소원 이행 판정 (canFulfillWish)', () => {
  it('손패에 소원 랭크의 실제 카드가 없으면 봉황이 있어도 강제되지 않는다', () => {
    expect(canFulfillWish(C('PHOENIX', 'SUN-2'), combo('SUN-5'), 8)).toBe(false);
    expect(canFulfillWish(C('SUN-8', 'SUN-2'), combo('SUN-5'), 8)).toBe(true);
  });

  it('단일: 소원 랭크가 top보다 높으면 이행 가능, 아니면 불가', () => {
    expect(canFulfillWish(C('SUN-8', 'SUN-2'), combo('SUN-5'), 8)).toBe(true);
    expect(canFulfillWish(C('SUN-8', 'SUN-2'), combo('SUN-8'), 8)).toBe(false);
    expect(canFulfillWish(C('SUN-8', 'SUN-2'), combo('SUN-9'), 8)).toBe(false);
  });

  it('페어/트리플: 봉황으로 부족분을 채워 이길 수 있으면 강제', () => {
    expect(canFulfillWish(C('SUN-8', 'PHOENIX'), combo('SUN-7', 'MOON-7'), 8)).toBe(true);
    expect(canFulfillWish(C('SUN-8', 'SUN-2'), combo('SUN-7', 'MOON-7'), 8)).toBe(false);
    expect(canFulfillWish(C('SUN-8', 'MOON-8', 'PHOENIX'), combo('SUN-7', 'MOON-7', 'STAR-7'), 8)).toBe(true);
  });

  it('폭탄: 소원 랭크를 포함한 폭탄으로 이길 수 있으면 강제', () => {
    const topSingleAce = combo('SUN-14');
    expect(canFulfillWish(C('SUN-8', 'MOON-8', 'STAR-8', 'CLOUD-8'), topSingleAce, 8)).toBe(true);
    expect(canFulfillWish(C('SUN-8', 'SUN-9', 'SUN-10', 'SUN-11', 'SUN-12'), topSingleAce, 8)).toBe(true);
    expect(canFulfillWish(C('SUN-8', 'SUN-9', 'SUN-10', 'SUN-11'), topSingleAce, 8)).toBe(false);
    expect(canFulfillWish(C('SUN-9', 'SUN-10', 'SUN-11', 'SUN-12', 'SUN-13'), topSingleAce, 8)).toBe(false);
    // top이 폭탄이면 더 강한 폭탄만
    const topQuad = combo('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-5');
    expect(canFulfillWish(C('SUN-8', 'MOON-8', 'STAR-8', 'CLOUD-8'), topQuad, 8)).toBe(true);
    expect(canFulfillWish(C('SUN-4', 'MOON-4', 'STAR-4', 'CLOUD-4'), topQuad, 4)).toBe(false);
  });

  it('스트레이트: 소원 랭크를 포함해 더 높은 같은 길이 스트레이트를 만들 수 있으면 강제', () => {
    const top = combo('SUN-4', 'MOON-5', 'STAR-6', 'CLOUD-7', 'SUN-8'); // 4-8
    const handWith6To10 = C('SUN-6', 'MOON-7', 'STAR-8', 'CLOUD-9', 'SUN-10');
    expect(canFulfillWish(handWith6To10, top, 6)).toBe(true); // 6-10
    const topHigh = combo('SUN-6', 'MOON-7', 'STAR-8', 'CLOUD-9', 'SUN-10'); // 6-10
    expect(canFulfillWish(handWith6To10, topHigh, 6)).toBe(false); // 6 포함이면 7-11 불가
    // 봉황으로 빈칸을 채워 소원 랭크 포함 스트레이트
    expect(canFulfillWish(C('SUN-8', 'SUN-9', 'SUN-10', 'SUN-11', 'PHOENIX'), top, 8)).toBe(true);
    expect(canFulfillWish(C('SUN-8', 'SUN-9', 'SUN-10'), top, 8)).toBe(false);
  });

  it('계단: 소원 랭크를 포함해 더 높은 같은 길이 계단을 만들 수 있으면 강제', () => {
    const top = combo('SUN-5', 'MOON-5', 'STAR-6', 'CLOUD-6'); // 5-6
    expect(canFulfillWish(C('SUN-6', 'MOON-6', 'STAR-7', 'CLOUD-7'), top, 6)).toBe(true); // 6-7
    expect(canFulfillWish(C('SUN-7', 'MOON-7', 'STAR-8', 'CLOUD-8'), top, 6)).toBe(false); // 소원 6 없음
    expect(canFulfillWish(C('SUN-6', 'MOON-6', 'STAR-7', 'PHOENIX'), top, 6)).toBe(true);
  });

  it('풀하우스: 소원 랭크를 트리플/페어 어느 쪽으로든 포함해 더 높은 풀하우스 가능 여부', () => {
    const top = combo('SUN-5', 'MOON-5', 'STAR-5', 'CLOUD-2', 'SUN-2'); // 트리플 5
    expect(canFulfillWish(C('SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-4', 'SUN-4'), top, 9)).toBe(true);
    // 트리플 9 + 페어 4로 포함 가능
    expect(canFulfillWish(C('SUN-9', 'MOON-9', 'STAR-9', 'CLOUD-4', 'SUN-4'), top, 4)).toBe(true);
    // 트리플 9 + 페어 2로 포함 가능
    expect(canFulfillWish(C('SUN-2', 'MOON-2', 'SUN-9', 'MOON-9', 'STAR-9'), top, 2)).toBe(true);
    // 소원 4: 트리플 4는 5보다 낮고, 트리플 9를 만들려면 9가 2장뿐이라 불가
    expect(canFulfillWish(C('SUN-4', 'MOON-4', 'STAR-4', 'SUN-9', 'MOON-9'), top, 4)).toBe(false);
  });

  it('comboContainsNaturalRank는 봉황 대체를 인정하지 않는다', () => {
    const pair8WithPhoenix = combo('SUN-8', 'PHOENIX');
    expect(comboContainsNaturalRank(pair8WithPhoenix, 8)).toBe(true);
    expect(comboContainsNaturalRank(pair8WithPhoenix, 9)).toBe(false);
    const straightWithPhoenix = combo('SUN-5', 'MOON-6', 'STAR-7', 'CLOUD-8', 'PHOENIX'); // 봉황=9
    expect(comboContainsNaturalRank(straightWithPhoenix, 9)).toBe(false);
    expect(comboContainsNaturalRank(straightWithPhoenix, 8)).toBe(true);
  });
});
