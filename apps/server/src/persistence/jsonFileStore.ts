/**
 * JSON 파일 영속 MatchStore (로컬 개발/단일 인스턴스용)
 * - 기동 시 파일을 읽고, 변경 때마다 임시 파일에 쓰고 rename으로 원자적 교체한다.
 * - 다중 인스턴스 운영에서는 Supabase PostgreSQL 구현(/sql/001_init.sql)으로 교체한다.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { InMemoryMatchStore, emptySnapshot, type StoreSnapshot } from './inMemoryStore.js';

export class JsonFileMatchStore extends InMemoryMatchStore {
  override readonly kind = 'json' as const;

  constructor(private readonly filePath: string) {
    super(loadSnapshot(filePath));
  }

  protected override persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(this.snapshot, null, 2), 'utf8');
    renameSync(tmpPath, this.filePath);
  }
}

function loadSnapshot(filePath: string): StoreSnapshot {
  if (!existsSync(filePath)) return emptySnapshot();
  const raw = readFileSync(filePath, 'utf8');
  if (raw.trim() === '') return emptySnapshot();
  const parsed = JSON.parse(raw) as Partial<StoreSnapshot>;
  return {
    ratings: parsed.ratings ?? {},
    matches: parsed.matches ?? {},
    ratingEvents: parsed.ratingEvents ?? [],
    finalized: parsed.finalized ?? {},
    nextEventId: parsed.nextEventId ?? (parsed.ratingEvents?.length ?? 0) + 1,
  };
}
