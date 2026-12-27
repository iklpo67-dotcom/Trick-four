/**
 * 세션/설정 저장 어댑터 코어 (React Native 의존 없음 — 단위 테스트 대상)
 *
 * 실제 기기에서는 expo-secure-store(암호화 저장소)를 쓰고,
 * 웹/미지원 환경에서는 localStorage 또는 메모리 저장소로 안전하게 대체한다.
 */

export interface StorageAdapter {
  readonly kind: string;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export const STORAGE_KEYS = {
  session: 'trickfour.session',
  settings: 'trickfour.settings',
  profile: 'trickfour.profile',
} as const;

/** 메모리 저장소 (fallback — 앱 종료 시 사라짐) */
export class MemoryStorage implements StorageAdapter {
  readonly kind = 'memory';
  private readonly map = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

export interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage 기반 저장소 (웹 미리보기용 — non-secret 설정/프로필만 저장 권장) */
export class WebStorageAdapter implements StorageAdapter {
  readonly kind = 'localStorage';

  constructor(private readonly storage: WebStorageLike) {}

  async getItem(key: string): Promise<string | null> {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    try {
      this.storage.setItem(key, value);
    } catch {
      /* 용량 초과/프라이빗 모드 등은 무시 */
    }
  }

  async removeItem(key: string): Promise<void> {
    try {
      this.storage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  isAvailableAsync?: () => Promise<boolean>;
}

/** expo-secure-store 래퍼 (값은 기기 키체인/키스토어로 암호화 저장) */
export class SecureStoreAdapter implements StorageAdapter {
  readonly kind = 'secure-store';

  constructor(private readonly secure: SecureStoreLike) {}

  async getItem(key: string): Promise<string | null> {
    try {
      return await this.secure.getItemAsync(key);
    } catch {
      return null;
    }
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.secure.setItemAsync(key, value);
  }

  async removeItem(key: string): Promise<void> {
    try {
      await this.secure.deleteItemAsync(key);
    } catch {
      /* ignore */
    }
  }
}

export interface DeviceStorageDeps {
  secureStore?: SecureStoreLike | null;
  webStorage?: WebStorageLike | null;
}

/**
 * 환경에 맞는 저장소 선택:
 * 1) secureStore가 사용 가능하면 SecureStoreAdapter
 * 2) 웹이면 WebStorageAdapter(localStorage)
 * 3) 그 외에는 MemoryStorage (안전 fallback — 저장 실패해도 앱은 동작)
 */
export async function createDeviceStorage(deps: DeviceStorageDeps): Promise<StorageAdapter> {
  const secure = deps.secureStore ?? null;
  if (secure) {
    try {
      const available = secure.isAvailableAsync ? await secure.isAvailableAsync() : true;
      if (available) return new SecureStoreAdapter(secure);
    } catch {
      /* 다음 fallback */
    }
  }
  if (deps.webStorage) return new WebStorageAdapter(deps.webStorage);
  return new MemoryStorage();
}

/** JSON 값 읽기 (파싱 실패/없음 → null) */
export async function loadJson<T>(storage: StorageAdapter, key: string): Promise<T | null> {
  try {
    const raw = await storage.getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** JSON 값 쓰기 (serialize 실패는 false) */
export async function saveJson(storage: StorageAdapter, key: string, value: unknown): Promise<boolean> {
  try {
    await storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
