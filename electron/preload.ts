import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopBridge, HumanizeAttempt, WindowLook } from '../src/desktop';

/**
 * invoke, with the main process's own error message: Electron otherwise wraps it as
 * "Error invoking remote method 'api:import': Error: …".
 */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const answer = (await ipcRenderer.invoke(channel, ...args)) as { ok: true; value: T } | { ok: false; error: string };
  if (answer.ok) return answer.value;
  throw new Error(answer.error);
}

const bridge: DesktopBridge = {
  nativeWindowButtons: process.platform === 'darwin',
  shortcutModifier: process.platform === 'darwin' ? '⌘⌥' : 'Ctrl+Alt+',
  setBackground: (color) => ipcRenderer.send('window:background', color),
  windowControl: (action) => ipcRenderer.send('window:control', action),
  pinned: (pinned) => ipcRenderer.invoke('window:pinned', pinned),
  // Screen capture can't be kept out on Linux.
  ghostSupported: process.platform !== 'linux',
  ghost: (ghost) => ipcRenderer.invoke('window:ghost', ghost),
  // Linux ignores a window's opacity.
  opacitySupported: process.platform !== 'linux',
  opacity: (opacity, dragging) => ipcRenderer.invoke('window:opacity', opacity, dragging),
  onWindowLook: (callback) => {
    const listener = (_event: unknown, look: WindowLook) => callback(look);
    ipcRenderer.on('window:look', listener);
    return () => ipcRenderer.removeListener('window:look', listener);
  },
  hotkeys: () => ipcRenderer.invoke('app:hotkeys'),
  trayPlatform: process.platform !== 'darwin',
  trayMode: (mode) => ipcRenderer.invoke('app:tray-mode', mode),
  onHideTrayRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:confirm-hide-tray', listener);
    return () => ipcRenderer.removeListener('app:confirm-hide-tray', listener);
  },
  startupSupported: process.platform !== 'linux',
  openAtLogin: (open) => ipcRenderer.invoke('app:open-at-login', open),
  apiState: () => ipcRenderer.invoke('api:state'),
  apiImport: (json, sourcePath) => invoke('api:import', json, sourcePath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  apiRemove: () => ipcRenderer.invoke('api:remove'),
  apiSelect: (humanizer) => ipcRenderer.invoke('api:select', humanizer),
  apiSetDetector: (name, on) => ipcRenderer.invoke('api:detector', name, on),
  humanize: (text, options) => invoke('humanize:run', text, options),
  humanizeStop: () => ipcRenderer.send('humanize:stop'),
  detect: (text) => invoke('detect:run', text),
  detectStop: () => ipcRenderer.send('detect:stop'),
  onHumanizeAttempt: (callback) => {
    const listener = (_event: unknown, attempt: HumanizeAttempt, maxAttempts?: number) => callback(attempt, maxAttempts);
    ipcRenderer.on('humanize:attempt', listener);
    return () => ipcRenderer.removeListener('humanize:attempt', listener);
  },
  onHumanizeProgress: (callback) => {
    const listener = (_event: unknown, message: string) => callback(message);
    ipcRenderer.on('humanize:progress', listener);
    return () => ipcRenderer.removeListener('humanize:progress', listener);
  },
  codexState: () => ipcRenderer.invoke('codex:state'),
  codexLogin: () => invoke('codex:login'),
  codexLimits: () => invoke('codex:limits'),
  codexSetSource: (source) => ipcRenderer.invoke('codex:source', source),
  codexLogout: () => invoke('codex:logout'),
  codexLoginCancel: () => ipcRenderer.send('codex:login-cancel'),
  codexOpenLoginUrl: () => ipcRenderer.send('codex:open-login-url'),
  onCodexLoginUrl: (callback) => {
    const listener = (_event: unknown, url: string) => callback(url);
    ipcRenderer.on('codex:login-url', listener);
    return () => ipcRenderer.removeListener('codex:login-url', listener);
  },
  aiState: () => ipcRenderer.invoke('ai:state'),
  aiSetProvider: (provider) => ipcRenderer.invoke('ai:provider', provider),
  aiModels: (provider) => invoke('ai:models', provider),
  aiSetModel: (provider, model, effort) => ipcRenderer.invoke('ai:model', provider, model, effort),
  aiCheck: (instructions, content) => invoke('ai:check', instructions, content),
  aiCheckStop: () => ipcRenderer.send('ai:check-stop'),
  claudeState: () => ipcRenderer.invoke('claude:state'),
  claudeLogin: () => invoke('claude:login'),
  claudeLoginCode: (code) => ipcRenderer.invoke('claude:login-code', code),
  claudeOpenLoginUrl: () => ipcRenderer.send('claude:open-login-url'),
  claudeLimits: () => invoke('claude:limits'),
  onClaudeLoginUrl: (callback) => {
    const listener = (_event: unknown, url: string) => callback(url);
    ipcRenderer.on('claude:login-url', listener);
    return () => ipcRenderer.removeListener('claude:login-url', listener);
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);
