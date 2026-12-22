import { app, shell } from 'electron';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AiModel, CodexLimits, CodexSource, CodexState } from '../src/desktop';

// Settings → Codex: which Codex sign-in the app uses, and whether it's signed in. Two sources:
//   pc:     this PC's Codex (CODEX_HOME, else ~/.codex), shared with the Codex CLI and app;
//   custom: the app's own Codex home (userData/codex-home), for another account.
//   none:   signed out of Humanizer (Sign out on this PC's Codex: ~/.codex itself is left signed in).
// Every codex command runs with CODEX_HOME set to the chosen one. Signing in runs `codex login`
// (ChatGPT, in the browser). The tokens stay in auth.json: only whether they're there, how, and
// the account's email reach the page.

const isWindows = process.platform === 'win32';
// npm installs codex.cmd on Windows, which only runs through the shell (given as one command line).
const runCodex = (arg: string) =>
  isWindows
    ? spawnSync(`codex ${arg}`, { shell: true, encoding: 'utf8', timeout: 15_000, windowsHide: true, env: codexEnv() })
    : spawnSync('codex', [arg], { encoding: 'utf8', timeout: 15_000, env: codexEnv() });
const startCodex = (arg: string, stdin: 'ignore' | 'pipe' = 'ignore') =>
  isWindows
    ? spawn(`codex ${arg}`, { shell: true, windowsHide: true, stdio: [stdin, 'pipe', 'pipe'], env: codexEnv() })
    : spawn('codex', [arg], { stdio: [stdin, 'pipe', 'pipe'], env: codexEnv() });

/** The chosen source, saved in userData/codex.json. */
const settingsFile = () => path.join(app.getPath('userData'), 'codex.json');
function source(): CodexSource {
  try {
    const saved = (JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as { source?: unknown }).source;
    return saved === 'custom' || saved === 'none' ? saved : 'pc';
  } catch {
    return 'pc';
  }
}

const pcHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const customHome = () => path.join(app.getPath('userData'), 'codex-home');
const codexHome = () => (source() === 'custom' ? customHome() : pcHome());
function codexEnv(): NodeJS.ProcessEnv {
  const home = codexHome();
  fs.mkdirSync(home, { recursive: true });
  return { ...process.env, CODEX_HOME: home };
}
const authFile = () => path.join(codexHome(), 'auth.json');

/** The signed-in account's name, email and plan, from the ID token's claims (not verified: they're only shown). */
function accountOf(idToken: unknown): { name?: string; email?: string; plan?: string } {
  if (typeof idToken !== 'string') return {};
  try {
    const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    const openai = claims['https://api.openai.com/auth'] as Record<string, unknown> | undefined;
    return { name: text(claims.name), email: text(claims.email), plan: text(openai?.chatgpt_plan_type) };
  } catch {
    return {};
  }
}

/** How auth.json signs in (ChatGPT tokens, an API key, or not at all), and as whom. */
function readAuth(): { method?: CodexState['method']; name?: string; email?: string; plan?: string } {
  if (source() === 'none') return {};
  try {
    const auth = JSON.parse(fs.readFileSync(authFile(), 'utf8')) as {
      OPENAI_API_KEY?: unknown;
      tokens?: { access_token?: unknown; refresh_token?: unknown; id_token?: unknown } | null;
    };
    if (auth.tokens && (typeof auth.tokens.refresh_token === 'string' || typeof auth.tokens.access_token === 'string')) return { method: 'chatgpt', ...accountOf(auth.tokens.id_token) };
    if (typeof auth.OPENAI_API_KEY === 'string' && auth.OPENAI_API_KEY.trim()) return { method: 'apikey' };
  } catch {
    // No auth.json (never signed in), or it can't be read.
  }
  return {};
}
const authMethod = () => readAuth().method;

