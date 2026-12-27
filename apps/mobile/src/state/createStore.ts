/**
 * 최소 외부 스토어 (zustand 없이 React useSyncExternalStore와 함께 사용)
 * - 의존성 0, 테스트에서 직접 상태 전이를 검증할 수 있다.
 */

export type StateListener = () => void;

export interface Store<S extends object> {
  getState(): S;
  setState(partial: Partial<S> | ((state: S) => Partial<S>)): void;
  subscribe(listener: StateListener): () => void;
}

export function createStore<S extends object>(initialState: S): Store<S> {
  let state = initialState;
  const listeners = new Set<StateListener>();

  return {
    getState(): S {
      return state;
    },
    setState(partial): void {
      const patch = typeof partial === 'function' ? partial(state) : partial;
      let changed = false;
      for (const key of Object.keys(patch) as (keyof S)[]) {
        if (!Object.is(state[key], patch[key])) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
      state = { ...state, ...patch };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
