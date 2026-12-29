import { shell } from 'electron';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClaudeState, CodexLimits } from '../src/desktop';

// Settings → AI → Claude: the Claude Code CLI, signed in on this PC (~/.claude), asked with
// `claude -p`. Its answer is held to a JSON schema (--json-schema) and read from its JSON output's
// structured_output. It runs in an empty temp folder, with no tools, settings, MCP servers or
// slash commands, and doesn't save the session. Signing in is `claude auth login`, without it
// opening the browser (Settings opens or copies the page); only whether it's signed in, as whom and
// on which plan reach the page, never its tokens.

const isWindows = process.platform === 'win32';

/** The newest Claude Code that came with the VS Code extension (it puts none on the PATH). */
function vscodeClaude(): string | null {
  const dir = path.join(os.homedir(), '.vscode', 'extensions');
  try {
    const found = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith('anthropic.claude-code-'))
      .map((name) => path.join(dir, name, 'resources', 'native-binary', isWindows ? 'claude.exe' : 'claude'))
      .filter((file) => fs.existsSync(file))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return found[0] ?? null;
  } catch {
    return null;
  }
}

/** The `claude` program: on the PATH, else the native installer's, else the VS Code extension's. */
let cliPath: string | null | undefined;
function claudePath(): string | null {
  if (cliPath !== undefined) return cliPath;
  const lookup = spawnSync(isWindows ? 'where' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  const onPath = lookup.status === 0 ? lookup.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
  // On Windows, the .exe over npm's .cmd (which only runs through a shell).
  const fromPath = onPath.find((file) => /\.exe$/i.test(file)) ?? onPath[0];
  const native = path.join(os.homedir(), '.local', 'bin', isWindows ? 'claude.exe' : 'claude');
  cliPath = fromPath ?? (fs.existsSync(native) ? native : vscodeClaude());
  return cliPath;
}

/** Quotes an argument for cmd.exe, for npm's claude.cmd. */
const cmdQuote = (arg: string) => (/^[\w./:=-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`);

function startClaude(args: string[], cwd?: string, extraEnv?: NodeJS.ProcessEnv): ChildProcess {
  const file = claudePath()!;
  const stdio: ['pipe', 'pipe', 'pipe'] = ['pipe', 'pipe', 'pipe'];
  const env = extraEnv && { ...process.env, ...extraEnv };
  return isWindows && /\.(cmd|bat)$/i.test(file)
    ? spawn([file, ...args].map(cmdQuote).join(' '), { shell: true, windowsHide: true, stdio, cwd, env })
    : spawn(file, args, { windowsHide: true, stdio, cwd, env });
}

function kill(child: ChildProcess): void {
  if (isWindows && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill();
}

/** Runs claude to the end: its output, or why it failed. */
function runClaude(args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = startClaude(args);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => kill(child), timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-4000)));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin?.end();
  });
}

type AuthStatus = { loggedIn?: boolean; authMethod?: string; email?: string; subscriptionType?: string; orgName?: string };

// `claude auth status` takes a moment: answered from here for a few seconds.
let cached: { at: number; state: ClaudeState } | null = null;

/** Whether Claude Code is installed and signed in on this PC, and as whom. */
export async function claudeState(): Promise<ClaudeState> {
  if (cached && Date.now() - cached.at < 5_000) return withLogin(cached.state);
  if (cliPath === null) cliPath = undefined; // Installed since the last look?
  const cli = claudePath();
  let state: ClaudeState = { signedIn: false, cli, signingIn: false };
  if (cli) {
    try {
      const { stdout } = await runClaude(['auth', 'status', '--json'], 20_000);
      const status = JSON.parse(stdout) as AuthStatus;
      state = {
        signedIn: status.loggedIn === true,
        cli,
        method: status.authMethod === 'claude.ai' ? 'subscription' : status.loggedIn ? 'apikey' : undefined,
        email: status.email || undefined,
        plan: status.subscriptionType || undefined,
        signingIn: false,
      };
    } catch {
      // Not answered: read as signed out.
    }
  }
  cached = { at: Date.now(), state };
  return withLogin(state);
}

/** The state with the sign-in in progress, if any (never cached). */
const withLogin = (state: ClaudeState): ClaudeState => ({ ...state, signingIn: !!login, loginUrl: login?.url });

/** Whether Claude can be asked now. */
export async function claudeReady(): Promise<boolean> {
  return (await claudeState()).signedIn;
}

let login: { child: ChildProcess; url?: string; cancelled?: boolean } | null = null;

/**
 * Runs `claude auth login` (a Claude subscription): it waits for the browser on localhost. BROWSER
 * is set to a no-op, so it doesn't open the browser itself: onUrl gets the sign-in page's address
 * (Settings opens or copies it). Resolves once it's done.
 */
export function claudeLogin(onUrl: (url: string) => void): Promise<ClaudeState> {
  if (login) return Promise.reject(new Error('A sign-in is already in progress.'));
  if (!claudePath()) return Promise.reject(new Error('Claude Code isn\'t installed. Install it from https://claude.com/claude-code, then try again.'));
  cached = null;
  return new Promise((resolve, reject) => {
    const child = startClaude(['auth', 'login', '--claudeai'], undefined, { BROWSER: isWindows ? 'rem' : 'true' });
    const current: NonNullable<typeof login> = { child };
    login = current;
    let output = '';
    const read = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')).slice(-4000);
      const url = !current.url && output.match(/https:\/\/\S*claude\.(?:ai|com)\/\S*oauth\S*/)?.[0];
      if (url) {
        current.url = url;
        onUrl(url);
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('error', (error) => {
      if (login === current) login = null;
      reject(new Error(`Couldn't run claude auth login: ${error.message}`));
    });
    child.on('close', async (code) => {
      if (login === current) login = null;
      cached = null;
      if (current.cancelled) return reject(new Error('Sign-in cancelled.'));
      const state = await claudeState();
      if (code === 0 && state.signedIn) return resolve(state);
      const last = output.trim().split(/\r?\n/).filter((line) => line && !line.includes('Paste code')).slice(-2).join(' ');
      reject(new Error(`Sign-in didn't finish${last ? `: ${last}` : '.'}`));
    });
  });
}

