import { app, Menu, Tray, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { appIcon } from './app-icon';

// Off the taskbar (Windows and Linux): minimizing hides the window, and it comes back from its
// tray icon, or by opening the app again (one copy only: main.ts). Settings → Tray icon says when
// the icon shows: always, only while the window is hidden, or never. macOS keeps its dock icon.

export type TrayMode = 'always' | 'minimized' | 'never';
const MODES: readonly TrayMode[] = ['always', 'minimized', 'never'];

export const trayPlatform = process.platform !== 'darwin';

const file = () => path.join(app.getPath('userData'), 'tray.json');

function readTrayMode(): TrayMode {
  try {
    const saved = (JSON.parse(fs.readFileSync(file(), 'utf8')) as { mode?: unknown }).mode;
    return MODES.includes(saved as TrayMode) ? (saved as TrayMode) : 'always';
  } catch {
    return 'always';
  }
}

function saveTrayMode(mode: TrayMode): void {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ mode }));
  } catch {
    // Not remembered; the default next time.
  }
}

let tray: Tray | null = null;
let mode: TrayMode = 'always';
let window: BrowserWindow | null = null;

/** Shows the window again (from the tray, or the app opened again), in front. */
export function showWindow(): void {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: 'Show Humanizer', click: showWindow },
    { type: 'separator' },
    {
      // Settings → Tray icon: Never. Asked in the window first (the same prompt as in Settings).
      label: 'Hide tray icon',
      click: () => {
        showWindow();
        window?.webContents.send('app:confirm-hide-tray');
      },
    },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function wanted(): boolean {
  if (mode === 'always') return true;
  if (mode === 'never') return false;
  return !!window && !window.isDestroyed() && !window.isVisible();
}

function sync(): void {
  if (wanted()) {
    if (tray) return;
    tray = new Tray(appIcon(32));
    tray.setToolTip('Humanizer');
    tray.setContextMenu(buildMenu());
    tray.on('click', () => {
      if (window?.isVisible() && window.isFocused()) window.hide();
      else showWindow();
    });
  } else if (tray) {
    tray.destroy();
    tray = null;
  }
}

/** Off the taskbar, minimizing hides the window, and its tray icon follows the saved mode. */
export function setUpTray(target: BrowserWindow): void {
  if (!trayPlatform) return;
  window = target;
  mode = readTrayMode();
  target.setSkipTaskbar(true);
  // Minimized off the taskbar, Windows would leave a small title bar in a corner: hidden instead.
  target.on('minimize', () => target.hide());
  target.on('hide', sync);
  target.on('show', sync);
  target.on('closed', () => {
    window = null;
    sync();
  });
  sync();
}

/** Settings → Tray icon: sets the mode when given (saved), and answers with it. */
export function trayMode(next?: unknown): TrayMode {
  if (MODES.includes(next as TrayMode)) {
    mode = next as TrayMode;
    saveTrayMode(mode);
    sync();
  }
  return mode;
}
