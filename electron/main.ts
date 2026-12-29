import { app, BrowserWindow, ipcMain, nativeTheme, shell } from 'electron';
import path from 'node:path';
import { appIcon } from './app-icon';
import { aiCheck, aiCheckStop, aiModels, aiSetModel, aiSetProvider, aiState } from './ai';
import { claudeLimits, claudeLogin, claudeLoginCode, claudeOpenLoginUrl, claudeState } from './claude';
import { codexLimits, codexLogin, codexLoginCancel, codexLogout, codexOpenLoginUrl, codexSetSource, codexState } from './codex';
import { hotkeyList, registerHotkeys } from './hotkeys';
import { watchInvisible, windowFor } from './invisible-prompt';
import { apiImport, apiRemove, apiSelect, apiSetDetector, apiState, detect, detectStop, humanize, humanizeStop } from './humanize';
import { setUpTray, showWindow, trayMode, trayPlatform } from './tray';
import {
  isGhost,
  keepWindowState,
  opacityOf,
  realOpacity,
  savedGhost,
  savedOpacity,
  savedPinned,
  savedWindowBounds,
  setGhost,
  setWindowOpacity,
} from './window-state';

// Set by scripts/dev.mjs: Vite's dev server, on whatever free port it got this run.
const devServerUrl = process.env.VITE_DEV_SERVER_URL;

// One copy only: opening the app again shows this one's window instead.
const firstCopy = app.requestSingleInstanceLock();
if (!firstCopy) app.quit();
else app.on('second-instance', () => showWindow());

const hexColor = /^#[0-9a-f]{6}$/i;
// macOS keeps its native traffic lights; elsewhere the page draws pin, minimize and close.
const nativeButtons = process.platform === 'darwin';

/**
 * Keeps the pin: Windows can put another topmost window above a pinned one (after it's been in the
 * background a while), so the pin is set again when the window loses focus, and every few seconds
 * while it's pinned and in the background.
 */
function keepPinned(win: BrowserWindow): void {
  const reassert = () => {
    if (!win.isDestroyed() && win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'screen-saver');
  };
  win.on('blur', () => setTimeout(reassert, 150));
  const timer = setInterval(() => {
    if (!win.isFocused()) reassert();
  }, 3000);
  win.once('closed', () => clearInterval(timer));
}

