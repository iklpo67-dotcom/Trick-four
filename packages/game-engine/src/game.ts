/**
 * 트릭포(TrickFour) 4인 2:2 팀전 상태 머신 (순수 함수 리듀서)
 *
 * 라운드 흐름:
 *   GRAND_CALL (8장 배분 후 라지티츄 결정)
 *     → EXCHANGE (6장 추가 배분 후 카드 교환: toNext / toPartner / toPrevious)
 *     → PLAY (교환 직후 바로 진입 — 참새 보유자가 첫 리드. 스몰티츄는 PLAY에서
 *             아직 첫 카드를 내지 않았으면 차례와 무관하게 언제든 선언 가능)
 *     → (PLAY 내) 폭탄은 오프턴 인터럽트 허용
 *         ├─ DRAGON_GIFT (용이 트릭을 이겼을 때 상대를 골라 양도)
 *         └─ ROUND_END / MATCH_END (라운드 정산, 1000점 도달 시 매치 종료)
 *
 * 모든 액션은 새 상태를 반환하며, 규칙 위반 시 GameRuleError(code)를 던진다.
 * 서버는 이 함수들을 권위(authoritative) 판정에 사용하고,
 * 클라이언트에는 getPlayerView()로 필터링된 뷰만 전송한다.
 */

import { type Card, createDeck, rankLabel, sortHand } from './cards.js';
import {
  type Combo,
  type ComboErrorCode,
  type PlayErrorCode,
  canFulfillWish,
  comboContainsNaturalRank,
  evaluatePlay,
} from './combos.js';
import { type Rng, createSeededRng, shuffle } from './rng.js';
import { type RoundScoreResult, DEFAULT_TARGET_SCORE, calculateRoundScore } from './scoring.js';
import { type Seat, type Team, SEATS, isSeat, nextSeat, partnerOf, previousSeat, teamOf } from './seats.js';

export const RULESET_VERSION = 'trickfour-classic-v1';

type Quad<T> = [T, T, T, T];

function quad<T>(a: T, b: T, c: T, d: T): Quad<T> {
  return [a, b, c, d];
}

export type GamePhase =
  | 'GRAND_CALL'
  | 'EXCHANGE'
  | 'SMALL_CALL'
  | 'PLAY'
  | 'DRAGON_GIFT'
  | 'ROUND_END'
  | 'MATCH_END';

export interface ExchangePick {
  /** 다음 좌석((seat+1)%4)에게 줄 카드 ID */
  toNext: string;
  /** 파트너((seat+2)%4)에게 줄 카드 ID */
  toPartner: string;
  /** 이전 좌석((seat+3)%4)에게 줄 카드 ID */
  toPrevious: string;
}

export interface ReceivedCard {
  from: Seat;
  card: Card;
}

export interface TrickPlay {
  seat: Seat;
  combo: Combo;
}

export interface DragonGiftState {
  /** 용을 낸 플레이어 (양도 대상 선택권자) */
  seat: Seat;
  /** 트릭 양도 후 라운드가 바로 끝나는지 (3번째 아웃 직후) */
  pendingRoundEnd: boolean;
}

export interface RoundResult extends RoundScoreResult {
  roundNumber: number;
  finishOrder: Seat[];
  scoresAfter: [number, number];
}

export interface GameState {
  rulesetVersion: string;
  targetScore: number;
  roundNumber: number;
  dealerSeat: Seat;
  scores: [number, number];
  phase: GamePhase;
  /** 좌석별 손패 (서버 보관 — 클라이언트에 그대로 보내지 말 것) */
  hands: Quad<Card[]>;
  /** 아직 배분되지 않은 덱 (처음 8장 배분 후 24장 보관, EXCHANGE 시작 시 소진) */
  deckRemaining: Card[];
  grandCalls: Quad<boolean>;
  grandDecided: Quad<boolean>;
  exchangePicks: Quad<ExchangePick | null>;
  received: Quad<ReceivedCard[]>;
  smallCalls: Quad<boolean>;
  smallDecided: Quad<boolean>;
  turnSeat: Seat;
  trickNumber: number;
  trickLeader: Seat | null;
  /** 현재 트릭에 놓인 모든 플레이(눈에 보이는 정보) */
  trickPlays: TrickPlay[];
  currentPlay: TrickPlay | null;
  passesInARow: number;
  wish: { rank: number; bySeat: Seat } | null;
  pendingDragonGift: DragonGiftState | null;
  /** 좌석별로 모은 트릭 더미 */
  captured: Quad<Card[]>;
  finishOrder: Seat[];
  hasPlayed: Quad<boolean>;
  roundResult: RoundResult | null;
  matchWinner: Team | null;
}

