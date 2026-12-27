import { describe, expect, it } from 'vitest';

import {
  defaultServerUrl,
  maskedWsUrl,
  normalizeServerUrl,
  toHttpUrl,
  toWsUrl,
} from '../src/net/config';
import { cardFace, colors, comboLabel, pointsLabel, SUIT_THEME, SPECIAL_THEME } from '../src/theme';
import { isValidInviteCode, newActionId, newRequestId, normalizeInviteCode } from '../src/utils/codes';
import {
  formatDuration,
  formatElapsed,
  seatRelationLabel,
  shortId,
  teamRelation,
  tierForMmr,
  tierProgress,
  winRateLabel,
} from '../src/utils/format';
import { makeNormalCard, makeSpecialCard } from '@trickfour/game-engine';

describe('티어/전적 포맷', () => {
  it('MMR 구간별 티어 경계', () => {
    expect(tierForMmr(0).key).toBe('bronze');
    expect(tierForMmr(1099).key).toBe('bronze');
    expect(tierForMmr(1100).key).toBe('silver');
    expect(tierForMmr(1200).key).toBe('silver');
    expect(tierForMmr(1250).key).toBe('gold');
    expect(tierForMmr(1400).key).toBe('platinum');
    expect(tierForMmr(1600).key).toBe('diamond');
    expect(tierForMmr(1800).key).toBe('master');
    expect(tierForMmr(9999).key).toBe('master');
  });

  it('티어 진행도는 0..1 범위이고 최고 티어는 1', () => {
    expect(tierProgress(1100)).toBe(0);
    expect(tierProgress(1200)).toBeCloseTo(100 / 150, 5);
    expect(tierProgress(1250)).toBe(0);
    expect(tierProgress(1800)).toBe(1);
    expect(tierProgress(2500)).toBe(1);
    expect(tierProgress(100)).toBeGreaterThanOrEqual(0);
  });

  it('남은 시간·경과 시간·승률 포맷', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(-100)).toBe('0:00');
    expect(formatDuration(1000)).toBe('0:01');
    expect(formatDuration(2500)).toBe('0:03');
    expect(formatDuration(59000)).toBe('0:59');
    expect(formatDuration(60000)).toBe('1:00');
    expect(formatDuration(61000)).toBe('1:01');

    expect(formatElapsed(0)).toBe('0초');
    expect(formatElapsed(59000)).toBe('59초');
    expect(formatElapsed(60000)).toBe('1분 00초');
    expect(formatElapsed(125000)).toBe('2분 05초');

    expect(winRateLabel(0, 0)).toBe('—');
    expect(winRateLabel(3, 2)).toBe('67%');
    expect(winRateLabel(10, 10)).toBe('100%');
    expect(shortId('guest_abcdefghijkl', 6, 4)).toBe('guest_…ijkl');
    expect(shortId('short')).toBe('short');
  });

  it('좌석 관계 판정 (0·2 / 1·3 팀)', () => {
    expect(teamRelation(0, 0)).toBe('self');
    expect(teamRelation(0, 2)).toBe('partner');
    expect(teamRelation(0, 1)).toBe('opponent');
    expect(teamRelation(0, 3)).toBe('opponent');
    expect(teamRelation(1, 3)).toBe('partner');
    expect(seatRelationLabel(1, 3)).toBe('팀원');
    expect(seatRelationLabel(1, 1)).toBe('나');
    expect(seatRelationLabel(1, 0)).toBe('상대');
  });
});

describe('식별자 · 초대 코드', () => {
  it('newActionId는 UUID v4 형식이고 충돌하지 않는다', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const id = newActionId();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      ids.add(id);
    }
    expect(ids.size).toBe(200);
  });

  it('requestId 형식', () => {
    expect(newRequestId()).toMatch(/^req_[a-z0-9]+_[0-9a-f]{8}$/);
  });

  it('초대 코드 정규화(공백/하이픈 제거 + 대문자)와 검증', () => {
    expect(normalizeInviteCode(' ab c-234 ')).toBe('ABC234');
    expect(isValidInviteCode('abc234')).toBe(true);
    expect(isValidInviteCode('AB C2-34')).toBe(true);
    expect(isValidInviteCode('ABC23')).toBe(false);
    expect(isValidInviteCode('ABC2345')).toBe(false);
    expect(isValidInviteCode('ABC!23')).toBe(false);
  });
});