/** The installed CLI's version ("codex-cli 0.179.0"), or null when `codex` isn't on the PATH. */
let cliVersion: string | null | undefined;
function codexVersion(): string | null {
  if (cliVersion === undefined) {
    const run = runCodex('--version');
    cliVersion = run.status === 0 ? run.stdout.trim() || 'codex' : null;
  }
  return cliVersion;
}

let login: { child: ChildProcess; url?: string; cancelled?: boolean } | null = null;

export function codexState(): CodexState {
  const { method, name, email, plan } = readAuth();
  if (!method && cliVersion === null) cliVersion = undefined; // Installed since the last look?
  return { source: source(), signedIn: !!method, method, name, email, plan, authFile: authFile(), cli: codexVersion(), signingIn: !!login, loginUrl: login?.url };
}

/** Settings → Codex: use this PC's Codex, or the app's own sign-in. Switching to PC Codex stops a sign-in in progress. */
export function codexSetSource(next: unknown): CodexState {
  if (next === 'pc' || next === 'custom') {
    if (next !== source()) codexLoginCancel();
    saveSource(next);
  }
  return codexState();
}

function saveSource(next: CodexSource): void {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ source: next }, null, 2));
}

/**
 * Signs Humanizer out. This PC's Codex: Humanizer stops using it, and ~/.codex stays signed in (the
 * Codex app and CLI aren't touched). Humanizer's own login: `codex logout`, and its auth.json goes.
 */
export function codexLogout(): CodexState {
  if (login) throw new Error('A sign-in is in progress.');
  if (source() !== 'custom') {
    saveSource('none');
    return codexState();
  }
  runCodex('logout');
  // Signed out even if the CLI couldn't revoke the token (offline).
  fs.rmSync(authFile(), { force: true });
  return codexState();
}

const ansi = /\x1b\[[0-9;]*[A-Za-z]/g;

/**
 * Signs in with ChatGPT through `codex app-server` (account/login/start): it answers with OpenAI's
 * sign-in page and waits for it on localhost, without opening the browser itself. onUrl gets that
 * page's address (Settings opens or copies it). Resolves once account/login/completed says it's done.
 */
export function codexLogin(onUrl: (url: string) => void): Promise<CodexState> {
  if (login) return Promise.reject(new Error('A sign-in is already in progress.'));
  if (!codexVersion()) return Promise.reject(new Error('The Codex CLI isn\'t installed. Run "npm i -g @openai/codex", then try again.'));
  return new Promise((resolve, reject) => {
    const child = startCodex('app-server', 'pipe');
    const current: NonNullable<typeof login> = { child };
    login = current;
    let done = false;
    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
      if (login === current) login = null;
      child.stdin?.end();
      kill(child);
      if (current.cancelled) return reject(new Error('Sign-in cancelled.'));
      const state = codexState();
      if (!error && state.signedIn) return resolve(state);
      reject(error ?? new Error("Sign-in didn't finish."));
    };
    const send = (message: object) => child.stdin?.write(`${JSON.stringify(message)}\n`);
    let buffer = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        let message: { id?: number; method?: string; params?: { success?: boolean; error?: string | null }; result?: { authUrl?: string }; error?: { message?: string } };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) return finish(new Error(`Codex: ${message.error.message ?? 'initialize failed'}`));
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/login/start', params: { type: 'chatgpt' } });
        } else if (message.id === 2) {
          if (message.error || !message.result?.authUrl) return finish(new Error(`Codex: ${message.error?.message ?? 'no sign-in page'}`));
          current.url = message.result.authUrl;
          onUrl(current.url);
        } else if (message.method === 'account/login/completed') {
          finish(message.params?.success ? null : new Error(`Sign-in didn't finish${message.params?.error ? `: ${message.params.error}` : '.'}`));
        }
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8').replace(ansi, '')).slice(-1000)));
    child.on('error', (error) => finish(new Error(`Couldn't run codex app-server: ${error.message}`)));
    child.on('close', () => finish(new Error(`Sign-in didn't finish${stderr.trim() ? `: ${stderr.trim().split(/\r?\n/).pop()}` : '.'}`)));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'humanizer', title: 'Humanizer', version: '0.1.0' }, capabilities: null } });
  });
}

