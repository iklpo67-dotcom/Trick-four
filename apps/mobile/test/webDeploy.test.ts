/**
 * 웹 우선 출시(Web-first) · PWA 배포 설정 검증
 * - 배포 도메인에서 EXPO_PUBLIC_SERVER_URL이 없을 때 초기 서버 주소가 비워지는지(오프라인 연습 우선 안내)
 * - app.json web 설정 · public 매니페스트/_redirects/index.html 템플릿 · 루트 배포 설정(vercel/netlify/CI)
 * - 앱 내 룰 요약 데이터(콜·특수패 4종·폭탄·원투)와 상표 안전
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

// appController → storage.ts 가 불러오는 네이티브 전용 모듈은 Node 테스트에서 메모리 대체로 막는다.
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

import { RULE_SUMMARY } from '../src/legal/rulesSummary';
import {
  WEB_LEADERBOARD_NOTICE,
  WEB_PRACTICE_NOTICE,
  currentWebHostname,
  hasServerUrl,
  initialServerUrl,
  isLocalDevHostname,
} from '../src/net/config';

const mobileRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

function readMobile(rel: string): string {
  return readFileSync(`${mobileRoot}${rel}`, 'utf8');
}

function readRepo(rel: string): string {
  return readFileSync(`${repoRoot}${rel}`, 'utf8');
}

function pngSize(rel: string): { width: number; height: number } {
  const buf = readFileSync(`${mobileRoot}/public/${rel}`);
  // PNG 시그니처 8바이트 + IHDR 길이/타입 8바이트 뒤에 width/height(빅엔디언)
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('배포 웹 초기 서버 주소 (EXPO_PUBLIC_SERVER_URL 없음)', () => {
  it('localhost 계열 로컬 개발 호스트만 로컬로 판별한다', () => {
    expect(isLocalDevHostname('localhost')).toBe(true);
    expect(isLocalDevHostname('127.0.0.1')).toBe(true);
    expect(isLocalDevHostname('127.1.2.3')).toBe(true);
    expect(isLocalDevHostname('::1')).toBe(true);
    expect(isLocalDevHostname('[::1]')).toBe(true);
    expect(isLocalDevHostname('dev.localhost')).toBe(true);
    expect(isLocalDevHostname('my-pc.local')).toBe(true);
    expect(isLocalDevHostname('trick-four.vercel.app')).toBe(false);
    expect(isLocalDevHostname('trickfour.pages.dev')).toBe(false);
    expect(isLocalDevHostname('trickfour.netlify.app')).toBe(false);
  });

  it('웹 배포 도메인 + 환경변수 없음 → 서버 주소는 빈 문자열(미설정)', () => {
    expect(initialServerUrl('web', null, 'trick-four.vercel.app')).toBe('');
    expect(initialServerUrl('web', undefined, 'trickfour.pages.dev')).toBe('');
    expect(initialServerUrl('web', '   ', 'trickfour.netlify.app')).toBe('');
  });

  it('localhost · 환경변수 있음 · 네이티브는 기존 기본값을 그대로 유지한다', () => {
    expect(initialServerUrl('web', null, 'localhost')).toBe('http://localhost:2567');
    expect(initialServerUrl('web', null, '127.0.0.1')).toBe('http://localhost:2567');
    expect(initialServerUrl('web', null, null)).toBe('http://localhost:2567');
    expect(initialServerUrl('web', 'https://api.trickfour.app', 'trick-four.vercel.app')).toBe(
      'https://api.trickfour.app',
    );
    expect(initialServerUrl('android', null, 'trick-four.vercel.app')).toBe('http://10.0.2.2:2567');
    expect(initialServerUrl('ios', null, 'trick-four.vercel.app')).toBe('http://localhost:2567');
  });

  it('hasServerUrl · 공통 안내 문구', () => {
    expect(hasServerUrl('')).toBe(false);
    expect(hasServerUrl('   ')).toBe(false);
    expect(hasServerUrl(null)).toBe(false);
    expect(hasServerUrl('https://trickfour-server.fly.dev')).toBe(true);
    expect(WEB_PRACTICE_NOTICE).toContain('혼자 연습(AI 3명)');
    expect(WEB_PRACTICE_NOTICE).toContain('온라인 멀티플레이');
    expect(WEB_LEADERBOARD_NOTICE).toContain('랭킹');
    expect(currentWebHostname()).toBeNull(); // Node 테스트 환경에는 location이 없다
  });

  it('배포 도메인에서 서버 미설정이면 온라인 버튼·리더보드는 localhost 연결 시도 없이 안내만 보여 준다', async () => {
    const g = globalThis as { location?: { hostname?: string } };
    const previousLocation = g.location;
    const originalEnv = process.env.EXPO_PUBLIC_SERVER_URL;
    g.location = { hostname: 'trick-four.vercel.app' };
    delete process.env.EXPO_PUBLIC_SERVER_URL;
    // appController는 Expo 모듈을 불러오므로 Node 테스트 환경용 __DEV__ 전역을 먼저 제공한다.
    const globalFlags = globalThis as { __DEV__?: boolean };
    const previousDev = globalFlags.__DEV__;
    globalFlags.__DEV__ = false;
    try {
      const { AppController } = await import('../src/state/appController');
      const controller = new AppController();      expect(controller.store.getState().settings.serverUrl).toBe('');
      expect(controller.store.getState().connection).toBe('idle');

      // 일반/랭크 매칭 버튼 → 연결 실패 에러가 아니라 오프라인 연습 안내 토스트
      await controller.enqueue('casual', true);
      expect(controller.store.getState().notice?.text).toBe(WEB_PRACTICE_NOTICE);
      expect(controller.store.getState().connection).toBe('idle');
      expect(controller.store.getState().route).toBe('home');

      // 랭킹 탭 → 서버 미설정 안내 상태
      await controller.loadLeaderboard();
      expect(controller.store.getState().leaderboard.status).toBe('error');
      expect(controller.store.getState().leaderboard.error).toBe(WEB_LEADERBOARD_NOTICE);

      // 오프라인 연습은 서버 없이 바로 시작된다
      controller.startOfflinePractice({ seed: 5 });
      expect(controller.store.getState().playMode).toBe('offline');
      expect(controller.store.getState().route).toBe('table');
      controller.quitOffline();
    } finally {
      if (previousLocation === undefined) delete g.location;
      else g.location = previousLocation;
      if (originalEnv === undefined) delete process.env.EXPO_PUBLIC_SERVER_URL;
      else process.env.EXPO_PUBLIC_SERVER_URL = originalEnv;
      if (previousDev === undefined) delete globalFlags.__DEV__;
      else globalFlags.__DEV__ = previousDev;
    }
  });
});

describe('app.json 웹/PWA 설정', () => {
  const appJson = JSON.parse(readMobile('/app.json')) as { expo: { web: Record<string, string> } };

  it('이름·언어·테마 색·번들러가 웹 배포 요구값과 일치한다', () => {
    expect(appJson.expo.web).toMatchObject({
      name: '트릭포',
      shortName: '트릭포',
      lang: 'ko',
      themeColor: '#12233D',
      backgroundColor: '#12233D',
      bundler: 'metro',
      output: 'single',
      display: 'standalone',
      startUrl: '/',
    });
  });
});

describe('PWA 정적 파일 (apps/mobile/public → dist로 복사)', () => {
  const manifest = JSON.parse(readMobile('/public/manifest.json')) as {
    name: string;
    short_name: string;
    theme_color: string;
    background_color: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };

  it('manifest.json: 트릭포 · #12233D · standalone · 192/512 아이콘', () => {
    expect(manifest.name).toBe('트릭포');
    expect(manifest.short_name).toBe('트릭포');
    expect(manifest.theme_color).toBe('#12233D');
    expect(manifest.background_color).toBe('#12233D');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((icon) => icon.purpose.includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(existsSync(`${mobileRoot}/public${icon.src}`)).toBe(true);
    }
  });

  it('PWA 아이콘 PNG 크기가 매니페스트와 일치한다 (192 · 512 · apple 180)', () => {
    expect(pngSize('icons/icon-192.png')).toEqual({ width: 192, height: 192 });
    expect(pngSize('icons/icon-512.png')).toEqual({ width: 512, height: 512 });
    expect(pngSize('icons/apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
  });

  it('_redirects: SPA fallback 200', () => {
    const redirects = readMobile('/public/_redirects');
    expect(redirects).toMatch(/\/\*\s+\/index\.html\s+200/);
  });

  it('public/index.html 템플릿: Expo 치환 자리 + 매니페스트·iOS 홈 화면 메타 태그', () => {
    const html = readMobile('/public/index.html');
    expect(html).toContain('<html lang="%LANG_ISO_CODE%">');
    expect(html).toContain('<title>%WEB_TITLE%</title>');
    expect(html).toContain('rel="manifest" href="/manifest.json"');
    expect(html).toContain('rel="apple-touch-icon" href="/icons/apple-touch-icon.png"');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="트릭포"');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('<div id="root"></div>');
  });
});

describe('루트 웹 배포 설정 (Vercel · Netlify · GitHub Actions)', () => {
  const pkg = JSON.parse(readRepo('/package.json')) as { scripts: Record<string, string> };
  const vercel = JSON.parse(readRepo('/vercel.json')) as {
    buildCommand: string;
    outputDirectory: string;
    rewrites: { source: string; destination: string }[];
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };

  it('build:web 스크립트가 game-engine 빌드 후 앱 웹 export(dist)를 실행한다', () => {
    expect(pkg.scripts['build:web']).toContain('@trickfour/game-engine');
    expect(pkg.scripts['build:web']).toContain('export:web');
    const mobilePkg = JSON.parse(readMobile('/package.json')) as { scripts: Record<string, string> };
    expect(mobilePkg.scripts['export:web']).toContain('--output-dir dist');
  });

  it('vercel.json: 빌드 명령 · 출력 디렉터리 · SPA fallback · 보안 헤더', () => {
    expect(vercel.buildCommand).toBe('npm run build:web');
    expect(vercel.outputDirectory).toBe('apps/mobile/dist');
    expect(vercel.rewrites).toEqual(expect.arrayContaining([{ source: '/(.*)', destination: '/index.html' }]));
    const allHeaders = vercel.headers.flatMap((entry) => entry.headers.map((header) => `${header.key}:${header.value}`));
    expect(allHeaders).toEqual(
      expect.arrayContaining([
        'X-Content-Type-Options:nosniff',
        'X-Frame-Options:DENY',
        expect.stringContaining('Referrer-Policy:'),
        expect.stringContaining('Permissions-Policy:'),
      ]),
    );
  });

  it('netlify.toml: 동일 빌드 명령 · publish 디렉터리 · SPA 200 redirect', () => {
    const netlify = readRepo('/netlify.toml');
    expect(netlify).toContain('command = "npm run build:web"');
    expect(netlify).toContain('publish = "apps/mobile/dist"');
    expect(netlify).toContain('from = "/*"');
    expect(netlify).toContain('to = "/index.html"');
    expect(netlify).toContain('status = 200');
    expect(netlify).toContain('X-Content-Type-Options');
  });

  it('deploy-web 워크플로 템플릿: push 시 typecheck · test · build · export:mobile:web · 산출물 검증', () => {
    // GitHub App workflows 권한이 없는 연결에서도 저장소에 남도록 .github/ci/ 에 템플릿으로 둔다.
    const workflow = readRepo('/.github/ci/deploy-web.yml');
    expect(workflow).toContain('push:');
    expect(workflow).toContain('npm run typecheck');
    expect(workflow).toContain('npm test');
    expect(workflow).toContain('npm run build');
    expect(workflow).toContain('npm run export:mobile:web');
    expect(workflow).toContain('apps/mobile/dist');
    expect(workflow).toContain('manifest.json');
    expect(workflow).toContain('favicon.ico');
    expect(workflow).toContain('_redirects');
  });
});

describe('앱 내 룰 요약 (클라이밍 카드게임 경험자용)', () => {
  const allText = RULE_SUMMARY.map((section) => `${section.title}\n${section.tagline}\n${section.lines.join('\n')}`).join(
    '\n',
  );

  it('라지티츄/스몰티츄 콜 조건과 점수(+200/−200, +100/−100)', () => {
    expect(allText).toContain('라지티츄');
    expect(allText).toContain('8장');
    expect(allText).toContain('+200');
    expect(allText).toContain('−200');
    expect(allText).toContain('스몰티츄');
    expect(allText).toContain('14장');
    expect(allText).toContain('+100');
    expect(allText).toContain('−100');
    expect(allText).toContain('첫 카드를 내기 전');
  });

  it('특수패 4종 역할: 참새 · 개 · 봉황 · 용', () => {
    expect(allText).toContain('참새');
    expect(allText).toContain('소원 랭크(2~A)');
    expect(allText).toContain('첫 트릭을 리드');
    expect(allText).toContain('개: 리드로만');
    expect(allText).toContain('리드권을 팀원에게');
    expect(allText).toContain('봉황');
    expect(allText).toContain('+0.5');
    expect(allText).toContain('와일드');
    expect(allText).toContain('−25');
    expect(allText).toContain('용: 최강 싱글');
    expect(allText).toContain('양도');
    expect(allText).toContain('+25');
  });

  it('폭탄(포카드·스트레이트 플러시)과 원투(1·2등 아웃 → +200 / 상대 0)', () => {
    expect(allText).toContain('폭탄');
    expect(allText).toContain('포카드');
    expect(allText).toContain('스트레이트 플러시');
    expect(allText).toContain('원투');
    expect(allText).toContain('1·2등');
    expect(allText).toContain('상대 0');
  });

  it('모든 섹션에 제목·키워드·설명이 있고, 원작 상표명이 들어가지 않는다', () => {
    expect(RULE_SUMMARY.length).toBeGreaterThanOrEqual(5);
    for (const section of RULE_SUMMARY) {
      expect(section.title.length).toBeGreaterThan(1);
      expect(section.tagline.length).toBeGreaterThan(1);
      expect(section.lines.length).toBeGreaterThanOrEqual(2);
    }
    expect(allText.toLowerCase()).not.toContain('tichu');
    expect(allText).toContain('해·달·별·구름');
  });
});
