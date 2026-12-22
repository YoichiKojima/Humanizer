import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CircleCheck, Copy, ExternalLink, KeyRound, Monitor, LoaderCircle, LogIn, LogOut, RefreshCw } from 'lucide-react';
import type { CodexLimits as CodexLimitsData, CodexSource, CodexState } from '../desktop';
import { AI_CHANGED, aiChanged, useAiRefresh } from './ai-events';
import { cn, primaryButton, secondaryButton } from './utils';

// Settings → Codex: which Codex sign-in the app uses (this PC's, or its own for another account),
// who it's signed in as, and a sign-in that runs `codex login` (ChatGPT, in the browser).

const changed = aiChanged;

const SOURCES: { id: CodexSource; label: string; icon: typeof Monitor }[] = [
  { id: 'none', label: '', icon: LogOut },
  { id: 'pc', label: 'PC Codex', icon: Monitor },
  { id: 'custom', label: 'ChatGPT', icon: LogIn },
];

export function CodexSetting() {
  const [state, setState] = useState<CodexState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(() => void window.desktop.codexState().then(setState), []);
  useAiRefresh(read);
  useEffect(() => window.desktop.onCodexLoginUrl((loginUrl) => setState((s) => s && { ...s, loginUrl })), []);

  async function run(action: () => Promise<CodexState>) {
    setError(null);
    try {
      setState(await action());
    } catch (err) {
      const message = (err as Error).message;
      if (message !== 'Sign-in cancelled.') setError(message);
      setState(await window.desktop.codexState());
    }
    changed();
  }

  function signOut() {
    void run(() => window.desktop.codexLogout());
  }

  function signIn() {
    setState((s) => s && { ...s, signingIn: true, loginUrl: undefined });
    void run(() => window.desktop.codexLogin());
  }

  /**
   * PC Codex: switch to this PC's sign-in (read again from ~/.codex). ChatGPT: switch to
   * Humanizer's own; signing in is from its Open sign-in page and Copy URL buttons.
   */
  async function choose(source: CodexSource) {
    setError(null);
    if (source === state?.source) return;
    const next = await window.desktop.codexSetSource(source);
    setState(next);
    changed();
  }

  if (!state) return <p className="text-xs text-muted-foreground">Loading…</p>;
  const custom = state.source === 'custom';

  return (
    <div className="flex flex-col gap-3">
      <div>
        <div role="radiogroup" aria-label="Codex account" className="flex flex-wrap gap-2">
          {SOURCES.filter((item) => item.id !== 'none').map((item) => {
            const active = item.id === state.source;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => void choose(item.id)}
                className={cn(active ? primaryButton : secondaryButton, 'disabled:cursor-not-allowed disabled:opacity-60')}
              >
                <item.icon className="size-3.5" aria-hidden />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {state.signedIn ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <Account state={state} />
            {/* This PC's Codex: Humanizer stops using it; ~/.codex stays signed in. */}
            <button
              type="button"
              onClick={signOut}
              title={custom ? undefined : "Stop using this PC's Codex in Humanizer. The Codex app and CLI stay signed in."}
              className={cn(secondaryButton, 'ml-auto shrink-0 text-destructive')}
            >
              <LogOut className="size-3.5" aria-hidden />
              Sign out
            </button>
          </div>
        </div>
      ) : !state.cli ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs">
          Install the Codex CLI first: <code className="font-mono">npm i -g @openai/codex</code>, then come back here.
        </p>
      ) : custom || state.signingIn ? (
        <SignInButtons loginUrl={state.loginUrl} signingIn={state.signingIn} onStart={signIn} onOpen={() => window.desktop.codexOpenLoginUrl()} />
      ) : (
        <p className="text-xs text-muted-foreground">
          {state.source === 'none' ? (
            'Not signed in.'
          ) : (
            <>
              No Codex sign-in found on this PC (<span className="font-mono break-all">{state.authFile}</span>). Sign in to the Codex app, or click ChatGPT.
            </>
          )}
        </p>
      )}

      {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}

/**
 * Open sign-in page and Copy URL. Before the sign-in page's address is known, either one starts the
 * sign-in (onStart, unless it's running) and does its part once the address comes. onOpen: opens it
 * in the browser.
 */
export function SignInButtons({ loginUrl, signingIn, onStart, onOpen }: { loginUrl?: string; signingIn: boolean; onStart: () => void; onOpen: () => void }) {
  const pending = useRef<'open' | 'copy' | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  function act(action: 'open' | 'copy', url: string) {
    if (action === 'open') onOpen();
    else void navigator.clipboard.writeText(url).then(() => setCopied(true));
  }

  // The address came: do what was asked for meanwhile.
  useEffect(() => {
    if (!loginUrl || !pending.current) return;
    const action = pending.current;
    pending.current = null;
    act(action, loginUrl);
  }, [loginUrl]);

  function click(action: 'open' | 'copy') {
    if (loginUrl) return act(action, loginUrl);
    pending.current = action;
    if (!signingIn) onStart();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => click('open')} className={primaryButton}>
        {signingIn && !loginUrl ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <ExternalLink className="size-3.5" aria-hidden />}
        Open sign-in page
      </button>
      <button type="button" onClick={() => click('copy')} className={secondaryButton}>
        {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
        {copied ? 'Copied' : 'Copy URL'}
      </button>
      {loginUrl && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LoaderCircle className="size-3 animate-spin" aria-hidden />
          Waiting for sign-in…
        </span>
      )}
    </div>
  );
}

/** Who it's signed in as: an initial, the name and plan, the email; or "API key". */
function Account({ state }: { state: CodexState }) {
  const apiKey = state.method === 'apikey';
  const title = apiKey ? 'API key' : (state.name ?? state.email ?? 'ChatGPT account');
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-sm font-semibold text-primary uppercase" aria-hidden>
        {apiKey ? <KeyRound className="size-4" /> : title.charAt(0)}
      </span>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{title}</span>
          {state.plan && <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground uppercase">{state.plan}</span>}
        </p>
        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
          <CircleCheck className="size-3 shrink-0 text-primary" aria-hidden />
          <span className="truncate">{apiKey ? 'Signed in with an API key' : (state.email && state.name ? state.email : 'Signed in with ChatGPT')}</span>
        </p>
      </div>
    </div>
  );
}

/** "15:40" today, else "Dec 30, 15:40". */
function resetTime(ms: number): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/**
 * Settings → Codex, at the right of its title: the ChatGPT plan's 5-hour and weekly usage, each a
 * bar with the percent used and when it resets. Asked again on click, and on focus (at most once a minute).
 * Nothing without a ChatGPT sign-in.
 */
export function CodexLimits({ provider = 'codex' }: { provider?: 'codex' | 'claude' }) {
  const [limits, setLimits] = useState<CodexLimitsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatgpt, setChatgpt] = useState(false);
  const last = useRef(0);

  const read = useCallback(async (force: boolean) => {
    // Codex: a ChatGPT sign-in; Claude: a Claude subscription.
    const plan = provider === 'claude' ? (await window.desktop.claudeState()).method === 'subscription' : (await window.desktop.codexState()).method === 'chatgpt';
    setChatgpt(plan);
    if (!plan) return setLimits(null);
    if (!force && Date.now() - last.current < 60_000) return;
    last.current = Date.now();
    setLoading(true);
    setError(null);
    try {
      setLimits(await (provider === 'claude' ? window.desktop.claudeLimits() : window.desktop.codexLimits()));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [provider]);

  useEffect(() => {
    void read(true);
    const onFocus = () => void read(false);
    const onChanged = () => {
      setLimits(null); // Another account's, maybe.
      void read(true);
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener(AI_CHANGED, onChanged);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(AI_CHANGED, onChanged);
    };
  }, [read]);

  if (!chatgpt) return null;
  return (
    <button
      type="button"
      onClick={() => void read(true)}
      disabled={loading}
      title={error ?? (provider === 'claude' ? 'Usage of your Claude plan. Click to refresh.' : 'Usage of your ChatGPT plan in Codex. Click to refresh.')}
      className="-m-1.5 flex w-[calc(100%+0.75rem)] flex-col gap-1.5 rounded-lg p-1.5 text-left transition hover:bg-muted/60 disabled:cursor-progress"
    >
      {!limits ? (
        <span className={cn('flex items-center gap-1.5 text-xs', error ? 'text-destructive' : 'text-muted-foreground')}>
          {loading ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
          {loading ? 'Reading limits…' : "Couldn't read limits"}
        </span>
      ) : (
        limits.windows.map((w) => {
          const used = Math.round(w.usedPercent);
          return (
            <span key={w.label} className={cn('block', loading && 'opacity-60')}>
              <span className="flex items-center gap-2 text-xs">
                <span className="w-11 shrink-0 font-medium">{w.label}</span>
                <span
                  className="block h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/10"
                  role="meter"
                  aria-label={`${w.label} limit used`}
                  aria-valuenow={used}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  {used > 0 && (
                    <span
                      className={cn('block h-full min-w-1 rounded-full', used >= 90 ? 'bg-destructive' : used >= 70 ? 'bg-amber-500' : 'bg-primary')}
                      style={{ width: `${used}%` }}
                    />
                  )}
                </span>
                <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{used}%</span>
              </span>
              {w.resetsAt && <span className="mt-0.5 block pl-[3.25rem] text-[10px] text-muted-foreground">Resets {resetTime(w.resetsAt)}</span>}
            </span>
          );
        })
      )}
      {limits?.allowed === false && <span className="text-[11px] font-medium text-destructive">Limit reached</span>}
    </button>
  );
}
