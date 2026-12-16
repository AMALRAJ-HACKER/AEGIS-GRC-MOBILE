import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { hapticSuccess } from '@/lib/haptics';

export type CelebrationEvent = { title: string; subtitle?: string };

const CelebrationContext = createContext<(event: CelebrationEvent) => void>(() => {});

/**
 * Replaces confetti/celebration bursts with calm tactile haptic acknowledgement.
 */
export function useCelebration() {
  return useContext(CelebrationContext);
}

export function CelebrationProvider({ children }: { children: ReactNode }) {
  const celebrate = useCallback((_e: CelebrationEvent) => {
    hapticSuccess();
  }, []);

  return <CelebrationContext.Provider value={celebrate}>{children}</CelebrationContext.Provider>;
}
