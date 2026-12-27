/**
 * ClanStore 로컬 구현
 * - InMemoryClanStore: 프로세스 메모리 (테스트·기본값)
 * - JsonFileClanStore: JSON 파일 원자적 저장 (로컬 실행 시 재시작해도 클랜·리그 유지)
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { emptyClanSnapshot, type ClanSnapshot, type ClanStore } from './types.js';
import type { StoreKind } from '../persistence/types.js';

function sanitizeSnapshot(parsed: Partial<ClanSnapshot> | null | undefined): ClanSnapshot {
  const base = emptyClanSnapshot();
  if (!parsed || typeof parsed !== 'object') return base;
  return {
    clans: parsed.clans && typeof parsed.clans === 'object' ? parsed.clans : base.clans,
    members: parsed.members && typeof parsed.members === 'object' ? parsed.members : base.members,
    requests: parsed.requests && typeof parsed.requests === 'object' ? parsed.requests : base.requests,
    leagues: parsed.leagues && typeof parsed.leagues === 'object' ? parsed.leagues : base.leagues,
    postseason: parsed.postseason && typeof parsed.postseason === 'object' ? parsed.postseason : base.postseason,
    hallOfFame: parsed.hallOfFame && typeof parsed.hallOfFame === 'object' ? parsed.hallOfFame : base.hallOfFame,
  };
}

export class InMemoryClanStore implements ClanStore {
  readonly kind: StoreKind = 'memory';
  protected snapshot: ClanSnapshot;

  constructor(snapshot?: ClanSnapshot) {
    this.snapshot = snapshot ?? emptyClanSnapshot();
  }

  read(): ClanSnapshot {
    return structuredClone(this.snapshot);
  }

  commit(snapshot: ClanSnapshot): void {
    this.snapshot = structuredClone(snapshot);
    this.persist();
  }

  protected persist(): void {
    // 인메모리 구현은 저장할 곳이 없다. JsonFileClanStore 가 덮어쓴다.
  }

  /** 테스트/디버그용 */
  exportSnapshot(): ClanSnapshot {
    return structuredClone(this.snapshot);
  }
}

export class JsonFileClanStore extends InMemoryClanStore {
  override readonly kind: StoreKind = 'json';

  constructor(private readonly filePath: string) {
    super(loadClanSnapshot(filePath));
  }

  protected override persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(this.snapshot, null, 2), 'utf8');
    renameSync(tmpPath, this.filePath);
  }
}

export function loadClanSnapshot(filePath: string): ClanSnapshot {
  if (!existsSync(filePath)) return emptyClanSnapshot();
  const raw = readFileSync(filePath, 'utf8');
  if (raw.trim() === '') return emptyClanSnapshot();
  try {
    return sanitizeSnapshot(JSON.parse(raw) as Partial<ClanSnapshot>);
  } catch {
    return emptyClanSnapshot();
  }
}