/**
 * Sends the code the sign-in page shows to the sign-in in progress, as Claude Code asks for it on its
 * own input (like VS Code's). false: no sign-in is waiting for one.
 */
export function claudeLoginCode(code: string): boolean {
  const child = login?.child;
  if (!child?.stdin || !code.trim()) return false;
  child.stdin.write(`${code.trim()}\n`);
  return true;
}

/** Stops the sign-in in progress: claudeLogin() then rejects with "Sign-in cancelled.". */
export function claudeLoginCancel(): void {
  if (!login) return;
  login.cancelled = true;
  kill(login.child);
  login = null;
}

/** Opens the sign-in page in the browser. */
export function claudeOpenLoginUrl(): void {
  if (login?.url) void shell.openExternal(login.url);
}

/**
 * Asks Claude once: `claude -p` in an empty temp folder, with no tools, its answer held to `schema`.
 * Aborted (signal), it rejects with "Stopped."; after `timeoutMs`, with a timeout.
 * model: Sonnet 5.5 by default; effort: how hard it thinks ("low" spends the least of the plan).
 */
export function claudeExec<T>(
  prompt: string,
  schema: object,
  signal?: AbortSignal,
  { timeoutMs = 180_000, model = 'claude-sonnet-5-5', effort }: { timeoutMs?: number; model?: string; effort?: string } = {},
): Promise<T> {
  if (!claudePath()) return Promise.reject(new Error('Claude Code isn\'t installed. Install it from https://claude.com/claude-code, then try again.'));
  if (signal?.aborted) return Promise.reject(new Error('Stopped.'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'humanizer-claude-'));
  const args = [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
    '--model',
    model,
    ...(effort ? ['--effort', effort] : []),
    '--tools',
    '',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--system-prompt',
    'You review text for a writing tool. Answer only from the user message, with the structured output asked for.',
  ];

  return new Promise((resolve, reject) => {
    const child = startClaude(args, dir);
    let stopped: string | null = null;
    const stop = (why: string) => {
      if (stopped) return;
      stopped = why;
      kill(child);
    };
    const onAbort = () => stop('Stopped.');
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => stop(`Claude took more than ${Math.round(timeoutMs / 60_000)} minutes. Try again.`), timeoutMs);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-4000)));
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fs.rmSync(dir, { recursive: true, force: true });
    };
    child.on('error', (error) => {
      done();
      reject(new Error(`Couldn't run Claude Code: ${error.message}`));
    });
    child.on('close', (code) => {
      done();
      if (stopped) return reject(new Error(stopped));
      let result: { is_error?: boolean; result?: string; structured_output?: T } | null = null;
      try {
        result = JSON.parse(stdout);
      } catch {
        // Not JSON: an error before it could answer.
      }
      if (result && !result.is_error && result.structured_output) return resolve(result.structured_output);
      const why = (result?.result || stderr || stdout).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
      reject(new Error(`Claude didn't answer${code ? ` (exit ${code})` : ''}${why ? `: ${why}` : '.'}`));
    });
    child.stdin?.end(prompt);
  });
}

