import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { motion } from '@/lib/design-tokens';
import { hapticLight, hapticSuccess } from '@/lib/haptics';

export type PendingUndoItem<T> = {
  id: string;
  item: T;
  index: number;
  label: string;
  expiresAt: number;
};

type QueuedEntry<T> = PendingUndoItem<T> & {
  onCommit: (item: T) => Promise<void> | void;
  timer: ReturnType<typeof setTimeout>;
  settled: boolean;
};

/**
 * Coordinates reversible UI removals (archive, dismiss, remove) with a 6s undo window.
 * Safety contract:
 *  - Commits when the countdown ends
 *  - Flushes pending commits immediately on screen blur, component unmount, or AppState background/inactive
 *  - Audit logs must run strictly inside `onCommit` (never optimistically before commit)
 */
export function useUndoableAction<T>(windowMs: number = motion.durations.undoWindow) {
  const queueRef = useRef<Map<string, QueuedEntry<T>>>(new Map());
  const [activeToast, setActiveToast] = useState<PendingUndoItem<T> | null>(null);

  const syncToast = useCallback(() => {
    const entries = Array.from(queueRef.current.values()).filter((e) => !e.settled);
    if (entries.length === 0) {
      setActiveToast(null);
    } else {
      const latest = entries[entries.length - 1];
      setActiveToast({
        id: latest.id,
        item: latest.item,
        index: latest.index,
        label: latest.label,
        expiresAt: latest.expiresAt,
      });
    }
  }, []);

  const commitEntry = useCallback(
    async (id: string) => {
      const entry = queueRef.current.get(id);
      if (!entry || entry.settled) return;
      entry.settled = true;
      clearTimeout(entry.timer);
      queueRef.current.delete(id);
      syncToast();
      try {
        await entry.onCommit(entry.item);
        hapticSuccess();
      } catch (err) {
        console.warn('[AEGIS] Undoable commit failed:', err);
      }
    },
    [syncToast],
  );

  const flushAll = useCallback(() => {
    const ids = Array.from(queueRef.current.keys());
    for (const id of ids) {
      void commitEntry(id);
    }
  }, [commitEntry]);

  const scheduleAction = useCallback(
    (params: {
      id: string;
      item: T;
      index: number;
      label: string;
      onCommit: (item: T) => Promise<void> | void;
    }) => {
      hapticLight();
      const existing = queueRef.current.get(params.id);
      if (existing) {
        clearTimeout(existing.timer);
        queueRef.current.delete(params.id);
      }
      const expiresAt = Date.now() + windowMs;
      const timer = setTimeout(() => {
        void commitEntry(params.id);
      }, windowMs);

      queueRef.current.set(params.id, {
        id: params.id,
        item: params.item,
        index: params.index,
        label: params.label,
        expiresAt,
        onCommit: params.onCommit,
        timer,
        settled: false,
      });
      syncToast();
    },
    [commitEntry, syncToast, windowMs],
  );

  const undo = useCallback(
    (id?: string): PendingUndoItem<T> | null => {
      const targetId = id ?? activeToast?.id;
      if (!targetId) return null;
      const entry = queueRef.current.get(targetId);
      if (!entry || entry.settled) return null;
      entry.settled = true;
      clearTimeout(entry.timer);
      queueRef.current.delete(targetId);
      syncToast();
      hapticSuccess();
      return {
        id: entry.id,
        item: entry.item,
        index: entry.index,
        label: entry.label,
        expiresAt: entry.expiresAt,
      };
    },
    [activeToast?.id, syncToast],
  );

  // Flush on background/inactive AppState transitions
  useEffect(() => {
    const onAppStateChange = (next: AppStateStatus) => {
      if (next === 'background' || next === 'inactive') {
        flushAll();
      }
    };
    const sub = AppState.addEventListener('change', onAppStateChange);
    return () => {
      sub.remove();
      flushAll();
    };
  }, [flushAll]);

  // Flush if the user navigates away from the active route
  useFocusEffect(
    useCallback(() => {
      return () => {
        flushAll();
      };
    }, [flushAll]),
  );

  const pendingIds = new Set(queueRef.current.keys());

  return {
    activeToast,
    pendingIds,
    scheduleAction,
    undo,
    flushAll,
  };
}
