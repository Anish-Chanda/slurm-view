import { useSyncExternalStore } from 'react';
import { selectedSnapshot, subscribeSnapshot } from './base.ts';

// Re-renders the caller whenever the dashboard-wide snapshot changes.
export function useSelectedSnapshot(): string | null {
  return useSyncExternalStore(subscribeSnapshot, selectedSnapshot, () => null);
}
