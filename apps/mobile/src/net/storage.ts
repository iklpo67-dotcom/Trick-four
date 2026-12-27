/**
 * 실제 기기용 저장소 팩토리
 * - expo-secure-store(네이티브 키체인/키스토어) → 웹 localStorage → 메모리 순으로 대체
 */

import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { createDeviceStorage, type StorageAdapter, type WebStorageLike } from './storageCore';

function getWebStorage(): WebStorageLike | null {
  if (Platform.OS !== 'web') return null;
  try {
    const candidate = (globalThis as { localStorage?: WebStorageLike }).localStorage;
    if (candidate && typeof candidate.getItem === 'function') return candidate;
  } catch {
    /* 접근 불가 */
  }
  return null;
}

export async function createDefaultStorage(): Promise<StorageAdapter> {
  const webStorage = getWebStorage();
  if (!webStorage) {
    return createDeviceStorage({ secureStore: SecureStore });
  }
  // 웹에서는 SecureStore가 비활성(빈 구현)이므로 localStorage를 우선 사용한다.
  return createDeviceStorage({ secureStore: null, webStorage });
}

export type { StorageAdapter } from './storageCore';
