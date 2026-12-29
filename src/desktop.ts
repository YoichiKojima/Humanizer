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
  /** Turns one AI detector of the API JSON on or off (kept with the saved API). */
  apiSetDetector: (name: string, on: boolean) => Promise<ApiState>;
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
  /** Settings → Codex: whether the Codex CLI is signed in (electron/codex.ts). */
  codexState: () => Promise<CodexState>;
  /** Runs `codex login` (ChatGPT, in the browser); resolves once signed in. Rejects with why not. */
  codexLogin: () => Promise<CodexState>;
  /** The ChatGPT plan's 5-hour and weekly usage (asks Codex; a few seconds). Rejects without a ChatGPT sign-in. */
  codexLimits: () => Promise<CodexLimits>;
  /** Use this PC's Codex sign-in, or the app's own (another account). */
  codexSetSource: (source: CodexSource) => Promise<CodexState>;
  /** Signs Humanizer out: stops using this PC's Codex (~/.codex stays signed in), or signs its own login out. */
  codexLogout: () => Promise<CodexState>;
  /** Stops the sign-in in progress: codexLogin() then rejects with "Sign-in cancelled.". */
  codexLoginCancel: () => void;
  /** Opens the sign-in page again, if the browser didn't open. */
  codexOpenLoginUrl: () => void;
  /** The sign-in page's address, once `codex login` gives it. Returns an unsubscribe. */
  onCodexLoginUrl: (callback: (url: string) => void) => () => void;
  /** Settings → AI: which AI checks Instructions and meaning (electron/ai.ts), and whether it can be asked now. */
  aiState: () => Promise<AiState>;
  aiSetProvider: (provider: AiProvider) => Promise<AiState>;
  /** The models `provider` offers (Codex: asked of it, a few seconds). Rejects with why not. */
  aiModels: (provider: AiProvider) => Promise<AiModel[]>;
  /** Picks `provider`'s model and reasoning effort; '': the default. */
  aiSetModel: (provider: AiProvider, model: string, effort: string) => Promise<AiState>;
  /** Check Instructions: the chosen AI says, rule by rule, whether `content` follows `instructions`. */
  aiCheck: (instructions: string, content: string) => Promise<InstructionCheck>;
  /** Stops the check in progress: aiCheck() then rejects with "Stopped.". */
  aiCheckStop: () => void;
  /** Settings → AI → Claude: whether Claude Code is installed and signed in on this PC (electron/claude.ts). */
  claudeState: () => Promise<ClaudeState>;
  /** Runs `claude auth login` (without opening the browser); resolves once signed in. Rejects with why not. */
  claudeLogin: () => Promise<ClaudeState>;
  /** Sends the code from the sign-in page to Claude Code's sign-in in progress. false: none is waiting. */
  claudeLoginCode: (code: string) => Promise<boolean>;
  /** Opens the sign-in page in the browser. */
  claudeOpenLoginUrl: () => void;
  /** The Claude plan's 5-hour and weekly usage (a one-word Haiku request; a few seconds). Rejects without a subscription. */
  claudeLimits: () => Promise<CodexLimits>;
  /** The sign-in page's address, once `claude auth login` gives it. Returns an unsubscribe. */
  onClaudeLoginUrl: (callback: (url: string) => void) => () => void;
};

/** none: No AI, nothing is checked. */
export type AiProvider = 'codex' | 'claude' | 'none';
/** ready: the chosen provider is installed and signed in. model, effort: its chosen ones (none: the default). */
export type AiState = { provider: AiProvider; ready: boolean; model?: string; effort?: string };
/**
 * One model to pick: id, as the CLI takes it; label, as shown. isDefault: the provider's default.
 * efforts: the reasoning efforts it takes, defaultEffort its own.
 */
export type AiModel = { id: string; label: string; description?: string; isDefault?: boolean; efforts: string[]; defaultEffort?: string };
/**
 * Claude Code's sign-in on this PC, never its tokens. cli: the program's path, or null when it isn't
 * installed. method: a Claude subscription, or an API key; plan: "pro", "max", ….
 * signingIn: `claude auth login` is running; loginUrl: its sign-in page, once known.
 */
