import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, ExternalLink, KeyRound, Monitor, LoaderCircle, LogIn, LogOut, RefreshCw, X } from 'lucide-react';
import type { CodexLimits as CodexLimitsData, CodexSource, CodexState } from '../desktop';
import { cn, primaryButton, secondaryButton } from './utils';

// Settings → Codex: which Codex sign-in the app uses (this PC's, or its own for another account),
// who it's signed in as, and a sign-in that runs `codex login` (ChatGPT, in the browser).

/** Sent when the sign-in or its source changes here, so the limits and Instructions read it again. */
const CODEX_CHANGED = 'hz-codex-changed';
const changed = () => window.dispatchEvent(new Event(CODEX_CHANGED));

/** Calls read on mount, on window focus (changed from a terminal) and on CODEX_CHANGED. */
function useCodexRefresh(read: () => void, watch = true) {
  useEffect(() => {
    if (!watch) return;
    read();
    window.addEventListener('focus', read);
    window.addEventListener(CODEX_CHANGED, read);
    return () => {
      window.removeEventListener('focus', read);
      window.removeEventListener(CODEX_CHANGED, read);
    };
  }, [read, watch]);
}

/**
 * Whether Codex is signed in (ChatGPT or an API key), in the source chosen in Settings. Read again
 * when `watch` turns true (back from Settings) and on focus. False until known.
 */
export function useCodexSignedIn(watch = true): boolean {
  const [signedIn, setSignedIn] = useState(false);
  const read = useCallback(() => void window.desktop.codexState().then((state) => setSignedIn(state.signedIn)), []);
  useCodexRefresh(read, watch);
  return signedIn;
}

const SOURCES: { id: CodexSource; label: string; icon: typeof Monitor; hint: string }[] = [
  { id: 'none', label: '', icon: LogOut, hint: 'Signed out of Humanizer. Choose an account to use.' },
  { id: 'pc', label: 'Use PC Codex', icon: Monitor, hint: 'The account the Codex app and CLI use on this computer (~/.codex).' },
  { id: 'custom', label: 'Sign in with ChatGPT', icon: LogIn, hint: 'Another ChatGPT account, signed in only in Humanizer.' },
];

export function CodexSetting() {
  const [state, setState] = useState<CodexState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(() => void window.desktop.codexState().then(setState), []);
  useCodexRefresh(read);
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
   * Use PC Codex: switch to this PC's sign-in (read again from ~/.codex). Sign in with ChatGPT:
   * switch to Humanizer's own, and sign in at once unless it's already signed in.
   */
  async function choose(source: CodexSource) {
    setError(null);
    const next = await window.desktop.codexSetSource(source);
    setState(next);
    changed();
    if (source === 'custom' && !next.signedIn && next.cli) signIn();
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
                disabled={state.signingIn}
                onClick={() => void choose(item.id)}
                className={cn(active ? primaryButton : secondaryButton, 'disabled:cursor-not-allowed disabled:opacity-60')}
              >
                <item.icon className="size-3.5" aria-hidden />
                {item.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{SOURCES.find((item) => item.id === state.source)?.hint}</p>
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
      ) : state.signingIn ? (
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
            Finish signing in in your browser…
          </p>
          <div className="flex flex-wrap gap-2">
            {state.loginUrl && (
              <button type="button" onClick={() => window.desktop.codexOpenLoginUrl()} className={secondaryButton}>
                <ExternalLink className="size-3.5" aria-hidden />
                Open sign-in page
              </button>
            )}
            <button type="button" onClick={() => window.desktop.codexLoginCancel()} className={cn(secondaryButton, 'text-destructive')}>
              <X className="size-3.5" aria-hidden />
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {state.source === 'none' ? (
            'Not signed in.'
          ) : custom ? (
            'Not signed in. Click Sign in with ChatGPT to sign in.'
          ) : (
            <>
              No Codex sign-in found on this PC (<span className="font-mono break-all">{state.authFile}</span>). Sign in to the Codex app, or use Sign in with
              ChatGPT.
            </>
          )}
        </p>
      )}

      {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">{error}</p>}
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
export function CodexLimits() {
  const [limits, setLimits] = useState<CodexLimitsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatgpt, setChatgpt] = useState(false);
  const last = useRef(0);

  const read = useCallback(async (force: boolean) => {
    const state = await window.desktop.codexState();
    setChatgpt(state.method === 'chatgpt');
    if (state.method !== 'chatgpt') return setLimits(null);
    if (!force && Date.now() - last.current < 60_000) return;
    last.current = Date.now();
    setLoading(true);
    setError(null);
    try {
      setLimits(await window.desktop.codexLimits());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void read(true);
    const onFocus = () => void read(false);
    const onChanged = () => {
      setLimits(null); // Another account's, maybe.
      void read(true);
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener(CODEX_CHANGED, onChanged);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(CODEX_CHANGED, onChanged);
    };
  }, [read]);

  if (!chatgpt) return null;
  return (
    <button
      type="button"
      onClick={() => void read(true)}
      disabled={loading}
      title={error ?? 'Usage of your ChatGPT plan in Codex. Click to refresh.'}
      className="-m-1.5 flex w-[calc(100%+0.75rem)] flex-col gap-2.5 @sm:w-32 rounded-lg p-1.5 text-left transition hover:bg-muted/60 disabled:cursor-progress"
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
              <span className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium">{w.label}</span>
                <span className="text-muted-foreground tabular-nums">
                  <span className="font-semibold text-foreground">{used}%</span> used
                </span>
              </span>
              <span
                className="mt-1 block h-1.5 overflow-hidden rounded-full bg-foreground/10"
                role="meter"
                aria-label={`${w.label} limit used`}
                aria-valuenow={used}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                {used > 0 && (
                  <span
                    className={cn('block h-full min-w-1.5 rounded-full', used >= 90 ? 'bg-destructive' : used >= 70 ? 'bg-amber-500' : 'bg-primary')}
                    style={{ width: `${used}%` }}
                  />
                )}
              </span>
              {w.resetsAt && <span className="mt-1 block text-[11px] text-muted-foreground">Resets {resetTime(w.resetsAt)}</span>}
            </span>
          );
        })
      )}
      {limits?.allowed === false && <span className="text-[11px] font-medium text-destructive">Limit reached</span>}
    </button>
  );
}
