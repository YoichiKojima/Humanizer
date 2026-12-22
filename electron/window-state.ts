import { app, screen, type BrowserWindow, type Rectangle } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// The window's last position and size, pin, ghost mode and opacity, kept for next time in the
// app's data folder (window-state.json). On the way back in, the bounds are moved (and if need be
// shrunk) to show in full on a screen, so a monitor unplugged doesn't open it out of sight.

const file = () => path.join(app.getPath('userData'), 'window-state.json');

type Saved = Partial<Rectangle> & { pinned?: unknown; ghost?: unknown; opacity?: unknown };

function isRectangle(value: Saved | null): value is Rectangle {
  if (!value) return false;
  const { x, y, width, height } = value;
  return [x, y, width, height].every((part) => typeof part === 'number' && Number.isFinite(part)) && width! > 0 && height! > 0;
}

/** `bounds` moved inside the work area of the screen it's mostly on; shrunk if larger than it. */
function fitOnScreen(bounds: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
  return {
    x: Math.round(clamp(bounds.x, area.x, area.x + area.width - width)),
    y: Math.round(clamp(bounds.y, area.y, area.y + area.height - height)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function readSaved(): Saved | null {
  try {
    const value = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return typeof value === 'object' && value !== null ? value : null;
  } catch {
    return null;
  }
}

/** The saved position and size, made to show in full; undefined the first time (it opens centered). */
export function savedWindowBounds(): Rectangle | undefined {
  const saved = readSaved();
  return isRectangle(saved) ? fitOnScreen(saved) : undefined;
}

/** Whether the window was pinned (always on top, the title bar's pin) last time. */
export const savedPinned = (): boolean => readSaved()?.pinned === true;

/** Whether the window was in ghost mode (hidden from screen capture) last time. */
export const savedGhost = (): boolean => readSaved()?.ghost === true;

const clampOpacity = (value: number) => Math.min(1, Math.max(0, value));

/** How see-through the window was last time: 1 (solid) the first time. */
export function savedOpacity(): number {
  const opacity = readSaved()?.opacity;
  return typeof opacity === 'number' && Number.isFinite(opacity) ? clampOpacity(opacity) : 1;
}

/**
 * What 0% really sets: one step above nothing (1 of 255). It looks the same, but a window at
 * exactly 0 lets the mouse through on Windows, so the slider would never hear the mouse let go.
 */
const LEAST_REAL_OPACITY = 1.5 / 255;

/** The window's opacity as the app counts it: 0% at LEAST_REAL_OPACITY (or less). */
export function opacityOf(window: BrowserWindow): number {
  const opacity = window.getOpacity();
  return opacity < 2 / 255 ? 0 : opacity;
}

/** The opacity to give a window for `opacity` (as the app counts it). */
export const realOpacity = (opacity: number): number => Math.max(LEAST_REAL_OPACITY, opacity);

// Who hears when a window's opacity or ghost mode changes (invisible-prompt.ts).
const lookListeners = new WeakMap<BrowserWindow, (dragging: boolean) => void>();

/** Calls `listener` whenever opacity or ghost mode is set; `dragging`: the slider is still held. */
export function onLookChange(window: BrowserWindow, listener: (dragging: boolean) => void): void {
  lookListeners.set(window, listener);
}

// Ghost mode per window (Electron can set content protection but not read it back), and saves.
const ghosts = new WeakMap<BrowserWindow, boolean>();
const savers = new WeakMap<BrowserWindow, () => void>();
const laterSavers = new WeakMap<BrowserWindow, () => void>();

/** Sets the window's opacity (Windows and macOS) and saves it a moment after the slider stops. */
export function setWindowOpacity(window: BrowserWindow, opacity: number, dragging = false): void {
  window.setOpacity(realOpacity(clampOpacity(opacity)));
  laterSavers.get(window)?.();
  lookListeners.get(window)?.(dragging);
}

/** Ghost mode: screen sharing, recording and screenshots get the window blank (Windows 10 2004+, macOS). */
export function setGhost(window: BrowserWindow, ghost: boolean): void {
  window.setContentProtection(ghost);
  ghosts.set(window, ghost);
  savers.get(window)?.();
  lookListeners.get(window)?.(false);
}

export const isGhost = (window: BrowserWindow): boolean => ghosts.get(window) === true;

/** Saves bounds as the window moves and resizes, pin and ghost at once, opacity a moment after it settles. */
export function keepWindowState(window: BrowserWindow): void {
  const save = () => {
    if (window.isDestroyed()) return;
    const bounds = window.isMinimized() ? window.getNormalBounds() : window.getBounds();
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify({ ...bounds, pinned: window.isAlwaysOnTop(), ghost: isGhost(window), opacity: opacityOf(window) }));
    } catch {
      // Not remembered; it opens with the defaults next time.
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  window.on('moved', later);
  window.on('resized', later);
  window.on('always-on-top-changed', save);
  savers.set(window, save);
  laterSavers.set(window, later);
  window.on('close', () => {
    clearTimeout(timer);
    save();
  });
}
