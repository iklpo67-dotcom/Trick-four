/**
 * 오프라인 연습 모드 — 서버 없이 1사람 + AI 봇 3명으로 한 판을 진행한다.
 *
 * `@trickfour/game-engine`의 순수 함수만 사용한다:
 *  - createMatch / getPlayerView / decideGrandCall / submitExchange / decideSmallCall
 *  - playCards / pass / chooseDragonGift / beginNextRound
 *  - chooseBotAction / chooseTimeoutAction (서버 봇 대리·타임아웃과 같은 휴리스틱)
 *
 * 화면은 항상 이 컨트롤러의 `view`(PlayerView)만 렌더링한다 — 온라인 모드와 동일한 데이터 모양.
 */

import {
  GameRuleError,
  SEATS,
  beginNextRound,
  chooseBotAction,
  chooseTimeoutAction,
  chooseDragonGift,
  createMatch,
  decideGrandCall,
  decideSmallCall,
  getPlayerView,
  pass,
  playCards,
  submitExchange,
  type BotAction,
  type DealOptions,
  type GamePhase,
  type GameState,
  type PlayerView,
  type Seat,
} from '@trickfour/game-engine';

import type { ClientAction } from '../net/protocol';

export type OfflineActionResult =
  | { ok: true; view: PlayerView; stateVersion: number }
  | { ok: false; code: string; message: string };

export interface OfflineMatchOptions {
  /** 결정적 테스트용 시드 (첫 라운드 덱) */
  seed?: number;
  /** 매치 목표 점수 (기본 1000) */
  targetScore?: number;
  /** 사람 좌석 (기본 0) */
  you?: Seat;
}

/** ClientAction을 엔진 순수 함수로 적용한다 */
export function applyEngineAction(
  state: GameState,
  seat: Seat,
  action: ClientAction,
  dealOptions: DealOptions = {},
): GameState {
  switch (action.type) {
    case 'decideGrandCall':
      return decideGrandCall(state, seat, action.call);
    case 'submitExchange':
      return submitExchange(state, seat, action.pick);
    case 'decideSmallCall':
      return decideSmallCall(state, seat, action.call);
    case 'playCards':
      return playCards(state, seat, action.cardIds, action.wish !== undefined ? { wish: action.wish } : {});
    case 'pass':
      return pass(state, seat);
    case 'chooseDragonGift':
      return chooseDragonGift(state, seat, action.targetSeat);
    case 'beginNextRound':
      return beginNextRound(state, dealOptions);
  }
}

/** 사람이 결정해야 할 단계인지 (시간 제한·입력 대기 판단용) */
export function phaseNeedsHumanChoice(phase: GamePhase, state: {
  grandDecided: readonly boolean[];
  exchangePicks: readonly unknown[];
  smallDecided: readonly boolean[];
  turnSeat: Seat;
  hands: readonly { length: number }[];
  pendingDragonGift: { seat: Seat } | null;
}, seat: Seat): boolean {
  switch (phase) {
    case 'GRAND_CALL':
      return !state.grandDecided[seat];
    case 'EXCHANGE':
      return state.exchangePicks[seat] === null;
    case 'SMALL_CALL':
      return !state.smallDecided[seat];
    case 'PLAY':
      return state.turnSeat === seat && (state.hands[seat]?.length ?? 0) > 0;
    case 'DRAGON_GIFT':
      return state.pendingDragonGift?.seat === seat;
    default:
      return false;
  }
}

/** 단계별 사람 입력 제한 시간 (서버 기본 타이머와 동일한 값) */
export const OFFLINE_DEADLINE_MS: Readonly<Record<string, number>> = {
  GRAND_CALL: 20_000,
  EXCHANGE: 20_000,
  SMALL_CALL: 20_000,
  PLAY: 25_000,
  DRAGON_GIFT: 15_000,
};

export function offlineDeadlineForPhase(phase: GamePhase): number {
  return OFFLINE_DEADLINE_MS[phase] ?? 20_000;
}

export class OfflineMatch {
  private state: GameState;
  private version = 0;
  private readonly humanSeat: Seat;
  private readonly matchId: string;
  private roundCounter = 0;

  constructor(options: OfflineMatchOptions = {}) {
    this.humanSeat = options.you ?? 0;
    const seed = options.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    this.matchId = `offline-${seed.toString(36)}`;
    this.state = createMatch({
      seed,
      targetScore: options.targetScore ?? 1000,
      dealerSeat: this.humanSeat,
    });
  }

  get id(): string {
    return this.matchId;
  }

  get you(): Seat {
    return this.humanSeat;
  }

  get stateVersion(): number {
    return this.version;
  }

  get phase(): GamePhase {
    return this.state.phase;
  }

  /** 온라인 서버의 `state` 메시지와 동일한 모양의 좌석별 뷰 */
  get view(): PlayerView {
    return getPlayerView(this.state, this.humanSeat);
  }

