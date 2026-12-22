import { BrowserWindow } from 'electron';
import path from 'node:path';
import { shownModifier, tellLook } from './hotkeys';
import { isGhost, onLookChange, opacityOf } from './window-state';

// At 0% opacity the window can't be seen but still takes clicks. So a small window comes up then,
// always on top and fully opaque, to bring it back (or leave it invisible on purpose). It's modal
// over the invisible window, and in ghost mode when that window is. It goes once it's seen again.

/** At 0% while the slider is still held: how long until it comes up anyway (the release was lost). */
const RELEASE_LOST_MS = 3000;
const waits = new WeakMap<BrowserWindow, ReturnType<typeof setTimeout>>();

const owners = new WeakMap<BrowserWindow, BrowserWindow>();
const prompts = new WeakMap<BrowserWindow, BrowserWindow>();

/** The window a page is about: the invisible window when it's the prompt, else the page's own. */
export const windowFor = (window: BrowserWindow): BrowserWindow => owners.get(window) ?? window;

const WIDTH = 360;
const HEIGHT = 140;

const EYE_OFF =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/>' +
  '<path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/>' +
  '<path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/>' +
  '<path d="m2 2 20 20"/></svg>';

const FONT = 'ui-sans-serif, system-ui, "Segoe UI", sans-serif';

function page(modifier: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Humanizer is invisible</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: transparent; -webkit-app-region: drag; }
  body { font: 13px/1.45 ${FONT}; color: #eef6f7; user-select: none; }
  .card { display: flex; flex-direction: column; gap: 14px; padding: 16px; background: #071a26; border: 1px solid #1d3644; border-radius: 12px; }
  .head { display: flex; gap: 12px; align-items: flex-start; }
  .icon { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: rgba(70, 233, 206, 0.12); color: #46e9ce; }
  h1 { margin: 1px 0 2px; font-size: 14px; font-weight: 700; letter-spacing: -0.01em; }
  p { margin: 0; color: #9db0bd; font-size: 12.5px; }
  kbd { display: inline-block; font: 600 11px/1 ${FONT}; padding: 3px 6px; margin: 0 1px; border: 1px solid #2a4552; border-bottom-width: 2px; border-radius: 5px; background: #0b2230; color: #eef6f7; }
  .buttons { display: flex; gap: 8px; justify-content: flex-end; }
  button { height: 30px; padding: 0 12px; border-radius: 8px; font: 600 12.5px ${FONT}; cursor: pointer; outline: none; transition: background-color 120ms, box-shadow 120ms; -webkit-app-region: no-drag; }
  button:focus-visible { box-shadow: 0 0 0 2px #071a26, 0 0 0 4px rgba(70, 233, 206, 0.55); }
  .quiet { background: transparent; color: #9db0bd; border: 0; }
  .quiet:hover { background: #0e2a38; color: #eef6f7; }
  .primary { background: #46e9ce; color: #03111b; border: 0; }
  .primary:hover { background: #6ff0da; }
</style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div class="icon">${EYE_OFF}</div>
      <div>
        <h1>Humanizer is invisible</h1>
        <p>Opacity is at 0%. Show it again here, or any time press <kbd>${modifier}↑</kbd> (+10%) or <kbd>${modifier}0</kbd> (100%).</p>
      </div>
    </div>
    <div class="buttons">
      <button class="quiet" id="keep">Keep hidden</button>
      <button class="primary" id="show" autofocus>Show window</button>
    </div>
  </div>
  <script>
    document.getElementById('show').onclick = () => window.desktop.opacity(1);
    document.getElementById('keep').onclick = () => window.close();
  </script>
</body>
</html>`;
}

function open(owner: BrowserWindow): void {
  const existing = prompts.get(owner);
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  const bounds = owner.getBounds();
  const prompt = new BrowserWindow({
    parent: owner,
    modal: true,
    width: WIDTH,
    height: HEIGHT,
    x: Math.round(bounds.x + (bounds.width - WIDTH) / 2),
    y: Math.round(bounds.y + (bounds.height - HEIGHT) / 3),
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    hasShadow: true,
    skipTaskbar: true,
    show: false,
    title: 'Humanizer is invisible',
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  prompt.setAlwaysOnTop(true, 'screen-saver');
  prompt.setContentProtection(isGhost(owner));
  owners.set(prompt, owner);
  prompts.set(owner, prompt);
  prompt.on('closed', () => {
    if (prompts.get(owner) === prompt) prompts.delete(owner);
  });
  prompt.once('ready-to-show', () => prompt.show());
  // Fitted to the card, whatever the text and font make its height.
  prompt.webContents.once('did-finish-load', () => {
    void prompt.webContents
      .executeJavaScript("Math.ceil(document.querySelector('.card').getBoundingClientRect().height)")
      .then((height: unknown) => {
        if (typeof height === 'number' && height > 0 && !prompt.isDestroyed()) prompt.setContentSize(WIDTH, height);
      })
      .catch(() => undefined);
  });
  void prompt.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(shownModifier))}`);
}

function close(owner: BrowserWindow): void {
  const prompt = prompts.get(owner);
  if (prompt && !prompt.isDestroyed()) prompt.close();
}

/** Shows the prompt while `window` is at 0% opacity, and keeps the page's controls in step. */
export function watchInvisible(window: BrowserWindow): void {
  onLookChange(window, (dragging) => {
    if (window.isDestroyed()) return;
    tellLook(window);
    clearTimeout(waits.get(window));
    waits.delete(window);
    if (opacityOf(window) > 0) close(window);
    else if (!dragging) open(window);
    else {
      waits.set(
        window,
        setTimeout(() => {
          waits.delete(window);
          if (!window.isDestroyed() && opacityOf(window) <= 0) open(window);
        }, RELEASE_LOST_MS),
      );
    }
  });
  window.on('closed', () => {
    clearTimeout(waits.get(window));
    close(window);
  });
  // Opened at 0% (it was left that way): the prompt comes up with it.
  window.webContents.once('did-finish-load', () => {
    if (!window.isDestroyed() && opacityOf(window) <= 0) open(window);
  });
}