export type GeneralErrorCode =
  | 'INVALID_SEAT'
  | 'INVALID_PHASE'
  | 'NOT_YOUR_TURN'
  | 'INVALID_ACTION'
  | 'ALREADY_DECIDED'
  | 'ALREADY_CALLED'
  | 'CALL_TOO_LATE'
  | 'CANNOT_CALL_BOTH'
  | 'CARD_NOT_IN_HAND'
  | 'INVALID_EXCHANGE'
  | 'INVALID_WISH'
  | 'WISH_REQUIRES_MAHJONG'
  | 'MUST_FULFILL_WISH'
  | 'CANNOT_PASS_ON_LEAD'
  | 'PLAYER_OUT'
  | 'INVALID_DRAGON_GIFT'
  | 'NOT_YOUR_DECISION'
  | 'INVALID_DECK'
  | 'INVALID_OPTIONS'
  | 'NO_ROUND_TO_START';

export type GameRuleErrorCode = GeneralErrorCode | ComboErrorCode | PlayErrorCode;

export class GameRuleError extends Error {
  readonly code: GameRuleErrorCode;
  constructor(code: GameRuleErrorCode, message: string) {
    super(message);
    this.name = 'GameRuleError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// 상태 복제
// ---------------------------------------------------------------------------

function cloneCombo(combo: Combo): Combo {
  return { ...combo, cards: combo.cards.slice() };
}

function cloneTrickPlay(play: TrickPlay): TrickPlay {
  return { seat: play.seat, combo: cloneCombo(play.combo) };
}

function clonePick(pick: ExchangePick | null): ExchangePick | null {
  return pick ? { toNext: pick.toNext, toPartner: pick.toPartner, toPrevious: pick.toPrevious } : null;
}

function cloneRoundResult(result: RoundResult): RoundResult {
  return {
    ...result,
    cardPoints: [result.cardPoints[0], result.cardPoints[1]],
    callPoints: [result.callPoints[0], result.callPoints[1]],
    callEvents: result.callEvents.map((event) => ({ ...event })),
    roundDelta: [result.roundDelta[0], result.roundDelta[1]],
    capturedPoints: [
      result.capturedPoints[0],
      result.capturedPoints[1],
      result.capturedPoints[2],
      result.capturedPoints[3],
    ],
    finishOrder: result.finishOrder.slice(),
    scoresAfter: [result.scoresAfter[0], result.scoresAfter[1]],
  };
}

function cloneState(s: GameState): GameState {
  return {
    rulesetVersion: s.rulesetVersion,
    targetScore: s.targetScore,
    roundNumber: s.roundNumber,
    dealerSeat: s.dealerSeat,
    scores: [s.scores[0], s.scores[1]],
    phase: s.phase,
    hands: [s.hands[0].slice(), s.hands[1].slice(), s.hands[2].slice(), s.hands[3].slice()],
    deckRemaining: s.deckRemaining.slice(),
    grandCalls: [...s.grandCalls] as Quad<boolean>,
    grandDecided: [...s.grandDecided] as Quad<boolean>,
    exchangePicks: [
      clonePick(s.exchangePicks[0]),
      clonePick(s.exchangePicks[1]),
      clonePick(s.exchangePicks[2]),
      clonePick(s.exchangePicks[3]),
    ],
    received: [
      s.received[0].map((r) => ({ from: r.from, card: r.card })),
      s.received[1].map((r) => ({ from: r.from, card: r.card })),
      s.received[2].map((r) => ({ from: r.from, card: r.card })),
      s.received[3].map((r) => ({ from: r.from, card: r.card })),
    ],
    smallCalls: [...s.smallCalls] as Quad<boolean>,
    smallDecided: [...s.smallDecided] as Quad<boolean>,
    turnSeat: s.turnSeat,
    trickNumber: s.trickNumber,
    trickLeader: s.trickLeader,
    trickPlays: s.trickPlays.map(cloneTrickPlay),
    currentPlay: s.currentPlay ? cloneTrickPlay(s.currentPlay) : null,
    passesInARow: s.passesInARow,
    wish: s.wish ? { rank: s.wish.rank, bySeat: s.wish.bySeat } : null,
    pendingDragonGift: s.pendingDragonGift ? { ...s.pendingDragonGift } : null,
    captured: [s.captured[0].slice(), s.captured[1].slice(), s.captured[2].slice(), s.captured[3].slice()],
    finishOrder: s.finishOrder.slice(),
    hasPlayed: [...s.hasPlayed] as Quad<boolean>,
    roundResult: s.roundResult ? cloneRoundResult(s.roundResult) : null,
    matchWinner: s.matchWinner,
  };
}

// ---------------------------------------------------------------------------
// 내부 헬퍼
// ---------------------------------------------------------------------------

function assertSeat(seat: Seat): void {
  if (!isSeat(seat)) {
    throw new GameRuleError('INVALID_SEAT', `잘못된 좌석 번호입니다: ${String(seat)}`);
  }
}

function validateDeck(deck: readonly Card[]): void {
  if (!Array.isArray(deck) || deck.length !== 56) {
    throw new GameRuleError('INVALID_DECK', '덱은 56장이어야 합니다.');
  }
  const expected = new Set(createDeck().map((card) => card.id));
  const seen = new Set<string>();
  for (const card of deck) {
    if (!card || typeof card.id !== 'string' || !expected.has(card.id) || seen.has(card.id)) {
      throw new GameRuleError('INVALID_DECK', '덱은 서로 다른 표준 카드 56장으로 구성되어야 합니다.');
    }
    seen.add(card.id);
  }
}

export interface DealOptions {
  /** 시드 PRNG 사용 (테스트/리플레이) */
  seed?: number;
  /** 사용자 정의 RNG (실서버: crypto 기반) */
  rng?: Rng;
  /** 미리 셔플된 56장 덱 (테스트 시나리오용) */
  deck?: readonly Card[];
}

function buildDeck(options: DealOptions): Card[] {
  if (options.deck) {
    validateDeck(options.deck);
    return options.deck.slice();
  }
  const rng = options.rng ?? createSeededRng(options.seed ?? Math.floor(Math.random() * 0xffffffff));
  return shuffle(createDeck(), rng);
}

function initRound(
  meta: { scores: [number, number]; targetScore: number; roundNumber: number; dealerSeat: Seat },
  deck: Card[],
): GameState {
  const hands: Card[][] = [[], [], [], []];
  let index = 0;
  // 1단계: 8장씩 라운드 로빈 배분
  for (let round = 0; round < 8; round += 1) {
    for (const seat of SEATS) {
      hands[seat]!.push(deck[index]!);
      index += 1;
    }
  }
  const deckRemaining = deck.slice(index); // 24장 (라지티츄 결정 후 6장씩 추가 배분)
  return {
    rulesetVersion: RULESET_VERSION,
    targetScore: meta.targetScore,
    roundNumber: meta.roundNumber,
    dealerSeat: meta.dealerSeat,
    scores: [meta.scores[0], meta.scores[1]],
    phase: 'GRAND_CALL',
    hands: [
      sortHand(hands[0]!),
      sortHand(hands[1]!),
      sortHand(hands[2]!),
      sortHand(hands[3]!),
    ],
    deckRemaining,
    grandCalls: quad(false, false, false, false),
    grandDecided: quad(false, false, false, false),
    exchangePicks: quad(null, null, null, null),
    received: quad<ReceivedCard[]>([], [], [], []),
    smallCalls: quad(false, false, false, false),
    smallDecided: quad(false, false, false, false),
    turnSeat: 0,
    trickNumber: 0,
    trickLeader: null,
    trickPlays: [],
    currentPlay: null,
    passesInARow: 0,
    wish: null,
    pendingDragonGift: null,
    captured: quad<Card[]>([], [], [], []),
    finishOrder: [],
    hasPlayed: quad(false, false, false, false),
    roundResult: null,
    matchWinner: null,
  };
}

function isActiveSeat(s: GameState, seat: Seat): boolean {
  return s.hands[seat].length > 0;
}

function nextActiveSeatAfter(s: GameState, seat: Seat): Seat {
  for (let step = 1; step <= 4; step += 1) {
    const candidate = ((seat + step) % 4) as Seat;
    if (s.hands[candidate].length > 0) return candidate;
  }
  return seat;
}

function nextLeaderFrom(s: GameState, seat: Seat): Seat {
  return isActiveSeat(s, seat) ? seat : nextActiveSeatAfter(s, seat);
}

/** 현재 트릭에서 패스해야 하는 (아웃하지 않은) 다른 플레이어 수 */
function respondersNeeded(s: GameState): number {
  const currentSeat = s.currentPlay ? s.currentPlay.seat : null;
  return SEATS.filter((seat) => s.hands[seat].length > 0 && seat !== currentSeat).length;
}

function isDragonCombo(combo: Combo): boolean {
  return combo.type === 'SINGLE' && combo.containsDragon === true;
}

function collectTrickCards(s: GameState): Card[] {
  const cards: Card[] = [];
  for (const play of s.trickPlays) {
    for (const card of play.combo.cards) cards.push(card);
  }
  return cards;
}

function clearTrickState(s: GameState): void {
  s.trickPlays = [];
  s.currentPlay = null;
  s.passesInARow = 0;
}

function awardCurrentTrick(s: GameState, toSeat: Seat): void {
  const cards = collectTrickCards(s);
  if (cards.length > 0) s.captured[toSeat].push(...cards);
  clearTrickState(s);
}

function startNextTrick(s: GameState, previousWinner: Seat): void {
  const leader = nextLeaderFrom(s, previousWinner);
  s.trickNumber += 1;
  s.trickLeader = leader;
  s.turnSeat = leader;
  clearTrickState(s);
  s.phase = 'PLAY';
}

/** 목표 점수 도달 여부로 매치 승자를 판정한다. 동점이면 승자 없음(다음 라운드 진행). */
export function determineMatchWinner(scores: readonly [number, number], targetScore: number): Team | null {
  if (scores[0] < targetScore && scores[1] < targetScore) return null;
  if (scores[0] > scores[1]) return 0;
  if (scores[1] > scores[0]) return 1;
  return null;
}

function finalizeRound(s: GameState): void {
  const score = calculateRoundScore({
    captured: s.captured,
    remainingHands: s.hands,
    finishOrder: s.finishOrder,
    grandCalls: s.grandCalls,
    smallCalls: s.smallCalls,
  });
  const scoresAfter: [number, number] = [s.scores[0] + score.roundDelta[0], s.scores[1] + score.roundDelta[1]];
  s.scores = scoresAfter;
  s.roundResult = {
    ...score,
    roundNumber: s.roundNumber,
    finishOrder: s.finishOrder.slice(),
    scoresAfter,
  };
  // 두 팀이 같은 라운드에 목표 점수에 도달했는데 동점이면 승자 없음 → 다음 라운드 진행
  const winner = determineMatchWinner(scoresAfter, s.targetScore);
  s.matchWinner = winner;
  s.phase = winner === null ? 'ROUND_END' : 'MATCH_END';
  s.trickLeader = null;
  s.pendingDragonGift = null;
}

// ---------------------------------------------------------------------------
// 매치/라운드 시작
// ---------------------------------------------------------------------------

export interface CreateMatchOptions extends DealOptions {
  /** 목표 점수 (기본 1000) */
  targetScore?: number;
  /** 첫 라운드 딜러 좌석 (기본 0) */
  dealerSeat?: Seat;
}

export function createMatch(options: CreateMatchOptions = {}): GameState {
  const dealerSeat = options.dealerSeat ?? 0;
  assertSeat(dealerSeat);
  const targetScore = options.targetScore ?? DEFAULT_TARGET_SCORE;
  if (typeof targetScore !== 'number' || !Number.isFinite(targetScore) || targetScore <= 0) {
    throw new GameRuleError('INVALID_OPTIONS', 'targetScore는 양수여야 합니다.');
  }
  const deck = buildDeck(options);
  return initRound({ scores: [0, 0], targetScore, roundNumber: 1, dealerSeat }, deck);
}

/** ROUND_END 상태에서 다음 라운드를 시작한다 (딜러가 다음 좌석으로 넘어감, 점수 유지). */
export function beginNextRound(state: GameState, options: DealOptions = {}): GameState {
  if (state.phase !== 'ROUND_END') {
    throw new GameRuleError(
      state.phase === 'MATCH_END' ? 'INVALID_PHASE' : 'NO_ROUND_TO_START',
      '라운드가 끝난(ROUND_END) 상태에서만 다음 라운드를 시작할 수 있습니다.',
    );
  }
  const deck = buildDeck(options);
  return initRound(
    {
      scores: state.scores,
      targetScore: state.targetScore,
      roundNumber: state.roundNumber + 1,
      dealerSeat: nextSeat(state.dealerSeat),
    },
    deck,
  );
}

// ---------------------------------------------------------------------------
// GRAND_CALL (8장 배분 후 라지티츄)
// ---------------------------------------------------------------------------

export function decideGrandCall(state: GameState, seat: Seat, call: boolean): GameState {
  assertSeat(seat);
  if (state.phase !== 'GRAND_CALL') {
    throw new GameRuleError('INVALID_PHASE', '라지티츄는 8장 배분 직후에만 결정할 수 있습니다.');
  }
  if (typeof call !== 'boolean') {
    throw new GameRuleError('INVALID_ACTION', 'call은 boolean이어야 합니다.');
  }
  if (state.grandDecided[seat]) {
    throw new GameRuleError('ALREADY_DECIDED', '이미 라지티츄 여부를 결정했습니다.');
  }
  const next = cloneState(state);
  next.grandCalls[seat] = call;
  next.grandDecided[seat] = true;

  if (next.grandDecided.every((decided) => decided)) {
    // 남은 24장을 6장씩 라운드 로빈으로 추가 배분 → 각자 14장
    let index = 0;
    for (let round = 0; round < 6; round += 1) {
      for (const s of SEATS) {
        next.hands[s].push(next.deckRemaining[index]!);
        index += 1;
      }
    }
    next.deckRemaining = [];
    for (const s of SEATS) next.hands[s] = sortHand(next.hands[s]);
    next.phase = 'EXCHANGE';
    next.exchangePicks = quad(null, null, null, null);
    next.received = quad<ReceivedCard[]>([], [], [], []);
  }
  return next;
}

// ---------------------------------------------------------------------------
// EXCHANGE (카드 3장 교환 — 다른 플레이어에게 각 1장)
// ---------------------------------------------------------------------------

function exchangeTarget(from: Seat, which: keyof ExchangePick): Seat {
  switch (which) {
    case 'toNext':
      return nextSeat(from);
    case 'toPartner':
      return partnerOf(from);
    case 'toPrevious':
      return previousSeat(from);
  }
}

export function submitExchange(state: GameState, seat: Seat, pick: ExchangePick): GameState {
  assertSeat(seat);
  if (state.phase !== 'EXCHANGE') {
    throw new GameRuleError('INVALID_PHASE', '카드 교환은 EXCHANGE 단계에서만 제출할 수 있습니다.');
  }
  if (state.exchangePicks[seat]) {
    throw new GameRuleError('ALREADY_DECIDED', '이미 카드 교환을 제출했습니다.');
  }
  if (!pick || typeof pick !== 'object') {
    throw new GameRuleError('INVALID_EXCHANGE', '교환할 카드 3장을 지정해야 합니다.');
  }
  const ids = [pick.toNext, pick.toPartner, pick.toPrevious];
  if (ids.some((id) => typeof id !== 'string' || id.length === 0)) {
    throw new GameRuleError('INVALID_EXCHANGE', 'toNext / toPartner / toPrevious 카드 ID를 모두 지정해야 합니다.');
  }
  if (new Set(ids).size !== 3) {
    throw new GameRuleError('INVALID_EXCHANGE', '서로 다른 카드 3장을 골라야 합니다.');
  }
  const handIds = new Set(state.hands[seat].map((card) => card.id));
  for (const id of ids) {
    if (!handIds.has(id)) {
      throw new GameRuleError('CARD_NOT_IN_HAND', `손에 없는 카드는 교환할 수 없습니다: ${id}`);
    }
  }

  const next = cloneState(state);
  next.exchangePicks[seat] = {
    toNext: pick.toNext,
    toPartner: pick.toPartner,
    toPrevious: pick.toPrevious,
  };

  if (next.exchangePicks.every((entry) => entry !== null)) {
    // 4명 모두 제출 → 동시에 교환 처리
    const outgoing: { from: Seat; to: Seat; card: Card }[] = [];
    for (const from of SEATS) {
      const entry = next.exchangePicks[from]!;
      for (const which of ['toNext', 'toPartner', 'toPrevious'] as const) {
        const card = next.hands[from].find((c) => c.id === entry[which])!;
        outgoing.push({ from, to: exchangeTarget(from, which), card });
      }
    }
    for (const from of SEATS) {
      const entry = next.exchangePicks[from]!;
      const outIds = new Set<string>([entry.toNext, entry.toPartner, entry.toPrevious]);
      next.hands[from] = next.hands[from].filter((card) => !outIds.has(card.id));
    }
    next.received = quad<ReceivedCard[]>([], [], [], []);
    for (const item of outgoing) {
      next.hands[item.to].push(item.card);
      next.received[item.to].push({ from: item.from, card: item.card });
    }
    for (const s of SEATS) {
      next.hands[s] = sortHand(next.hands[s]);
      next.received[s].sort((a, b) => a.from - b.from);
    }
    // 실제 티츄처럼 교환 직후 별도의 스몰티츄 일괄 결정 단계를 두지 않고 바로 PLAY로 들어간다.
    // (참새 보유자가 첫 트릭을 리드하고, 스몰티츄 선언은 PLAY에서 첫 카드를 내기 전까지 언제든 가능)
    next.smallDecided = quad(false, false, false, false);
    startPlay(next);
  }
  return next;
}

// ---------------------------------------------------------------------------
// SMALL_CALL (스몰티츄 선언 — 레거시 일괄 결정 단계 + PLAY 중 늦은 선언)
// ---------------------------------------------------------------------------

function startPlay(s: GameState): void {
  const mahjongHolder = SEATS.find((seat) =>
    s.hands[seat].some((card) => card.kind === 'special' && card.special === 'MAHJONG'),
  );
  if (mahjongHolder === undefined) {
    throw new Error('마작 카드를 가진 플레이어가 없습니다. (덱/교환 상태 오류)');
  }
  s.phase = 'PLAY';
  s.turnSeat = mahjongHolder;
  s.trickNumber = 1;
  s.trickLeader = mahjongHolder;
  s.trickPlays = [];
  s.currentPlay = null;
  s.passesInARow = 0;
  s.wish = null;
  s.pendingDragonGift = null;
  s.hasPlayed = quad(false, false, false, false);
}

/**
 * 스몰티츄(스몰 콜) 선언.
 * - PLAY 단계(기본 경로): 아직 첫 카드를 내지 않은 플레이어가 call=true로 선언(차례와 무관).
 *   교환 직후 바로 PLAY로 들어가므로, 참새가 아직 나오지 않은 순간부터 첫 패를 내기 전까지 언제든 누를 수 있다.
 * - SMALL_CALL 단계(레거시 호환): call=false로 "선언 안 함" 결정.
 */
export function decideSmallCall(state: GameState, seat: Seat, call: boolean): GameState {
  assertSeat(seat);
  if (typeof call !== 'boolean') {
    throw new GameRuleError('INVALID_ACTION', 'call은 boolean이어야 합니다.');
  }
  if (state.phase === 'SMALL_CALL') {
    if (call && state.grandCalls[seat]) {
      throw new GameRuleError('CANNOT_CALL_BOTH', '라지티츄를 선언한 플레이어는 스몰티츄를 선언할 수 없습니다.');
    }
    if (state.smallDecided[seat]) {
      throw new GameRuleError('ALREADY_DECIDED', '이미 스몰티츄 여부를 결정했습니다.');
    }
    const next = cloneState(state);
    next.smallDecided[seat] = true;
    if (call) next.smallCalls[seat] = true;
    if (next.smallDecided.every((decided) => decided)) {
      startPlay(next);
    }
    return next;
  }
  if (state.phase === 'PLAY') {
    if (call && state.grandCalls[seat]) {
      throw new GameRuleError('CANNOT_CALL_BOTH', '라지티츄를 선언한 플레이어는 스몰티츄를 선언할 수 없습니다.');
    }
    if (state.smallCalls[seat]) {
      throw new GameRuleError('ALREADY_CALLED', '이미 스몰티츄를 선언했습니다.');
    }
    if (state.hasPlayed[seat]) {
      throw new GameRuleError('CALL_TOO_LATE', '첫 카드를 낸 뒤에는 스몰티츄를 선언할 수 없습니다.');
    }
    if (!call) {
      throw new GameRuleError('INVALID_ACTION', '플레이가 시작된 뒤에는 스몰티츄(true)만 선언할 수 있습니다.');
    }
    const next = cloneState(state);
    next.smallCalls[seat] = true;
    next.smallDecided[seat] = true;
    return next;
  }
  throw new GameRuleError('INVALID_PHASE', '지금은 스몰티츄를 선언할 수 있는 단계가 아닙니다.');
}

// ---------------------------------------------------------------------------
// PLAY (트릭 진행)
// ---------------------------------------------------------------------------

export interface PlayOptions {
  /** 마작(참새)을 낼 때 선언하는 소원 랭크 (2..14) */
  wish?: number;
}

function applyDogLead(s: GameState, seat: Seat, wentOut: boolean): void {
  const partner = partnerOf(seat);
  // 개는 트릭 획득력이 없다: 카드 점수 0점, 기록상 파트너 더미로 옮기고 트릭 즉시 종료.
  awardCurrentTrick(s, partner);
  if (wentOut) {
    const doubleVictory =
      s.finishOrder.length === 2 && teamOf(s.finishOrder[0]!) === teamOf(s.finishOrder[1]!);
    if (doubleVictory || s.finishOrder.length === 3) {
      finalizeRound(s);
      return;
    }
  }
  startNextTrick(s, partner);
}

function resolveTrickAfterPasses(s: GameState): void {
  const play = s.currentPlay!;
  if (isDragonCombo(play.combo)) {
    s.pendingDragonGift = { seat: play.seat, pendingRoundEnd: false };
    s.phase = 'DRAGON_GIFT';
    s.turnSeat = play.seat;
    return;
  }
  awardCurrentTrick(s, play.seat);
  startNextTrick(s, play.seat);
}

/**
 * 카드 내기.
 * - 차례인 플레이어: 리드(아무 유효 조합) 또는 top을 이기는 같은 종류/폭탄.
 * - 차례가 아닌 플레이어: 현재 트릭이 살아 있을 때 top을 이기는 "폭탄"만 낼 수 있다(오프턴 폭탄 인터럽트).
 *   폭탄을 내면 차례는 폭탄을 낸 플레이어의 다음 활성 좌석으로 넘어간다.
 * - 마작을 포함해 낼 때 options.wish(2..14)로 소원을 선언할 수 있다.
 * - 소원 강제: 소원 랭크의 실제 카드를 포함해 합법적으로 낼 수 있는 플레이어는
 *   그 랭크를 포함한 조합으로 내야 한다(오프턴 폭탄은 예외, 폭탄으로 소원 랭크를 내면 이행).
 */
export function playCards(
  state: GameState,
  seat: Seat,
  cardIds: readonly string[],
  options: PlayOptions = {},
): GameState {
  assertSeat(seat);
  if (state.phase !== 'PLAY') {
    throw new GameRuleError('INVALID_PHASE', '지금은 카드를 낼 수 있는 단계가 아닙니다.');
  }
  if (state.hands[seat].length === 0) {
    throw new GameRuleError('PLAYER_OUT', '이미 카드를 다 낸 플레이어입니다.');
  }
  if (!Array.isArray(cardIds) || cardIds.length === 0) {
    throw new GameRuleError('EMPTY_PLAY', '낼 카드를 선택하세요.');
  }
  const idSet = new Set(cardIds);
  if (idSet.size !== cardIds.length) {
    throw new GameRuleError('DUPLICATE_CARD', '같은 카드를 두 번 선택할 수 없습니다.');
  }
  const hand = state.hands[seat];
  const cards: Card[] = [];
  for (const id of cardIds) {
    const card = hand.find((c) => c.id === id);
    if (!card) {
      throw new GameRuleError('CARD_NOT_IN_HAND', `손에 없는 카드입니다: ${id}`);
    }
    cards.push(card);
  }

  const top = state.currentPlay ? state.currentPlay.combo : null;
  const outOfTurn = state.turnSeat !== seat;
  if (outOfTurn && top === null) {
    throw new GameRuleError('NOT_YOUR_TURN', '차례가 아닙니다.');
  }

  const evaluated = evaluatePlay(cards, top);
  if (!evaluated.ok) {
    throw new GameRuleError(evaluated.code, evaluated.message);
  }
  const combo = evaluated.combo;

  if (outOfTurn && !combo.isBomb) {
    throw new GameRuleError('NOT_YOUR_TURN', '차례가 아닌 플레이어는 폭탄만 낼 수 있습니다.');
  }

  // 소원 선언 검증 (마작을 포함한 플레이에서만)
  const containsMahjong = combo.cards.some((card) => card.kind === 'special' && card.special === 'MAHJONG');
  let newWishRank: number | null = null;
  if (options.wish !== undefined && options.wish !== null) {
    if (!containsMahjong) {
      throw new GameRuleError('WISH_REQUIRES_MAHJONG', '소원은 마작(참새)을 낼 때만 선언할 수 있습니다.');
    }
    if (!Number.isInteger(options.wish) || options.wish < 2 || options.wish > 14) {
      throw new GameRuleError('INVALID_WISH', '소원은 2부터 A(14)까지의 일반 랭크만 선언할 수 있습니다.');
    }
    newWishRank = options.wish;
  }

  // 소원 이행 강제 (턴 플레이어에게만 적용)
  if (!outOfTurn && state.wish !== null) {
    const forced = canFulfillWish(hand, top, state.wish.rank);
    if (forced && !comboContainsNaturalRank(combo, state.wish.rank)) {
      throw new GameRuleError(
        'MUST_FULFILL_WISH',
        `걸린 소원(${rankLabel(state.wish.rank)})을 이행할 수 있는 카드가 있습니다. 소원 랭크를 포함해 내야 합니다.`,
      );
    }
  }

  const next = cloneState(state);

  // 손패에서 제거
  next.hands[seat] = next.hands[seat].filter((card) => !idSet.has(card.id));
  next.hasPlayed[seat] = true;

  // 소원 갱신: 기존 소원을 이 조합이 이행했으면 해제, 새 소원이 있으면 설정
  if (next.wish !== null && comboContainsNaturalRank(combo, next.wish.rank)) {
    next.wish = null;
  }
  if (newWishRank !== null) {
    next.wish = { rank: newWishRank, bySeat: seat };
  }

  const play: TrickPlay = { seat, combo };
  next.trickPlays.push(play);
  next.currentPlay = play;
  next.passesInARow = 0;

  const wentOut = next.hands[seat].length === 0;
  if (wentOut) next.finishOrder.push(seat);

  // --- 개 리드: 트릭 즉시 종료, 파트너에게 리드 이전 ---
  if (combo.type === 'DOG') {
    applyDogLead(next, seat, wentOut);
    return next;
  }

  // --- 더블 승리: 같은 팀이 1·2등으로 아웃 → 즉시 종료 ---
  if (
    wentOut &&
    next.finishOrder.length === 2 &&
    teamOf(next.finishOrder[0]!) === teamOf(next.finishOrder[1]!)
  ) {
    awardCurrentTrick(next, next.finishOrder[1]!);
    next.turnSeat = next.finishOrder[1]!;
    finalizeRound(next);
    return next;
  }

  // --- 세 번째 아웃: 라운드 즉시 종료 (마지막 트릭은 정상 처리) ---
  if (wentOut && next.finishOrder.length === 3) {
    if (isDragonCombo(play.combo)) {
      next.pendingDragonGift = { seat, pendingRoundEnd: true };
      next.phase = 'DRAGON_GIFT';
      next.turnSeat = seat;
      return next;
    }
    awardCurrentTrick(next, play.seat);
    finalizeRound(next);
    return next;
  }

  // --- 계속 진행 ---
  next.turnSeat = nextActiveSeatAfter(next, seat);
  return next;
}

/** 패스. 리드 차례에는 패스할 수 없고, 소원 이행이 강제되는 플레이어도 패스할 수 없다. */
export function pass(state: GameState, seat: Seat): GameState {
  assertSeat(seat);
  if (state.phase !== 'PLAY') {
    throw new GameRuleError('INVALID_PHASE', '지금은 패스할 수 있는 단계가 아닙니다.');
  }
  if (state.turnSeat !== seat) {
    throw new GameRuleError('NOT_YOUR_TURN', '차례가 아닙니다.');
  }
  if (state.currentPlay === null) {
    throw new GameRuleError('CANNOT_PASS_ON_LEAD', '리드 차례에는 반드시 카드를 내야 합니다.');
  }
  if (state.wish !== null && canFulfillWish(state.hands[seat], state.currentPlay.combo, state.wish.rank)) {
    throw new GameRuleError(
      'MUST_FULFILL_WISH',
      `걸린 소원(${rankLabel(state.wish.rank)})을 이행할 수 있는 카드가 있어 패스할 수 없습니다.`,
    );
  }

  const next = cloneState(state);
  next.passesInARow += 1;
  if (next.passesInARow >= respondersNeeded(next)) {
    resolveTrickAfterPasses(next);
    return next;
  }
  next.turnSeat = nextActiveSeatAfter(next, seat);
  return next;
}

// ---------------------------------------------------------------------------
// DRAGON_GIFT (용이 이긴 트릭은 상대에게 양도)
// ---------------------------------------------------------------------------

export function chooseDragonGift(state: GameState, seat: Seat, targetSeat: Seat): GameState {
  assertSeat(seat);
  assertSeat(targetSeat);
  if (state.phase !== 'DRAGON_GIFT' || state.pendingDragonGift === null) {
    throw new GameRuleError('INVALID_PHASE', '지금은 용의 트릭을 양도할 단계가 아닙니다.');
  }
  if (state.pendingDragonGift.seat !== seat) {
    throw new GameRuleError('NOT_YOUR_DECISION', '용을 낸 플레이어만 양도 대상을 고를 수 있습니다.');
  }
  if (teamOf(targetSeat) === teamOf(seat)) {
    throw new GameRuleError('INVALID_DRAGON_GIFT', '용의 트릭은 상대 팀 플레이어에게만 양도할 수 있습니다.');
  }
  const next = cloneState(state);
  const pending = next.pendingDragonGift!;
  awardCurrentTrick(next, targetSeat);
  next.pendingDragonGift = null;
  if (pending.pendingRoundEnd) {
    finalizeRound(next);
    return next;
  }
  startNextTrick(next, seat);
  return next;
}

/** 현재 상태에서 해당 좌석이 합법적으로 낼 수 있는지(소원 이행 강제 여부)만 확인하는 헬퍼 */
export function isWishForcedFor(state: GameState, seat: Seat): boolean {
  if (state.phase !== 'PLAY' || state.turnSeat !== seat) return false;
  if (state.wish === null) return false;
  if (!state.hands[seat].some((card) => card.kind === 'normal' && card.rank === state.wish!.rank)) return false;
  return canFulfillWish(state.hands[seat], state.currentPlay ? state.currentPlay.combo : null, state.wish.rank);
}