describe('서버 주소 유틸', () => {
  it('normalizeServerUrl: 프로토콜 보정·후행 슬래시 제거·ws→http', () => {
    expect(normalizeServerUrl('localhost:2567')).toBe('http://localhost:2567');
    expect(normalizeServerUrl('  http://10.0.2.2:2567/ ')).toBe('http://10.0.2.2:2567');
    expect(normalizeServerUrl('ws://192.168.0.5:2567/ws')).toBe('http://192.168.0.5:2567/ws');
    expect(normalizeServerUrl('wss://game.example.com')).toBe('https://game.example.com');
    expect(normalizeServerUrl('https://game.example.com/')).toBe('https://game.example.com');
  });

  it('normalizeServerUrl: 빈 값·잘못된 주소는 오류', () => {
    expect(() => normalizeServerUrl('')).toThrow();
    expect(() => normalizeServerUrl('   ')).toThrow();
    expect(() => normalizeServerUrl('http://')).toThrow();
    expect(() => normalizeServerUrl('ftp://example.com')).toThrow();
    expect(() => normalizeServerUrl('http://bad host:2567')).toThrow();
  });

  it('HTTP/WS URL 생성과 토큰 인코딩', () => {
    expect(toHttpUrl('localhost:2567', '/auth/guest')).toBe('http://localhost:2567/auth/guest');
    expect(toHttpUrl('https://game.example.com/', 'leaderboard?limit=5')).toBe(
      'https://game.example.com/leaderboard?limit=5',
    );
    expect(toWsUrl('http://10.0.2.2:2567', 'tf1.abc+def')).toBe(
      'ws://10.0.2.2:2567/ws?token=tf1.abc%2Bdef',
    );
    expect(toWsUrl('https://game.example.com', 'tok')).toBe('wss://game.example.com/ws?token=tok');
    expect(maskedWsUrl('https://game.example.com')).toBe('wss://game.example.com/ws?token=•••');
    expect(maskedWsUrl('not a url')).toBe('—');
  });

  it('플랫폼별 기본 서버 주소', () => {
    expect(defaultServerUrl('android')).toBe('http://10.0.2.2:2567');
    expect(defaultServerUrl('ios')).toBe('http://localhost:2567');
    expect(defaultServerUrl('web')).toBe('http://localhost:2567');
  });
});

describe('테마 — 자체 문양/특수패 표현', () => {
  it('4문양은 서로 다른 기호·색·한글 라벨을 가진다 (색만으로 구분하지 않음)', () => {
    const suits = Object.values(SUIT_THEME);
    expect(suits).toHaveLength(4);
    expect(new Set(suits.map((s) => s.symbol)).size).toBe(4);
    expect(new Set(suits.map((s) => s.color)).size).toBe(4);
    expect(suits.map((s) => s.label).sort()).toEqual(['구름', '달', '별', '해']);
  });

  it('4문양 색은 카드 면과 WCAG AA(4.5:1) 이상 대비를 가진다', () => {
    const luminance = (hex: string) => {
      const value = hex.replace('#', '');
      const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
      const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    for (const suit of Object.values(SUIT_THEME)) {
      expect(contrast(suit.color, colors.cardFace)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('특수패 4종 라벨과 점수 표시', () => {
    expect(SPECIAL_THEME.MAHJONG.label).toContain('참새');
    expect(SPECIAL_THEME.DOG.short).toBe('개');
    expect(SPECIAL_THEME.PHOENIX.short).toBe('봉황');
    expect(SPECIAL_THEME.DRAGON.short).toBe('용');

    const sun5 = cardFace(makeNormalCard('SUN', 5));
    expect(sun5).toMatchObject({ isSpecial: false, corner: '5', points: 5, symbol: SUIT_THEME.SUN.symbol });
    expect(sun5.name).toBe('해 5');

    const dragon = cardFace(makeSpecialCard('DRAGON'));
    expect(dragon).toMatchObject({ isSpecial: true, points: 25, corner: '용' });
    const phoenix = cardFace(makeSpecialCard('PHOENIX'));
    expect(phoenix.points).toBe(-25);
    expect(cardFace(makeNormalCard('MOON', 13)).points).toBe(10);
    expect(cardFace(makeNormalCard('STAR', 11)).corner).toBe('J');
    expect(cardFace(makeNormalCard('CLOUD', 14)).corner).toBe('A');
    expect(cardFace(makeNormalCard('SUN', 4)).points).toBe(0);
  });

  it('족보 라벨과 점수 표시 문자열', () => {
    expect(comboLabel('BOMB_FOUR')).toBe('포카드 폭탄');
    expect(comboLabel('PAIR_SEQUENCE')).toBe('연속 페어');
    expect(pointsLabel(0)).toBeNull();
    expect(pointsLabel(10)).toBe('+10');
    expect(pointsLabel(-25)).toBe('-25');
    expect(colors.bg).toBeTruthy();
  });
});
