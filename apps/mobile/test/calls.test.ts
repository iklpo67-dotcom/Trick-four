/**
 * 콜(스몰티츄 / 라지티츄) 표시 유틸 및 선언 알림 테스트
 * - 엔진 enum(GRAND/SMALL)은 그대로, 사용자 표시 명칭만 스몰티츄/라지티츄
 * - 새 선언 감지 → 토스트 알림 문구
 * - 오프라인 연습에서 교환 직후 PLAY 진입 → 내가 스몰티츄 선언 시 즉시 알림
 */

import { describe, expect, it, vi } from 'vitest';

import type { PlayerView } from '@trickfour/game-engine';

vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

import { OfflineMatch } from '../src/state/offlineMatch';
import { CALL_FELT, CALL_VISUAL, activeCalls, callFeltTheme, callNoticeText, callOfSeat, callerDisplay, newlyDeclaredCalls } from '../src/utils/calls';

function viewWithCalls(view: PlayerView, patch: Partial<Pick<PlayerView, 'grandCalls' | 'smallCalls'>>): PlayerView {
  return { ...view, ...patch } as PlayerView;
}

describe('calls 유틸', () => {
  it('표시 명칭은 라지티츄 / 스몰티츄이고 아이콘이 붙는다', () => {
    expect(CALL_VISUAL.GRAND.label).toBe('라지티츄');
    expect(CALL_VISUAL.GRAND.badge).toBe('🔥 라지티츄');
    expect(CALL_VISUAL.SMALL.label).toBe('스몰티츄');
    expect(CALL_VISUAL.SMALL.badge).toBe('★ 스몰티츄');
    expect(CALL_VISUAL.GRAND.points).toContain('+200');
    expect(CALL_VISUAL.SMALL.points).toContain('+100');
  });

  it('activeCalls는 라지티츄를 먼저, 좌석 순으로 돌려준다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const base = match.view;
    const view = viewWithCalls(base, {
      grandCalls: [false, false, true, false],
      smallCalls: [true, false, false, true],
    });
    expect(callOfSeat(view, 2)).toBe('GRAND');
    expect(callOfSeat(view, 0)).toBe('SMALL');
    expect(callOfSeat(view, 1)).toBeNull();
    expect(activeCalls(view)).toEqual([
      { seat: 2, kind: 'GRAND' },
      { seat: 0, kind: 'SMALL' },
      { seat: 3, kind: 'SMALL' },
    ]);
  });

  it('newlyDeclaredCalls는 같은 라운드에서 새로 켜진 선언만 감지한다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const base = viewWithCalls(match.view, {
      grandCalls: [false, false, false, false],
      smallCalls: [false, false, false, false],
    });
    expect(newlyDeclaredCalls(null, base)).toEqual([]);
    expect(newlyDeclaredCalls(base, base)).toEqual([]);
    const grand = viewWithCalls(base, { grandCalls: [true, false, false, false] });
    expect(newlyDeclaredCalls(base, grand)).toEqual([{ seat: 0, kind: 'GRAND' }]);
    const small = viewWithCalls(grand, { smallCalls: [false, false, false, true] });
    expect(newlyDeclaredCalls(grand, small)).toEqual([{ seat: 3, kind: 'SMALL' }]);
    // 라운드가 바뀌면 기존 선언을 새 선언으로 알리지 않는다
    expect(newlyDeclaredCalls(base, { ...small, roundNumber: small.roundNumber + 1 })).toEqual([]);
  });

  it('알림 문구: 내 선언과 다른 사람 선언을 구분한다', () => {
    const nameOf = (seat: number) => ['나', 'AI 달', 'AI 별', 'AI 구름'][seat] ?? `플레이어 ${seat + 1}`;
    const relationOf = (seat: number) => (seat === 0 ? '나' : seat === 2 ? '팀원' : '상대');
    expect(callNoticeText({ seat: 0, kind: 'SMALL' }, 0, nameOf, relationOf)).toContain('스몰티츄');
    expect(callNoticeText({ seat: 0, kind: 'SMALL' }, 0, nameOf, relationOf)).toContain('내가');
    const other = callNoticeText({ seat: 1, kind: 'SMALL' }, 0, nameOf, relationOf);
    expect(other).toContain('AI 달(상대)');
    expect(other).toContain('★ 스몰티츄');
    expect(other).toContain('선언했습니다');
    const grand = callNoticeText({ seat: 2, kind: 'GRAND' }, 0, nameOf, relationOf);
    expect(grand).toContain('AI 별(팀원)');
    expect(grand).toContain('🔥 라지티츄');
    expect(callerDisplay(0, 0, nameOf, relationOf)).toBe('나');
    expect(callerDisplay(1, 0, nameOf, relationOf)).toBe('AI 달(상대)');
  });
});