/** Stops the sign-in in progress: codexLogin() then rejects with "Sign-in cancelled.". */
export function codexLoginCancel(): void {
  if (!login) return;
  login.cancelled = true;
  kill(login.child);
  login = null;
}

/** Opens the sign-in page again, if the browser didn't. */
export function codexOpenLoginUrl(): void {
  if (login?.url) void shell.openExternal(login.url);
}

/**
 * The ChatGPT plan's usage limits (5-hour and weekly), asked of `codex app-server` (JSON-RPC, one
 * message a line: initialize, then account/rateLimits/read). Only for a ChatGPT sign-in.
 */
export function codexLimits(): Promise<CodexLimits> {
  if (authMethod() !== 'chatgpt') return Promise.reject(new Error('Usage limits are only for a ChatGPT sign-in.'));
  return appServer<RateLimitsAnswer>('account/rateLimits/read', { excludeResetCreditDetails: true }).then(limitsOf);
}

/** The models Codex offers this sign-in (model/list), as its model picker shows them. */
export async function codexModels(): Promise<AiModel[]> {
  if (!authMethod()) throw new Error('Sign in to Codex first.');
  type Listed = { model: string; displayName: string; description: string; hidden: boolean; isDefault?: boolean; supportedReasoningEfforts?: { reasoningEffort: string }[]; defaultReasoningEffort?: string };
  const answer = await appServer<{ data: Listed[] }>('model/list', { includeHidden: false });
  return answer.data
    .filter((m) => !m.hidden)
    .map((m) => ({
      id: m.model,
      label: m.displayName || m.model,
      description: m.description || undefined,
      isDefault: m.isDefault === true,
      efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort),
      defaultEffort: m.defaultReasoningEffort,
    }));
}

/**
 * Asks `codex app-server` one thing (JSON-RPC, one message a line: initialize, then `method`), and
 * stops it. Rejects after 30 seconds.
 */
function appServer<T>(method: string, params: object): Promise<T> {
  if (!codexVersion()) return Promise.reject(new Error('The Codex CLI isn\'t installed.'));
  return new Promise((resolve, reject) => {
    const child = startCodex('app-server', 'pipe');
    let done = false;
    const finish = (error: Error | null, result?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin?.end();
      kill(child);
      if (error) reject(error);
      else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error('Codex took too long to answer.')), 30_000);
    const send = (message: object) => child.stdin?.write(`${JSON.stringify(message)}\n`);
    let buffer = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        let message: { id?: number; result?: T; error?: { message?: string } };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) return finish(new Error(`Codex: ${message.error.message ?? 'initialize failed'}`));
          send({ method: 'initialized' });
          send({ id: 2, method, params });
        } else if (message.id === 2) {
          if (message.error || !message.result) return finish(new Error(`Codex: ${message.error?.message ?? 'no answer'}`));
          finish(null, message.result);
        }
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-1000)));
    child.on('error', (error) => finish(new Error(`Couldn't run codex app-server: ${error.message}`)));
    child.on('close', () => finish(new Error(`Codex app-server stopped${stderr.trim() ? `: ${stderr.trim().split(/\r?\n/).pop()}` : '.'}`)));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'humanizer', title: 'Humanizer', version: '0.1.0' }, capabilities: null } });
  });
}

type RateWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
type RateLimitsAnswer = { ordinaryUsageAllowed: boolean | null; rateLimits: { primary: RateWindow | null; secondary: RateWindow | null; planType: string | null } };

