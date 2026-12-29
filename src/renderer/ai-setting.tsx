import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CircleCheck, KeyRound, Monitor } from 'lucide-react';
import type { AiModel, AiProvider, AiState, ClaudeState } from '../desktop';
import { AI_CHANGED, aiChanged, useAiRefresh } from './ai-events';
import { CodexSetting, SignInButtons } from './codex-setting';
import { cn, primaryButton } from './utils';

// Settings → AI: Codex (ChatGPT) or Claude (Claude Code) checks Instructions and each result's
// meaning. Under the switch: the chosen one's sign-in.

export const AI_NAMES: Record<AiProvider, string> = { codex: 'Codex', claude: 'Claude', none: 'No AI' };

/**
 * The chosen AI, and whether it can be asked now. Read again when `watch` turns true (back from
 * Settings), on focus and when it changes. null until known.
 */
export function useAiState(watch = true): AiState | null {
  const [state, setState] = useState<AiState | null>(null);
  const read = useCallback(() => void window.desktop.aiState().then(setState), []);
  useAiRefresh(read, watch);
  return state;
}

/** The Codex / Claude switch. The section's content under it is the chosen one's sign-in. */
export function AiProviderSwitch({ provider, onChange }: { provider: AiProvider; onChange: (provider: AiProvider) => void }) {
  return (
    <div role="radiogroup" aria-label="AI" className="inline-flex rounded-lg bg-muted p-0.5">
      {(Object.keys(AI_NAMES) as AiProvider[]).map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === provider}
          onClick={() => onChange(id)}
          className={cn(
            'rounded-md px-3 py-1 text-xs font-medium transition',
            id === provider ? 'bg-background text-foreground shadow-sm ring-1 ring-foreground/10' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {AI_NAMES[id]}
        </button>
      ))}
    </div>
  );
}

/** Settings → AI: the switch, then the chosen AI's sign-in. provider/onChange: from the section. */
export function AiSetting({ provider, onChange }: { provider: AiProvider; onChange: (provider: AiProvider) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <AiProviderSwitch provider={provider} onChange={onChange} />
      {provider === 'claude' ? <ClaudeSetting /> : provider === 'codex' ? <CodexSetting /> : null}
    </div>
  );
}

/** The chosen provider, kept with Settings → AI; changing it tells the rest of the app. */
export function useAiProvider(): [AiProvider | null, (provider: AiProvider) => void] {
  const state = useAiState();
  const [chosen, setChosen] = useState<AiProvider | null>(null);
  const change = useCallback((provider: AiProvider) => {
    setChosen(provider);
    void window.desktop.aiSetProvider(provider).then(() => aiChanged());
  }, []);
  return [chosen ?? state?.provider ?? null, change];
}

/**
 * Claude Code's sign-in on this PC, laid out as Codex's: the PC Claude button, then who it's signed
 * in as, or Open sign-in page and Copy URL (`claude auth login`, without opening the browser itself).
 */
function ClaudeSetting() {
  const [state, setState] = useState<ClaudeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useCallback(() => void window.desktop.claudeState().then(setState), []);
  useAiRefresh(read);
  useEffect(() => window.desktop.onClaudeLoginUrl((loginUrl) => setState((s) => s && { ...s, loginUrl })), []);

  async function signIn() {
    setError(null);
    setState((s) => s && { ...s, signingIn: true, loginUrl: undefined });
    try {
      setState(await window.desktop.claudeLogin());
    } catch (err) {
      const message = (err as Error).message;
      if (message !== 'Sign-in cancelled.') setError(message);
      setState(await window.desktop.claudeState());
    }
    aiChanged();
  }

  if (!state) return <p className="text-xs text-muted-foreground">Loading…</p>;

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="Claude account" className="flex flex-wrap gap-2">
        <button type="button" role="radio" aria-checked className={primaryButton}>
          <Monitor className="size-3.5" aria-hidden />
          PC Claude
        </button>
      </div>
      {state.signedIn ? (
        <ClaudeAccount state={state} />
      ) : !state.cli ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs">
          Install Claude Code first (<span className="font-mono">claude.com/claude-code</span>), then come back here.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <SignInButtons loginUrl={state.loginUrl} signingIn={state.signingIn} onStart={() => void signIn()} onOpen={() => window.desktop.claudeOpenLoginUrl()} />
          {state.signingIn && <ClaudeCodeEntry />}
        </div>
      )}
      {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}

/** The code the sign-in page shows, pasted here (as in VS Code), sent to Claude Code's sign-in. */
function ClaudeCodeEntry() {
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  async function submit() {
    if (!code.trim()) return;
    if (await window.desktop.claudeLoginCode(code)) {
      setSent(true);
      setCode('');
    }
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="claude-code" className="text-xs font-medium">
        Code from the sign-in page
      </label>
      <div className="flex gap-2">
        <input
          id="claude-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="Paste the code"
          spellCheck={false}
          autoComplete="off"
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary"
        />
        <button type="submit" disabled={!code.trim()} className={cn(primaryButton, 'disabled:opacity-50')}>
          Submit
        </button>
      </div>
      {sent && <p className="text-xs text-muted-foreground">Code sent. Waiting for Claude Code to finish signing in…</p>}
    </form>
  );
}

/** Who Claude Code is signed in as: an initial, the email and plan; or "API key". */
function ClaudeAccount({ state }: { state: ClaudeState }) {
  const apiKey = state.method === 'apikey';
  const title = apiKey ? 'API key' : (state.email ?? 'Claude account');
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
          <span className="truncate">{apiKey ? 'Claude Code, with an API key' : "Claude Code on this PC"}</span>
        </p>
      </div>
    </div>
  );
}

