import { useEffect } from 'react';

// Settings → AI: when the provider (Codex or Claude) or a sign-in changes, everything that shows it
// reads it again: the AI setting, Codex's limits, the Instructions.

export const AI_CHANGED = 'hz-ai-changed';
export const aiChanged = () => window.dispatchEvent(new Event(AI_CHANGED));

/** Calls read on mount, on window focus (changed from a terminal) and on aiChanged(). */
export function useAiRefresh(read: () => void, watch = true) {
  useEffect(() => {
    if (!watch) return;
    read();
    window.addEventListener('focus', read);
    window.addEventListener(AI_CHANGED, read);
    return () => {
      window.removeEventListener('focus', read);
      window.removeEventListener(AI_CHANGED, read);
    };
  }, [read, watch]);
}