/** "5-hour", "Weekly", else the window's length. */
function windowLabel(minutes: number | null): string {
  if (minutes === 300) return '5-hour';
  if (minutes === 10080) return 'Weekly';
  if (!minutes) return 'Limit';
  if (minutes % 1440 === 0) return `${minutes / 1440}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

function limitsOf(answer: RateLimitsAnswer): CodexLimits {
  const { primary, secondary, planType } = answer.rateLimits;
  const windows = [primary, secondary]
    .filter((w): w is RateWindow => !!w)
    .map((w) => ({ label: windowLabel(w.windowDurationMins), usedPercent: Math.max(0, Math.min(100, w.usedPercent)), resetsAt: w.resetsAt ? w.resetsAt * 1000 : null }));
  return { plan: planType, allowed: answer.ordinaryUsageAllowed, windows };
}

/** Quotes an argument for cmd.exe (the paths here have no quotes of their own). */
const quote = (arg: string) => (/^[\w./:=-]+$/.test(arg) ? arg : `"${arg}"`);

/** Whether Codex can be asked now: signed in (in the chosen source) and installed. */
export const codexReady = (): boolean => !!authMethod() && !!codexVersion();

/**
 * Asks Codex once: `codex exec` in an empty temp folder, read-only, without saving the session or
 * reading config.toml, its answer held to `schema` and read from the file -o writes.
 * Aborted (signal), it rejects with "Stopped."; after `timeoutMs`, with a timeout.
 */
/** effort: the model's reasoning effort ("low" spends the least of the plan's usage). */
export function codexExec<T>(prompt: string, schema: object, signal?: AbortSignal, { timeoutMs = 180_000, effort, model }: { timeoutMs?: number; effort?: string; model?: string } = {}): Promise<T> {
  if (!authMethod()) return Promise.reject(new Error('Sign in to Codex in Settings first.'));
  if (!codexVersion()) return Promise.reject(new Error('The Codex CLI isn\'t installed. Run "npm i -g @openai/codex", then try again.'));
  if (signal?.aborted) return Promise.reject(new Error('Stopped.'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'humanizer-codex-'));
  const schemaFile = path.join(dir, 'schema.json');
  const out = path.join(dir, 'answer.json');
  fs.writeFileSync(schemaFile, JSON.stringify(schema));
  const args = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox',
    'read-only',
    '--ignore-user-config',
    '--ignore-rules',
    '--color',
    'never',
    ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []),
    ...(model ? ['-m', model] : []),
    '-C',
    dir,
    '--output-schema',
    schemaFile,
    '-o',
    out,
    '-',
  ];

  return new Promise((resolve, reject) => {
    const child = isWindows
      ? spawn(['codex', ...args].map(quote).join(' '), { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: codexEnv() })
      : spawn('codex', args, { stdio: ['pipe', 'pipe', 'pipe'], env: codexEnv() });
    let stopped: string | null = null;
    const stop = (why: string) => {
      if (stopped) return;
      stopped = why;
      kill(child);
    };
    const onAbort = () => stop('Stopped.');
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => stop(`Codex took more than ${Math.round(timeoutMs / 60_000)} minutes. Try again.`), timeoutMs);
    let output = '';
    const keep = (chunk: Buffer) => (output = (output + chunk.toString('utf8').replace(ansi, '')).slice(-4000));
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fs.rmSync(dir, { recursive: true, force: true });
    };
    child.on('error', (error) => {
      done();
      reject(new Error(`Couldn't run codex exec: ${error.message}`));
    });
    child.on('close', (code) => {
      let answer: T | null = null;
      try {
        answer = JSON.parse(fs.readFileSync(out, 'utf8')) as T;
      } catch {
        // No answer written.
      }
      done();
      if (stopped) return reject(new Error(stopped));
      if (answer) return resolve(answer);
      const last = output.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
      reject(new Error(`Codex didn't answer${code ? ` (exit ${code})` : ''}${last ? `: ${last}` : '.'}`));
    });
    child.stdin?.end(prompt);
  });
}

function kill(child: ChildProcess): void {
  if (isWindows && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill();
}
