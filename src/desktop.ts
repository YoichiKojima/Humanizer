// The bridge electron/preload.ts puts on window.desktop. Types only.

export type WindowLook = { ghost: boolean; pinned: boolean; opacity: number };
export type HotkeyInfo = { label: string; keys: string; available: boolean };
export type TrayMode = 'always' | 'minimized' | 'never';

export type DesktopBridge = {
  nativeWindowButtons: boolean;
  /** "Ctrl+Alt+", or "⌘⌥" on a Mac. */
  shortcutModifier: string;
  setBackground: (color: string) => void;
  windowControl: (action: 'minimize' | 'close') => void;
  /** Given a value, sets it; either way answers with the window's state. */
  pinned: (pinned?: boolean) => Promise<boolean>;
  ghostSupported: boolean;
  ghost: (ghost?: boolean) => Promise<boolean>;
  opacitySupported: boolean;
  /** 0 to 1. `dragging`: the slider is still held (the 0% prompt waits for it to be let go). */
  opacity: (opacity?: number, dragging?: boolean) => Promise<number>;
  /** Ghost, pin or opacity changed elsewhere (a shortcut, the prompt). Returns an unsubscribe. */
  onWindowLook: (callback: (look: WindowLook) => void) => () => void;
  hotkeys: () => Promise<HotkeyInfo[]>;
  trayPlatform: boolean;
  trayMode: (mode?: TrayMode) => Promise<TrayMode>;
  onHideTrayRequest: (callback: () => void) => () => void;
  startupSupported: boolean;
  /** null: not available (development, or Linux). */
  openAtLogin: (open?: boolean) => Promise<boolean | null>;
  apiState: () => Promise<ApiState>;
  /** The API JSON's text, and the file it came from (read again on every run). Rejects with why it can't be used. */
  apiImport: (json: string, sourcePath?: string) => Promise<ApiState>;
  /** A picked file's path on disk ('' if it has none). */
  pathForFile: (file: File) => string;
  apiRemove: () => Promise<ApiState>;
  /** Which humanizer Humanize uses, by name. */
  apiSelect: (humanizer: string) => Promise<ApiState>;
  /**
   * The best text for `text`, with a report of every try. detectOriginal: check `text` itself first
   * (sent as attempt 0, marked original); if it already passes every detector it isn't humanized.
   */
  humanize: (text: string, options?: { detectOriginal?: boolean }) => Promise<HumanizeResult>;
  /** Stops the run in progress: humanize() then rejects with "Stopped.". */
  humanizeStop: () => void;
  /** Detect AI: every detector's verdict on `text` as it is (no humanizing). */
  detect: (text: string) => Promise<DetectResult>;
  /** Stops the detection in progress: detect() then rejects with "Stopped.". */
  detectStop: () => void;
  /** Each result as the tool checks it, while Humanize runs. Returns an unsubscribe. */
  onHumanizeAttempt: (callback: (attempt: HumanizeAttempt, maxAttempts?: number) => void) => () => void;
  /** The tool's progress messages while Humanize runs. Returns an unsubscribe. */
  onHumanizeProgress: (callback: (message: string) => void) => () => void;
};

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}

/**
 * The Humanize API (electron/humanize.ts). source: the imported file's path, or "pasted"; none:
 * nothing imported. error: why the JSON can't be used now (the file moved, or broke).
 */
export type ApiState = { source?: string; humanizers: string[]; humanizer?: string; detectors: string[]; maxAttempts?: number; error?: string };

/** One detector's verdict on one attempt (electron/humanize.ts). passed: null when it couldn't be asked. */
export type DetectorCheck = {
  name: string;
  scoreIs: 'ai' | 'human';
  pass: { below?: number; above?: number };
  score: number | null;
  aiPercent: number | null;
  passed: boolean | null;
  error?: string;
  /** The detector's whole answer: its HTTP status, then its body. */
  response?: string;
};
export type HumanizeAttempt = {
  /** 1, 2, …; the original text, checked as it is: 0. */
  attempt: number;
  /** The original text, checked before humanizing (not a humanizer's result). */
  original?: boolean;
  /** The humanizer that made it (its name in the API JSON). */
  humanizer?: string;
  text: string;
  checks: DetectorCheck[];
  passed: boolean;
  worst: number;
  error?: string;
};
/** Detect only: every detector's verdict; passed and worst as for an attempt. */
export type DetectResult = { checks: DetectorCheck[]; passed: boolean; worst: number };
export type HumanizeReport = { passed: boolean; chosen: number; maxAttempts: number; original: string; text: string; attempts: HumanizeAttempt[]; stopped?: boolean };
export type HumanizeResult = { text: string; report?: HumanizeReport };
