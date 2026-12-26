/**
 * 시드 기반 난수/셔플 유틸.
 * 게임 엔진은 순수 함수로 유지하기 위해 난수를 주입받는다.
 * 실서버에서는 crypto 기반 RNG를 주입하고, 테스트/리플레이에서는 시드 RNG를 사용한다.
 */
export type Rng = () => number;

/** mulberry32: 테스트·리플레이용 결정적 PRNG */
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates 셔플 (원본 배열을 변경하지 않는다) */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}
