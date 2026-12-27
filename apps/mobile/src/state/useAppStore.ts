import { useSyncExternalStore } from 'react';

import { appController } from './appController';
import type { AppState } from './appState';

const subscribe = (onChange: () => void): (() => void) => appController.store.subscribe(onChange);
const getSnapshot = (): AppState => appController.store.getState();

/** 앱 전역 상태 구독 훅 (useSyncExternalStore 기반) */
export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