// ---- Usage limits ----
// Claude Code reports the plan's usage in a rate_limit_event of its stream-json output, so a
// one-word request to the smallest model (Haiku, no tools) is the way to read it.

type UsageWindow = { utilization?: number; resetsAt?: number; status?: string };
type RateLimitEvent = { type: 'rate_limit_event'; rate_limit_info?: { status?: string; unifiedWindows?: Record<string, UsageWindow> } };

/** "5-hour", "Weekly", "Weekly (Opus)", else the window's name made readable. */
function claudeWindowLabel(key: string): string {
  if (key === 'five_hour') return '5-hour';
  if (key === 'seven_day') return 'Weekly';
  const model = key.match(/^seven_day_(\w+)$/)?.[1];
  if (model) return `Weekly (${model.charAt(0).toUpperCase()}${model.slice(1)})`;
  return key.replace(/_/g, ' ');
}

// The windows' order: 5-hour first, then weekly, then per model.
const windowOrder = (key: string) => (key === 'five_hour' ? 0 : key === 'seven_day' ? 1 : 2);

/** The Claude plan's usage windows (5-hour, weekly), each with the percent used and when it resets. */
export async function claudeLimits(): Promise<CodexLimits> {
  const state = await claudeState();
  if (!state.signedIn || state.method !== 'subscription') throw new Error('Usage limits are only for a Claude subscription.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'humanizer-claude-'));
  try {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence'];
    const event = await new Promise<RateLimitEvent>((resolve, reject) => {
      const child = startClaude(args, dir);
      let buffer = '';
      let found: RateLimitEvent | null = null;
      const timer = setTimeout(() => kill(child), 60_000);
      child.stdout?.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        let end: number;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 1);
          try {
            const message = JSON.parse(line) as { type?: string };
            if (message.type === 'rate_limit_event') found = message as RateLimitEvent;
          } catch {
            // Not a message.
          }
        }
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(new Error(`Couldn't run Claude Code: ${error.message}`));
      });
      child.on('close', () => {
        clearTimeout(timer);
        if (found) resolve(found);
        else reject(new Error("Claude Code didn't report its usage."));
      });
      child.stdin?.end('Reply with the single word: ok');
    });
    const info = event.rate_limit_info ?? {};
    const windows = Object.entries(info.unifiedWindows ?? {})
      .sort(([a], [b]) => windowOrder(a) - windowOrder(b))
      .map(([key, w]) => ({
        label: claudeWindowLabel(key),
        // A fraction of the window (0.08: 8% used).
        usedPercent: Math.max(0, Math.min(100, (w.utilization ?? 0) * 100)),
        resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
      }));
    return { plan: state.plan ?? null, allowed: info.status ? info.status !== 'rejected' : null, windows };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