function createWindow(): void {
  const win = new BrowserWindow({
    // Where it was last time, moved back on screen if need be; centered the first time.
    ...(savedWindowBounds() ?? { width: 440, height: 640 }),
    // The title bar's pin, ghost and opacity, as they were left.
    alwaysOnTop: savedPinned(),
    opacity: realOpacity(savedOpacity()),
    minWidth: 550,
    maxWidth: 750,
    minHeight: 700,
    maximizable: false,
    fullscreenable: false,
    title: 'Humanizer',
    icon: appIcon(64),
    skipTaskbar: trayPlatform,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#03111b' : '#f6f7f9',
    // No native title bar: the page draws its own (macOS: the traffic lights over it).
    titleBarStyle: 'hidden',
    ...(nativeButtons ? { titleBarOverlay: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  keepWindowState(win);
  keepPinned(win);
  if (savedGhost()) setGhost(win, true);
  setUpTray(win);
  registerHotkeys(win);
  watchInvisible(win);

  // Links that open a window go to the default browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

// The page's background color, so the window matches the theme while it repaints.
ipcMain.on('window:background', (event, color: unknown) => {
  if (typeof color !== 'string' || !hexColor.test(color)) return;
  BrowserWindow.fromWebContents(event.sender)?.setBackgroundColor(color);
});

// The title bar's minimize and close.
ipcMain.on('window:control', (event, action: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'close') win.close();
});

// The pin: always on top. Given a boolean it sets it; either way it answers with the state.
ipcMain.handle('window:pinned', (event, pinned: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  if (typeof pinned === 'boolean') win.setAlwaysOnTop(pinned);
  return win.isAlwaysOnTop();
});

// Ghost mode: hidden from screen sharing and recording.
ipcMain.handle('window:ghost', (event, ghost: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  if (typeof ghost === 'boolean') setGhost(win, ghost);
  return isGhost(win);
});

// Opacity, 0 to 1. From the invisible window's prompt it's that window's opacity.
ipcMain.handle('window:opacity', (event, opacity: unknown, dragging: unknown) => {
  const sender = BrowserWindow.fromWebContents(event.sender);
  const win = sender ? windowFor(sender) : null;
  if (!win) return 1;
  if (typeof opacity === 'number' && Number.isFinite(opacity)) setWindowOpacity(win, opacity, dragging === true);
  return opacityOf(win);
});

ipcMain.handle('app:tray-mode', (_event, mode: unknown) => trayMode(mode));
ipcMain.handle('app:hotkeys', () => hotkeyList());

// Settings → Startup. Not in development, where the app is electron.exe.
ipcMain.handle('app:open-at-login', (_event, open: unknown) => {
  if (!app.isPackaged || process.platform === 'linux') return null;
  if (typeof open === 'boolean') app.setLoginItemSettings({ openAtLogin: open });
  return app.getLoginItemSettings().openAtLogin;
});

// Settings → Humanize API, and the Humanize button (humanize.ts). Those that can fail answer
// { ok, value | error }, so the page gets the message as it is (preload.ts).
const answer =
  <A extends unknown[]>(run: (...args: A) => unknown) =>
  async (_event: unknown, ...args: A) => {
    try {
      return { ok: true, value: await run(...args) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
ipcMain.handle('api:state', () => apiState());
ipcMain.handle('api:import', answer(apiImport));
ipcMain.handle('api:remove', () => apiRemove());
ipcMain.handle('api:select', (_event, name: unknown) => apiSelect(name));
ipcMain.handle('api:detector', (_event, name: unknown, on: unknown) => apiSetDetector(name, on));
ipcMain.handle('humanize:run', (event, text: unknown, options: unknown) => {
  const send = (channel: string, ...args: unknown[]) => !event.sender.isDestroyed() && event.sender.send(channel, ...args);
  return answer(() =>
    humanize(text, {
      onProgress: (message) => send('humanize:progress', message),
      onAttempt: (attempt, maxAttempts) => send('humanize:attempt', attempt, maxAttempts),
    }, { detectOriginal: (options as { detectOriginal?: unknown } | undefined)?.detectOriginal === true }),
  )(event);
});
ipcMain.on('humanize:stop', () => humanizeStop());
ipcMain.handle('detect:run', answer(detect));
ipcMain.on('detect:stop', () => detectStop());

// Settings → Codex (codex.ts): is the Codex CLI signed in, and `codex login` if not.
ipcMain.handle('codex:state', () => codexState());
ipcMain.handle('codex:limits', answer(codexLimits));
ipcMain.handle('codex:source', (_event, source: unknown) => codexSetSource(source));
ipcMain.handle('codex:logout', answer(codexLogout));
ipcMain.handle('codex:login', (event) => {
  const send = (channel: string, ...args: unknown[]) => !event.sender.isDestroyed() && event.sender.send(channel, ...args);
  return answer(() => codexLogin((url) => send('codex:login-url', url)))(event);
});
ipcMain.on('codex:login-cancel', () => codexLoginCancel());
ipcMain.on('codex:open-login-url', () => codexOpenLoginUrl());

// Settings → AI (ai.ts): Codex or Claude, for Check Instructions and the meaning check.
ipcMain.handle('ai:state', () => aiState());
ipcMain.handle('ai:provider', (_event, provider: unknown) => aiSetProvider(provider));
ipcMain.handle('ai:models', answer(aiModels));
ipcMain.handle('ai:model', (_event, provider: unknown, model: unknown, effort: unknown) => aiSetModel(provider, model, effort));
ipcMain.handle('ai:check', answer(aiCheck));
ipcMain.on('ai:check-stop', () => aiCheckStop());
// Settings → AI → Claude (claude.ts): Claude Code's sign-in on this PC.
ipcMain.handle('claude:state', () => claudeState());
ipcMain.handle('claude:login-code', (_event, code: unknown) => typeof code === 'string' && claudeLoginCode(code));
ipcMain.handle('claude:login', (event) => {
  const send = (channel: string, ...args: unknown[]) => !event.sender.isDestroyed() && event.sender.send(channel, ...args);
  return answer(() => claudeLogin((url) => send('claude:login-url', url)))(event);
});
ipcMain.on('claude:open-login-url', () => claudeOpenLoginUrl());
ipcMain.handle('claude:limits', answer(claudeLimits));

void app.whenReady().then(() => {
  if (!firstCopy) return;
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