/** "xhigh" → "Extra high", else capitalized. */
const effortLabel = (effort: string) => (effort === 'xhigh' ? 'Extra high' : effort.charAt(0).toUpperCase() + effort.slice(1));

/** What each effort means, under its name in the list. */
const EFFORT_NOTES: Record<string, string> = {
  none: 'No reasoning: the fastest',
  minimal: 'Barely thinks: very fast',
  low: 'Quick; uses the least of the plan',
  medium: 'Balanced speed and care',
  high: 'More careful, slower',
  xhigh: 'Very careful; uses more of the plan',
  max: 'The most careful; the slowest',
};

type PickerOption = { value: string; label: string; description?: string };

/**
 * A dropdown whose list shows each option's description under its name (a native select can't).
 * Closes on a pick, a click outside, or Escape; ↑ ↓ and Enter move and pick while it's open.
 */
export function Picker({ label, value, options, onChange, disabled, placeholder, compact }: { label: string; value: string; options: PickerOption[]; onChange: (value: string) => void; disabled?: boolean; placeholder?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    const onDown = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  function onKey(event: React.KeyboardEvent) {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const option = options[active];
      if (option) onChange(option.value);
      setOpen(false);
    }
  }

  return (
    <div ref={root} className={cn('relative flex flex-col', compact ? 'gap-0' : 'gap-1')}>
      {!compact && <span className="text-xs font-medium">{label}</span>}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-label={compact ? label : undefined}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKey}
        title={current?.description}
        className={cn(
          'flex min-w-0 items-center gap-1 text-left text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60',
          compact ? 'h-6 w-full rounded-full border border-border px-2.5' : 'h-8 w-full rounded-md border border-border bg-background px-2',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label ?? placeholder ?? ''}</span>
        <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul role="listbox" aria-label={label} className={cn('absolute top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/15', compact ? 'left-0 w-40' : 'right-0 w-64')}>
          {options.map((option, index) => (
            <li
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              onMouseEnter={() => setActive(index)}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              className={cn('flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5', index === active && 'bg-muted')}
            >
              <Check className={cn('mt-0.5 size-3.5 shrink-0 text-primary', option.value !== value && 'invisible')} aria-hidden />
              <span className="min-w-0">
                <span className="block text-xs font-medium">{option.label}</span>
                {option.description && <span className="block text-[11px] leading-snug text-muted-foreground">{option.description}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Settings → AI, under the usage: the model and reasoning effort the chosen AI uses for Check
 * Instructions and the meaning check. Codex: the models it lists for this sign-in; Claude: Sonnet,
 * Opus, Fable or Haiku. Until one is picked, the provider's default model (marked) and its default
 * effort (the meaning check: Low).
 */
export function ModelSelect({ provider, disabled }: { provider: AiProvider; disabled?: boolean }) {
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [chosen, setChosen] = useState<{ model: string; effort: string }>({ model: '', effort: '' });
  const [error, setError] = useState<string | null>(null);
  // The chosen model and effort: read again on focus and when the AI changes.
  const read = useCallback(() => void window.desktop.aiState().then((state) => setChosen({ model: state.model ?? '', effort: state.effort ?? '' })), []);
  useAiRefresh(read);
  // The list: once (Codex starts a program to answer), and again after a sign-in if it failed.
  const [signIns, setSignIns] = useState(0);
  useEffect(() => {
    let current = true;
    window.desktop.aiModels(provider).then(
      (list) => current && (setModels(list), setError(null)),
      (err: Error) => current && setError(err.message),
    );
    return () => {
      current = false;
    };
  }, [provider, signIns]);
  useEffect(() => {
    if (!error) return;
    const again = () => setSignIns((n) => n + 1);
    window.addEventListener(AI_CHANGED, again);
    return () => window.removeEventListener(AI_CHANGED, again);
  }, [error]);

  const list = models ?? [];
  const fallback = list.find((m) => m.isDefault) ?? list[0];
  const model = list.find((m) => m.id === chosen.model) ?? fallback;
  const efforts = model?.efforts ?? [];
  // An effort this model doesn't take: its default.
  const effort = efforts.includes(chosen.effort) ? chosen.effort : '';

  function save(next: { model: string; effort: string }) {
    setChosen(next);
    void window.desktop.aiSetModel(provider, next.model, next.effort);
  }

  return (
    <div className="flex flex-col gap-2">
      <Picker
        label="Model"
        value={model?.id ?? ''}
        disabled={disabled || !models}
        placeholder={error ? 'Unavailable' : 'Loading…'}
        options={list.map((m) => ({ value: m.id, label: `${m.label}${m.isDefault ? ' (default)' : ''}`, description: m.description }))}
        onChange={(id) => {
          const next = list.find((m) => m.id === id);
          save({ model: id, effort: next?.efforts.includes(chosen.effort) ? chosen.effort : '' });
        }}
      />
      {efforts.length > 0 && (
        <Picker
          label="Effort"
          value={effort}
          options={[
            { value: '', label: `Default${model?.defaultEffort ? ` (${effortLabel(model.defaultEffort)})` : ''}`, description: 'What the model uses unless told otherwise' },
            ...efforts.map((e) => ({ value: e, label: effortLabel(e), description: EFFORT_NOTES[e] })),
          ]}
          disabled={disabled}
          onChange={(e) => save({ model: model?.id ?? '', effort: e })}
        />
      )}
      {error && <span className="text-[11px] break-words text-destructive">{error}</span>}
    </div>
  );
}