  /** 테스트/디버그용 엔진 상태 스냅샷 — 직접 변이하지 말 것 */
  peekState(): GameState {
    return this.state;
  }

  /** 사람이 지금 결정해야 하는 상태인지 */
  needsHumanAction(): boolean {
    return phaseNeedsHumanChoice(this.state.phase, this.state, this.humanSeat);
  }

  /** 사람 액션 적용 (규칙 위반은 {ok:false, code}로 반환) */
  applyHumanAction(action: ClientAction): OfflineActionResult {
    try {
      this.state = applyEngineAction(this.state, this.humanSeat, action);
      this.version += 1;
      return { ok: true, view: this.view, stateVersion: this.version };
    } catch (error) {
      if (error instanceof GameRuleError) {
        return { ok: false, code: error.code, message: error.message };
      }
      return {
        ok: false,
        code: 'UNKNOWN',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * 다음에 봇이 할 행동 하나를 고른다.
   * - 사람이 결정해야 하거나(다른 봇의 오프턴 폭탄 외에는) 게임이 끝났으면 null.
   * - PLAY에서 사람 차례일 때는 다른 봇의 오프턴 폭탄 기회를 먼저 확인한다.
   */
  nextBotAction(): { seat: Seat; action: BotAction } | null {
    const s = this.state;
    const bots = SEATS.filter((seat) => seat !== this.humanSeat);

    switch (s.phase) {
      case 'GRAND_CALL': {
        for (const seat of bots) {
          if (s.grandDecided[seat]) continue;
          const action = chooseBotAction(s, seat);
          if (action) return { seat, action };
        }
        return null;
      }
      case 'EXCHANGE': {
        for (const seat of bots) {
          if (s.exchangePicks[seat] !== null) continue;
          const action = chooseBotAction(s, seat);
          if (action) return { seat, action };
        }
        return null;
      }
      case 'SMALL_CALL': {
        for (const seat of bots) {
          if (s.smallDecided[seat]) continue;
          const action = chooseBotAction(s, seat);
          if (action) return { seat, action };
        }
        return null;
      }
      case 'PLAY': {
        if (s.turnSeat !== this.humanSeat) {
          if (s.hands[s.turnSeat].length === 0) return null;
          const action = chooseBotAction(s, s.turnSeat);
          return action ? { seat: s.turnSeat, action } : null;
        }
        // 사람 차례: 다른 봇이 트릭이 살아 있을 때 오프턴 폭탄으로 끼어들 수 있다.
        if (s.currentPlay) {
          for (const seat of bots) {
            if (s.hands[seat].length === 0) continue;
            const action = chooseBotAction(s, seat);
            if (action && action.type === 'playCards') return { seat, action };
          }
        }
        return null;
      }
      case 'DRAGON_GIFT': {
        const seat = s.pendingDragonGift?.seat;
        if (seat !== undefined && seat !== this.humanSeat) {
          const action = chooseBotAction(s, seat);
          return action ? { seat, action } : null;
        }
        return null;
      }
      default:
        return null;
    }
  }

  /** 봇 행동을 하나 적용한다. 적용했으면 true */
  stepBot(): boolean {
    const next = this.nextBotAction();
    if (!next) return false;
    try {
      this.state = applyEngineAction(this.state, next.seat, next.action as ClientAction);
      this.version += 1;
      return true;
    } catch {
      // 봇 휴리스틱이 만든 수가 거부되는 일은 없어야 하지만, 무한 루프를 막기 위해 멈춘다.
      return false;
    }
  }

  /** 사람 입력이 필요하거나 게임이 끝날 때까지 봇을 진행한다 (최대 maxActions) */
  advanceBots(maxActions = 400): number {
    let count = 0;
    while (count < maxActions && this.stepBot()) count += 1;
    return count;
  }

  /** 시간 초과 시 서버와 같은 기본 동작(chooseTimeoutAction)을 적용한다 */
  applyTimeout(): OfflineActionResult | null {
    if (!this.needsHumanAction()) return null;
    const action = chooseTimeoutAction(this.state, this.humanSeat);
    if (!action) return null;
    return this.applyHumanAction(action as ClientAction);
  }

  /** ROUND_END에서 다음 라운드 시작 (사람의 beginNextRound 액션과 동일) */
  beginNextRound(seed?: number): OfflineActionResult {
    try {
      const options: DealOptions = seed !== undefined ? { seed: seed + (this.roundCounter += 1) } : {};
      this.state = beginNextRound(this.state, options);
      this.version += 1;
      return { ok: true, view: this.view, stateVersion: this.version };
    } catch (error) {
      if (error instanceof GameRuleError) return { ok: false, code: error.code, message: error.message };
      return { ok: false, code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error) };
    }
  }
}