export type ClaudeState = { signedIn: boolean; cli: string | null; method?: 'subscription' | 'apikey'; email?: string; plan?: string; signingIn: boolean; loginUrl?: string };

/** pc: this PC's Codex (~/.codex); custom: the app's own sign-in, for another account; none: signed out of Humanizer. */
export type CodexSource = 'pc' | 'custom' | 'none';
/**
 * The Codex CLI's sign-in (electron/codex.ts), never its tokens. method: how auth.json signs in;
 * name, email, plan: the ChatGPT account's ("plus", "pro", …); cli: the installed CLI's version, or null when it isn't installed;
 * signingIn: `codex login` is running.
 */
export type CodexState = { source: CodexSource; name?: string; email?: string; plan?: string; signedIn: boolean; method?: 'chatgpt' | 'apikey'; authFile: string; cli: string | null; signingIn: boolean; loginUrl?: string };

declare global {
  interface Window {
    desktop: DesktopBridge;
  }
}

/**
 * The Humanize API (electron/humanize.ts). source: the imported file's path, or "pasted"; none:
 * nothing imported. error: why the JSON can't be used now (the file moved, or broke).
 */
/** switches: every AI detector in the API JSON, and whether it's on. */
export type ApiState = { source?: string; humanizers: string[]; humanizer?: string; detectors: string[]; switches: { name: string; on: boolean }[]; maxAttempts?: number; error?: string };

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
/**
 * The AI's verdict (Codex or Claude, electron/ai.ts) on whether a result keeps the original's
 * meaning. same: null when it couldn't be asked (error says why); changes: each place the meaning
 * changed. by: the AI that answered ("Codex" or "Claude"; none in older history: Codex).
 * pending: it's still reading it (the attempt doesn't count as passed until it answers).
 * correctedIn: the result its corrected text (the humanizer's wording, the original's meaning)
 * became. correctedFrom: this result is its correction of that one.
 */
export type MeaningCheck = {
  /** An AI try written from the original in another result's style: the number of that result (not checked for its meaning). */
  basedOn?: number;
  same: boolean | null;
  summary: string;
  changes: { original: string; rewrite: string; problem: string }[];
  by?: string;
  error?: string;
  pending?: boolean;
  correctedIn?: number;
  correctedFrom?: number;
};
export type HumanizeAttempt = {
  /** 1, 2, …; the original text, checked as it is: 0. */
  attempt: number;
  /** An AI try after a meaning change ("AI rewrite", "AI fix"); shown in its place of "Result n". */
  label?: string;
  /** The original text, checked before humanizing (not a humanizer's result). */
  original?: boolean;
  /** The humanizer that made it (its name in the API JSON). */
  humanizer?: string;
  text: string;
  checks: DetectorCheck[];
  /** The AI's meaning check: each result that passed every detector, while the chosen AI is signed in. */
  meaning?: MeaningCheck;
  /** Every detector passed, and the meaning wasn't lost. */
  passed: boolean;
  worst: number;
  error?: string;
};
/** Detect only: every detector's verdict; passed and worst as for an attempt. */
export type DetectResult = { checks: DetectorCheck[]; passed: boolean; worst: number };
export type HumanizeReport = { passed: boolean; chosen: number; maxAttempts: number; original: string; text: string; attempts: HumanizeAttempt[]; stopped?: boolean };
export type HumanizeResult = { text: string; report?: HumanizeReport };

/** One usage window: label "5-hour" or "Weekly"; resetsAt in ms. */
export type CodexLimitWindow = { label: string; usedPercent: number; resetsAt: number | null };
/** allowed: whether the plan can be used now (null: unknown). plan: "plus", "pro", …. */
export type CodexLimits = { plan: string | null; allowed: boolean | null; windows: CodexLimitWindow[] };

/** Check Instructions (electron/ai.ts): each rule of the Instructions, and whether the Content follows it. */
export type InstructionRule = { rule: string; passed: boolean; note: string };
export type InstructionCheck = { passed: boolean; summary: string; rules: InstructionRule[] };
