import { app, globalShortcut, type BrowserWindow } from 'electron';
import { isGhost, opacityOf, setGhost, setWindowOpacity } from './window-state';

// Shortcuts that work from anywhere, focused or not: show or hide, ghost mode, keep on top and
// opacity. Ctrl+Alt on Windows and Linux, Cmd+Option on macOS. One another app already holds is
// left out, and Settings says so.

export type WindowLook = { ghost: boolean; pinned: boolean; opacity: number };
export type HotkeyInfo = { label: string; keys: string; available: boolean };

const mac = process.platform === 'darwin';
const OPACITY_STEP = 0.1;

type Hotkey = { label: string; key: string; shown: string; run: (window: BrowserWindow) => void; linux?: false };

export const lookOf = (window: BrowserWindow): WindowLook => ({ ghost: isGhost(window), pinned: window.isAlwaysOnTop(), opacity: opacityOf(window) });

/** Tells the page what changed, so the title bar's pin and the toolbar's ghost and slider follow. */
export function tellLook(window: BrowserWindow): void {
  if (!window.isDestroyed()) window.webContents.send('window:look', lookOf(window));
}

function toggleShown(window: BrowserWindow): void {
  if (window.isVisible() && !window.isMinimized() && window.isFocused()) {
    window.hide();
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function stepOpacity(window: BrowserWindow, by: number): void {
  // On a 5% grid, so steps from a dragged value land on round numbers.
  setWindowOpacity(window, Math.round((opacityOf(window) + by) * 20) / 20);
  if (by > 0 && !window.isVisible()) window.show();
  tellLook(window);
}

/** The opacity before Ctrl+Alt+0 took it to 100%, for the next press to go back to. */
const beforeFull = new WeakMap<BrowserWindow, number>();

const modifier = mac ? 'Command+Alt' : 'Control+Alt';
export const shownModifier = mac ? '⌘⌥' : 'Ctrl+Alt+';

const HOTKEYS: Hotkey[] = (<Hotkey[]>[
  { label: 'Show or hide the window', key: 'H', shown: 'H', run: toggleShown },
  {
    label: 'Ghost mode on or off',
    key: 'G',
    shown: 'G',
    run: (window) => {
      setGhost(window, !isGhost(window));
      tellLook(window);
    },
    linux: false, // Screen capture can't be kept out on Linux.
  },
  {
    label: 'Keep on top on or off',
    key: 'P',
    shown: 'P',
    run: (window) => {
      window.setAlwaysOnTop(!window.isAlwaysOnTop());
      tellLook(window);
    },
  },
  { label: 'More opaque (+10%)', key: 'Up', shown: '↑', run: (window) => stepOpacity(window, OPACITY_STEP), linux: false },
  { label: 'More see-through (−10%)', key: 'Down', shown: '↓', run: (window) => stepOpacity(window, -OPACITY_STEP), linux: false },
  {
    label: 'Opacity to 100%, and back again',
    key: '0',
    shown: '0',
    run: (window) => {
      const before = beforeFull.get(window);
      const now = opacityOf(window);
      if (now >= 1 && before !== undefined) {
        beforeFull.delete(window);
        setWindowOpacity(window, before);
      } else {
        if (now < 1) beforeFull.set(window, now);
        setWindowOpacity(window, 1);
      }
      tellLook(window);
    },
    linux: false, // Linux ignores a window's opacity.
  },
]).filter((hotkey) => process.platform !== 'linux' || hotkey.linux !== false);

const available = new Map<string, boolean>();

/** Registers the shortcuts for `window`, until the app quits. */
export function registerHotkeys(window: BrowserWindow): void {
  for (const hotkey of HOTKEYS) {
    const accelerator = `${modifier}+${hotkey.key}`;
    if (globalShortcut.isRegistered(accelerator)) globalShortcut.unregister(accelerator);
    const ok = globalShortcut.register(accelerator, () => {
      if (!window.isDestroyed()) hotkey.run(window);
    });
    available.set(hotkey.key, ok);
  }
  // The pin can also change from the title bar or Settings: the page hears about that too.
  window.on('always-on-top-changed', () => tellLook(window));
}

export function hotkeyList(): HotkeyInfo[] {
  return HOTKEYS.map((hotkey) => ({ label: hotkey.label, keys: shownModifier + hotkey.shown, available: available.get(hotkey.key) === true }));
}

app.on('will-quit', () => {
  if (app.isReady()) globalShortcut.unregisterAll();
});
