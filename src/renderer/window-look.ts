import { useEffect, useState } from 'react';
import type { WindowLook } from '../desktop';

// Pin, ghost and opacity live in the main process. Every control that shows one of them (the
// title bar, the toolbar, Settings) reads it once and then follows 'window:look', which the main
// process sends whenever any of them changes, whoever changed it (a click, a shortcut, the prompt).

/** The window's pin: [pinned, set]. */
export function usePinned(): [boolean, (pinned: boolean) => void] {
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    void window.desktop.pinned().then(setPinned);
    return window.desktop.onWindowLook((look: WindowLook) => setPinned(look.pinned));
  }, []);
  return [pinned, (next) => void window.desktop.pinned(next).then(setPinned)];
}

/** Ghost mode: [ghost, set]. */
export function useGhost(): [boolean, (ghost: boolean) => void] {
  const [ghost, setGhost] = useState(false);
  useEffect(() => {
    void window.desktop.ghost().then(setGhost);
    return window.desktop.onWindowLook((look) => setGhost(look.ghost));
  }, []);
  return [ghost, (next) => void window.desktop.ghost(next).then(setGhost)];
}

/** Opacity in percent: [percent, set(percent, dragging)]. */
export function useOpacity(): [number, (percent: number, dragging: boolean) => void] {
  const [percent, setPercent] = useState(100);
  useEffect(() => {
    void window.desktop.opacity().then((opacity) => setPercent(Math.round(opacity * 100)));
    return window.desktop.onWindowLook((look) => setPercent(Math.round(look.opacity * 100)));
  }, []);
  return [
    percent,
    (next, dragging) => {
      setPercent(next);
      void window.desktop.opacity(next / 100, dragging);
    },
  ];
}