describe('callFeltTheme — 콜 선언 시 테이블 배경색 테마', () => {
  it('선언이 없으면 null을 돌려 기본 펠트 색을 유지한다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const view = viewWithCalls(match.view, {
      grandCalls: [false, false, false, false],
      smallCalls: [false, false, false, false],
    });
    expect(callFeltTheme(view)).toBeNull();
    expect(callFeltTheme(null)).toBeNull();
    expect(callFeltTheme(undefined)).toBeNull();
  });

  it('스몰티츄만 선언되면 네이비/스카이 테마를 돌려준다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const view = viewWithCalls(match.view, {
      grandCalls: [false, false, false, false],
      smallCalls: [false, true, false, false],
    });
    expect(callFeltTheme(view)).toEqual({ backgroundColor: '#0D2538', borderColor: '#38BDF8' });
    expect(callFeltTheme(view)).toBe(CALL_FELT.SMALL);
  });

  it('라지티츄만 선언되면 버건디/골드 테마를 돌려준다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const view = viewWithCalls(match.view, {
      grandCalls: [false, false, false, true],
      smallCalls: [false, false, false, false],
    });
    expect(callFeltTheme(view)).toEqual({ backgroundColor: '#2B1410', borderColor: '#D97706' });
    expect(callFeltTheme(view)).toBe(CALL_FELT.GRAND);
  });

  it('스몰티츄와 라지티츄가 동시에 있으면 라지티츄 테마가 우선한다', () => {
    const match = new OfflineMatch({ seed: 5 });
    const view = viewWithCalls(match.view, {
      grandCalls: [false, false, true, false],
      smallCalls: [true, false, false, true],
    });
    expect(callFeltTheme(view)).toBe(CALL_FELT.GRAND);
    expect(callFeltTheme(view)?.backgroundColor).not.toBe(CALL_FELT.SMALL.backgroundColor);
    // 기본 다크 그린 펠트(#0E2B23)와도 분명히 다르다
    expect(callFeltTheme(view)?.backgroundColor).not.toBe('#0E2B23');
  });
});

describe('오프라인 연습 — 교환 직후 PLAY에서 스몰티츄 선언 알림', () => {
  it('내가 스몰티츄를 선언하면 상태 버전·뷰에 반영되고 즉시 토스트가 뜬다', async () => {
    vi.useFakeTimers();
    const globalFlags = globalThis as { __DEV__?: boolean };
    const previousDev = globalFlags.__DEV__;
    globalFlags.__DEV__ = false;
    try {
      const { AppController } = await import('../src/state/appController');
      const controller = new AppController();
      controller.startOfflinePractice({ seed: 21 });

      // 라지티츄 안 함 → 봇들이 결정할 때까지 진행
      expect(controller.sendAction({ type: 'decideGrandCall', call: false })).toBe(true);
      for (let i = 0; i < 8 && controller.store.getState().match?.view?.phase !== 'EXCHANGE'; i += 1) {
        await vi.advanceTimersByTimeAsync(1100);
      }
      const exchangeView = controller.store.getState().match!.view!;
      expect(exchangeView.phase).toBe('EXCHANGE');

      const hand = exchangeView.hand;
      expect(
        controller.sendAction({
          type: 'submitExchange',
          pick: { toNext: hand[0]!.id, toPartner: hand[1]!.id, toPrevious: hand[2]!.id },
        }),
      ).toBe(true);
      // 봇들도 교환을 마치면 별도 스몰티츄 대기 단계 없이 바로 PLAY로 들어간다
      for (let i = 0; i < 8 && controller.store.getState().match?.view?.phase !== 'PLAY'; i += 1) {
        await vi.advanceTimersByTimeAsync(1100);
      }
      const playView = controller.store.getState().match!.view!;
      expect(playView.phase).toBe('PLAY');
      expect(playView.legal.canCallSmall).toBe(true);

      const versionBefore = controller.store.getState().match!.stateVersion;
      const declared = controller.sendAction({ type: 'decideSmallCall', call: true });
      expect(declared).toBe(true);
      const after = controller.store.getState().match!;
      expect(after.stateVersion).toBe(versionBefore + 1);
      expect(after.view!.smallCalls[0]).toBe(true);
      expect(after.view!.legal.canCallSmall).toBe(false);

      // 즉시 토스트 알림 + 활성 콜 현황에 '나'의 스몰티츄가 잡힌다
      const notice = controller.store.getState().notice;
      expect(notice?.text).toContain('스몰티츄');
      expect(notice?.text).toContain('선언');
      expect(activeCalls(after.view!)).toEqual(
        expect.arrayContaining([{ seat: 0, kind: 'SMALL' }]),
      );

      controller.quitOffline();
    } finally {
      vi.useRealTimers();
      if (previousDev === undefined) delete globalFlags.__DEV__;
      else globalFlags.__DEV__ = previousDev;
    }
  });
});
