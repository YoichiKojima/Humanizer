import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronDown, ClipboardPaste, History, Info, ListChecks, Loader2, LogIn, Minus, Pin, Power, ScanSearch, Settings, TriangleAlert, WandSparkles, X } from 'lucide-react';
import { AI_NAMES, useAiState } from './ai-setting';
import { GhostIcon, OpacityRange } from './controls';
import { HistoryView, saveRun, type SavedRun } from './history';
import { CONFIRM_NEVER_TRAY, SettingsView, TRAY_MODE_CHANGED, type SettingsTarget } from './settings-view';
import { bestOf, ResultModal } from './result-modal';
import { DetectPanel, type Detection } from './detect-panel';
import { InstructionsPanel, type InstructionChecking } from './instructions-panel';
import { USE_INSTRUCTIONS } from './features';
import type { ApiState } from '../desktop';
import { commonText } from '../common-text';
import { ThemePicker, useDismiss } from './theme';
import { cn, dialogClass, primaryButton, secondaryButton } from './utils';
import { useGhost, useOpacity, usePinned } from './window-look';

type Page = 'main' | 'history' | 'settings';

/**
 * The window: a title bar (drag it to move the window) with pin, minimize and close at its right
 * (macOS: the native traffic lights instead); under it a toolbar with the ghost and opacity pill
 * at the left and the theme and Settings buttons at the right; then the page.
 */
export function App() {
  const [page, setPage] = useState<Page>('main');
  // The Settings section to open to (from an "Open Settings" elsewhere); null: the top.
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | null>(null);
  const settingsOpen = page === 'settings';
  const historyOpen = page === 'history';
  // A run picked in History, for the main page to show.
  const [reopen, setReopen] = useState<SavedRun | null>(null);
  return (
    <>
      <header id="titlebar" className="titlebar relative flex h-9 shrink-0 items-center gap-2 border-b border-border/60 bg-background text-foreground select-none">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <span className="grid size-4.5 place-items-center rounded-md bg-gradient-primary text-[10px] font-black text-primary-foreground">H</span>
          Humanizer
        </span>
        {!window.desktop.nativeWindowButtons && <WindowButtons />}
      </header>

      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-4">
        {(window.desktop.ghostSupported || window.desktop.opacitySupported) && (
          // One pill for how the window shows: ghost mode, and the opacity slider that opens beside it on hover or focus.
          <div className="group/look relative flex h-9.5 items-center rounded-full border border-border bg-card/60 p-1">
            {window.desktop.ghostSupported && <GhostButton />}
            {window.desktop.opacitySupported && <OpacitySlider />}
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-pressed={historyOpen}
            aria-label="History"
            title="History"
            onClick={() => setPage(historyOpen ? 'main' : 'history')}
            className="inline-flex size-9.5 items-center justify-center rounded-full border border-border bg-card/60 text-foreground transition hover:bg-accent aria-pressed:bg-accent"
          >
            <History className="size-4" aria-hidden />
          </button>
          <ThemePicker />
          <button
            type="button"
            aria-pressed={settingsOpen}
            aria-label="Settings"
            title="Settings"
            onClick={() => {
              setSettingsTarget(null);
              setPage(settingsOpen ? 'main' : 'settings');
            }}
            className="inline-flex size-9.5 items-center justify-center rounded-full border border-border bg-card/60 text-foreground transition hover:bg-accent aria-pressed:bg-accent"
          >
            <Settings className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {settingsOpen && <SettingsView onBack={() => setPage('main')} target={settingsTarget} />}
        {historyOpen && (
          <HistoryView
            onBack={() => setPage('main')}
            onOpen={(run) => {
              setReopen(run);
              setPage('main');
            }}
          />
        )}
        {/* Kept mounted on the other pages, so a run goes on (and is followed) while they're open. */}
        <div className={cn('relative h-full', page !== 'main' && 'hidden')}>
          <MainView
            active={page === 'main'}
            onOpenSettings={(target) => {
              setSettingsTarget(target);
              setPage('settings');
            }}
            reopen={reopen}
            onReopened={() => setReopen(null)}
          />
        </div>
      </div>
      {window.desktop.trayPlatform && <NeverTrayDialog />}
    </>
  );
}

/** Text kept between runs, in localStorage. */
function useStoredText(key: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => localStorage.getItem(key) ?? '');
  return [
    text,
    (next) => {
      setText(next);
      localStorage.setItem(key, next);
    },
  ];
}

/**
 * The dashboard: Instructions (rules for the response) and Content, with Humanize on the seam between them. Humanize opens
 * the result window at once and sends the Content text to the tool set up in Settings → Humanize
 * API; the window follows the run live (results as they come, the best so far, Stop). Content is
 * left as it was: the result is copied from the window. Closing the window only hides it: while
 * the run goes on the button reads "Humanizing (results)…" and shows it again.
 * Once it has ended, Continue runs more rounds on the original text, adding to the same results.
 * Instructions can be typed in only while the AI chosen in Settings → AI (Codex or Claude) is signed in.
 */
function MainView({
  active,
  onOpenSettings,
  reopen,
  onReopened,
}: {
  active: boolean;
  /** Opens Settings, scrolled to that section. */
  onOpenSettings: (target: SettingsTarget) => void;
  reopen: SavedRun | null;
  onReopened: () => void;
}) {
  // Kept under its old key, so text typed before the rename stays.
  const [instructions, setInstructions] = useStoredText('hz-text-technical');
  const [content, setContent] = useStoredText('hz-text-content');
  // Only the Instructions use it: not asked while they're off (features.ts).
  const ai = useAiState(active && USE_INSTRUCTIONS);
  const aiReady = !!ai?.ready && USE_INSTRUCTIONS;
  const aiName = AI_NAMES[ai?.provider ?? 'codex'];
  const noAi = ai?.provider === 'none';
  const [error, setError] = useState<string | null>(null);
  // The latest run, live or ended; null: none to show.
  const [run, setRun] = useState<SavedRun | null>(null);
  // Whether the result window is open. Its × only hides it: the run goes on.
  const [shown, setShown] = useState(false);
  // The live run, for the IPC listeners.
  const live = useRef<SavedRun | null>(null);
  const busy = run?.status === 'running' || run?.status === 'stopping';
  // Detect AI: the Content text checked as it is; null: its window is closed.
  const [detection, setDetection] = useState<Detection | null>(null);
  const detectRun = useRef(0);
  // Check Instructions: the Content text checked by the chosen AI against the Instructions; null: closed.
  const [checking, setChecking] = useState<InstructionChecking | null>(null);
  const checkRun = useRef(0);

  const update = (change: (run: SavedRun) => SavedRun) => {
    if (!live.current) return;
    live.current = change(live.current);
    setRun(live.current);
  };

  useEffect(() => window.desktop.onHumanizeProgress((message) => update((r) => ({ ...r, progress: message }))), []);
  useEffect(
    () =>
      window.desktop.onHumanizeAttempt((attempt, maxAttempts) =>
        update((r) => {
          // A continued run counts on from the results before it (the original stays 0).
          const shift = (n?: number) => (n === undefined ? n : n + r.offset);
          const numbered = attempt.original
            ? attempt
            : {
                ...attempt,
                attempt: attempt.attempt + r.offset,
                // The AI's correction points at its result (and back): numbered the same way.
                ...(attempt.meaning && { meaning: { ...attempt.meaning, correctedIn: shift(attempt.meaning.correctedIn), correctedFrom: shift(attempt.meaning.correctedFrom) } }),
              };
          return { ...r, attempts: [...r.attempts.filter((a) => a.attempt !== numbered.attempt), numbered], maxAttempts: maxAttempts ? r.offset + maxAttempts : r.maxAttempts };
        }),
      ),
    [],
  );

  // A run picked in History: shown in the result window (a live run, if any, is shown instead).
  useEffect(() => {
    if (!reopen) return;
    if (!live.current) setRun(reopen);
    setShown(true);
    onReopened();
  }, [reopen]);

  /** Humanize the Content text; or, given the run that ended, run more rounds on its original text. */
  async function humanize(from?: SavedRun) {
    if (live.current || (!from && !content.trim())) return;
    setError(null);
    const original = from?.original ?? commonText(content).trim();
    const before = from?.attempts ?? [];
    const offset = before.reduce((last, a) => Math.max(last, a.attempt), 0);
    // Every round humanizes the original text, a continued run too.
    const input = original;
    // Continue carries on the same run, and so the same history entry.
    live.current = { id: from?.id ?? crypto.randomUUID(), startedAt: from?.startedAt ?? Date.now(), original, attempts: before, offset, status: 'running', maxAttempts: from?.maxAttempts };
    setRun(live.current);
    setShown(true);
    try {
      // The original is checked first (once per run): if it already passes, it isn't humanized.
      const value = await window.desktop.humanize(input, { detectOriginal: !before.some((a) => a.original) });
      const report = value.report;
      update((r) => ({
        ...r,
        status: 'done',
        attempts: report ? [...before, ...report.attempts.map((a) => (a.original ? a : { ...a, attempt: a.attempt + offset }))] : r.attempts,
        maxAttempts: report ? offset + report.maxAttempts : r.maxAttempts,
      }));
      if (live.current) saveRun(live.current);
      // Ended while hidden: show how it went.
      setShown(true);
    } catch (err) {
      const message = (err as Error).message;
      const stopped = message === 'Stopped.' || message === 'Stopped before any result.';
      const best = live.current && bestOf(live.current.attempts);
      if (best) {
        // Stopped (or failed) after some results: the best of them is the answer.
        update((r) => ({ ...r, status: 'stopped', error: stopped ? undefined : message }));
        if (live.current) saveRun(live.current);
        setShown(true);
      } else {
        setRun(null);
        if (!stopped) setError(message);
      }
    } finally {
      live.current = null;
    }
  }

  /** Detect: every detector's verdict on the Content text as it is. */
  async function detect() {
    const text = commonText(content).trim();
    if (!text) return;
    const id = ++detectRun.current;
    setDetection({ text, status: 'running' });
    try {
      const result = await window.desktop.detect(text);
      if (id === detectRun.current) setDetection({ text, status: 'done', result });
    } catch (err) {
      if (id === detectRun.current) setDetection({ text, status: 'done', error: (err as Error).message });
    }
  }

  function closeDetect() {
    // Closing while it runs stops it.
    detectRun.current++;
    window.desktop.detectStop();
    setDetection(null);
  }

  /** Check Instructions: the chosen AI says, rule by rule, whether the Content text follows the Instructions. */
  async function checkInstructions() {
    const text = commonText(content).trim();
    const rules = instructions.trim();
    if (!text || !rules) return;
    const id = ++checkRun.current;
    setChecking({ instructions: rules, text, status: 'running', by: aiName });
    try {
      const result = await window.desktop.aiCheck(rules, text);
      if (id === checkRun.current) setChecking({ instructions: rules, text, status: 'done', by: aiName, result });
    } catch (err) {
      if (id === checkRun.current) setChecking({ instructions: rules, text, status: 'done', by: aiName, error: (err as Error).message });
    }
  }

  function closeCheck() {
    // Closing while it runs stops it.
    checkRun.current++;
    window.desktop.aiCheckStop();
    setChecking(null);
  }

  function stop() {
    update((r) => ({ ...r, status: 'stopping' }));
    window.desktop.humanizeStop();
  }

  return (
    <main className="flex h-full w-full flex-col gap-3 p-4">
      {USE_INSTRUCTIONS && (
        <TextPanel
          id="instructions"
          label="Instructions"
          placeholder="Rules for the result, e.g. keep it formal, under 200 words…"
          text={instructions}
          onChange={setInstructions}
          disabled={!aiReady}
          disabledBadge={noAi ? 'Choose an AI in Settings' : `Sign in to ${aiName} to use`}
          disabledHint={
            <>
              <p className="text-sm font-semibold">{noAi ? 'Choose an AI to use Instructions' : `Sign in to ${aiName} to use Instructions`}</p>
              <p className="mt-1 text-xs text-muted-foreground">Instructions are checked with Codex (ChatGPT) or Claude. Pick one and sign in in Settings → AI.</p>
              <button type="button" onClick={() => onOpenSettings('ai')} className={cn(primaryButton, 'mt-3')}>
                <LogIn className="size-3.5" aria-hidden />
                {noAi ? 'Open AI settings' : `Sign in to ${aiName}`}
              </button>
            </>
          }
        />
      )}
      {/* On the seam between the two panels, as CamBridger's Start: it overlaps both, its ring
          (in the page's color) cutting it out of their edges. */}
      <div className={cn('relative z-10 flex items-center justify-center gap-2', USE_INSTRUCTIONS ? '-my-4' : '-mb-4')}>
        <button
          type="button"
          onClick={() => void detect()}
          disabled={busy || !content.trim()}
          title={busy ? 'Wait for Humanize to end' : content.trim() ? 'Check the Content text with every AI detector, without humanizing' : 'Type some Content first'}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-primary/60 bg-background px-3.5 text-sm font-medium text-foreground shadow-sm ring-4 ring-background transition hover:bg-primary/10 disabled:cursor-not-allowed disabled:[&>*]:opacity-60 disabled:text-muted-foreground disabled:hover:bg-background"
        >
          <ScanSearch className="size-3.5" aria-hidden />
          Detect AI
        </button>
        {aiReady && (
          <button
            type="button"
            onClick={() => void checkInstructions()}
            disabled={busy || !content.trim() || !instructions.trim()}
            title={
              busy
                ? 'Wait for Humanize to end'
                : !instructions.trim()
                  ? 'Write some Instructions first'
                  : !content.trim()
                    ? 'Type some Content first'
                    : `Ask ${aiName} whether the Content follows each of the Instructions`
            }
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-primary/60 bg-background px-3.5 text-sm font-medium text-foreground shadow-sm ring-4 ring-background transition hover:bg-primary/10 disabled:cursor-not-allowed disabled:[&>*]:opacity-60 disabled:text-muted-foreground disabled:hover:bg-background"
          >
            <ListChecks className="size-3.5" aria-hidden />
            Check Instructions
          </button>
        )}
        <HumanizeButton
          busy={busy}
          count={run?.attempts.filter((a) => !a.original).length ?? 0}
          canRun={!!content.trim()}
          onRun={() => void humanize()}
          onShow={() => setShown(true)}
          onOpenSettings={() => onOpenSettings('api')}
        />
      </div>
      <TextPanel
        id="content"
        label="Content"
        placeholder="Paste or type the text to humanize…"
        text={content}
        onChange={setContent}
        readOnly={busy}
        notice={
          error && (
            <p className="mb-2 flex items-start justify-between gap-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">
              <span className="min-w-0">{error}</span>
              {/Settings/.test(error) && (
                <button type="button" onClick={() => onOpenSettings('api')} className="shrink-0 font-semibold underline underline-offset-2">
                  Open Settings
                </button>
              )}
            </p>
          )
        }
      />
      <DetectPanel detection={active ? detection : null} onAgain={() => void detect()} onClose={closeDetect} />
      {USE_INSTRUCTIONS && <InstructionsPanel checking={active ? checking : null} onAgain={() => void checkInstructions()} onClose={closeCheck} />}
      <ResultModal
        // Not over another page: it waits until the main page is back.
        run={shown && active ? run : null}
        onStop={stop}
        onContinue={() => run && void humanize(run)}
        onClose={() => {
          // Only hides the window: a live run goes on, and the Humanize button shows it again.
          setShown(false);
          if (!live.current) setRun(null);
        }}
      />
    </main>
  );
}

/**
 * Humanize, and at its right end a menu of the API JSON's humanizers: clicking one humanizes
 * with it at once, and makes it the one Humanize uses (the same choice as in Settings). While a run goes on it reads "Humanizing (n)…"
 * and shows the results.
 */
function HumanizeButton({ busy, count, canRun, onRun, onShow, onOpenSettings }: { busy: boolean; count: number; canRun: boolean; onRun: () => void; onShow: () => void; onOpenSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const [api, setApi] = useState<ApiState | null>(null);
  const ref = useDismiss(open, () => setOpen(false));
  // Read again on each opening: the API JSON may have been edited.
  useEffect(() => {
    void window.desktop.apiState().then(setApi);
  }, [open]);
  const disabled = 'disabled:cursor-not-allowed disabled:opacity-100 disabled:[&>*]:opacity-60';
  // No Content: the whole pill greys out (solid, so the panels' edges don't show through). Its menu still opens.
  const empty = !busy && !canRun;
  const muted = 'bg-muted text-muted-foreground hover:bg-muted';
  return (
    <div ref={ref} className="relative flex rounded-full shadow-sm ring-4 ring-background">
      <button
        type="button"
        onClick={() => (busy ? onShow() : onRun())}
        disabled={!busy && !canRun}
        title={busy ? 'Show the results' : canRun ? `Humanize the Content text${api?.humanizer ? ` with ${api.humanizer}` : ''}` : 'Type some Content first'}
        className={cn(primaryButton, 'rounded-l-full rounded-r-none pr-3 pl-4', disabled, empty && muted)}
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <WandSparkles className="size-3.5" aria-hidden />}
        {busy ? `Humanizing (${count})…` : 'Humanize'}
      </button>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Choose the humanizer"
        title={api?.humanizer ? `Humanizer: ${api.humanizer}` : 'Choose the humanizer'}
        disabled={busy}
        onClick={() => setOpen((on) => !on)}
        className={cn(primaryButton, 'rounded-l-none rounded-r-full border-l border-primary-foreground/25 pr-2.5 pl-1.5', disabled, empty && cn(muted, 'border-border hover:bg-accent hover:text-foreground'))}
      >
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="absolute top-full left-1/2 z-50 mt-2 w-60 -translate-x-1/2 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-glow">
          <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold text-muted-foreground">Humanizer</p>
          {api?.humanizers.length ? (
            <ul role="listbox" aria-label="Humanizer">
              {api.humanizers.map((name) => {
                const active = name === api.humanizer;
                return (
                  <li key={name}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      title={canRun ? `Humanize the Content text with ${name}` : `Use ${name} (type some Content to humanize)`}
                      onClick={() => {
                        setOpen(false);
                        // Picks it, and humanizes with it straight away.
                        void window.desktop.apiSelect(name).then((next) => {
                          setApi(next);
                          if (canRun) onRun();
                        });
                      }}
                      className={cn('flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm', active ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                    >
                      <WandSparkles className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-3 pb-2 text-xs text-muted-foreground">{api?.error ?? 'No humanizers yet: import the API JSON in Settings.'}</p>
          )}
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Settings className="size-4" aria-hidden />
            Humanize API settings
          </button>
        </div>
      )}
    </div>
  );
}

/** A labelled text area that fills its share of the height. */
function TextPanel({
  id,
  label,
  text,
  onChange,
  notice,
  readOnly,
  disabled,
  disabledBadge = 'Not in use yet',
  disabledHint,
  placeholder,
}: {
  id: string;
  label: string;
  text: string;
  onChange: (text: string) => void;
  notice?: React.ReactNode;
  readOnly?: boolean;
  /** Shown but not in use: dimmed, can't be typed in. */
  disabled?: boolean;
  /** The tag by the label while disabled. */
  disabledBadge?: string;
  /** While disabled: a card over the text area, on a veil (why, and how to turn it on). */
  disabledHint?: React.ReactNode;
  /** Default: the label, then "…". */
  placeholder?: string;
}) {
  return (
    <section
      aria-disabled={disabled}
      className="relative flex min-h-0 flex-1 flex-col rounded-xl bg-card p-3 text-card-foreground ring-1 ring-foreground/10 focus-within:ring-primary/50"
    >
      <div className={cn('flex items-center gap-2 px-1 pb-2', disabled && 'opacity-60')}>
        <label htmlFor={`text-${id}`} className="flex items-center gap-2 text-sm font-semibold">
          {label}
          {disabled && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{disabledBadge}</span>}
        </label>
        <div className="-my-1 ml-auto flex items-center gap-0.5">
          {/* Paste: the clipboard's text in place of what's there. */}
          <IconButton label={`Paste into ${label}`} disabled={disabled || readOnly} onClick={() => void navigator.clipboard.readText().then((clip) => clip && onChange(commonText(clip)))}>
            <ClipboardPaste className="size-4" aria-hidden />
          </IconButton>
        </div>
      </div>
      {notice}
      <textarea
        id={`text-${id}`}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        // Ctrl+V pastes the same common text as the paste button (inserted as typing is, so Ctrl+Z undoes it).
        onPaste={(event) => {
          const clip = event.clipboardData.getData('text/plain');
          const text = commonText(clip);
          if (text === clip) return;
          event.preventDefault();
          document.execCommand('insertText', false, text);
        }}
        readOnly={readOnly}
        disabled={disabled}
        placeholder={placeholder ?? `${label}…`}
        spellCheck={false}
        className="min-h-24 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
      />
      {/* Over the text area, on a dimmed, blurred veil: why it's off, and how to turn it on. */}
      {disabled && disabledHint && (
        <div className="absolute inset-x-3 top-11 bottom-3 grid place-items-center overflow-y-auto rounded-lg bg-background/70 p-3 backdrop-blur-[2px]">
          <div role="note" className="max-w-xs rounded-xl bg-popover p-4 text-center text-popover-foreground shadow-xl ring-1 ring-foreground/10">
            {disabledHint}
          </div>
        </div>
      )}
    </section>
  );
}

/** A small icon button for a text panel's header. */
function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** Ghost mode: screen sharing, recording and screenshots get the window blank, while it still shows here. */
function GhostButton() {
  const [ghost, setGhost] = useGhost();
  const label = ghost ? 'Ghost mode on: hidden from screen sharing and recording. Click to show it again.' : 'Ghost mode: hide this window from screen sharing and recording';
  return (
    <button
      type="button"
      aria-pressed={ghost}
      aria-label={label}
      title={label}
      onClick={() => setGhost(!ghost)}
      className={cn('inline-flex size-7.5 items-center justify-center rounded-full transition', ghost ? 'bg-primary/15 text-primary hover:bg-primary/25' : 'text-foreground hover:bg-accent')}
    >
      <GhostIcon filled={ghost} className="size-4" />
    </button>
  );
}

/**
 * The window's opacity, in the pill: hidden until the pill is hovered or focused, then it opens
 * beside the ghost, and stays open while dragged. In a narrow window it opens as a popup below.
 */
function OpacitySlider() {
  const [percent, setOpacity] = useOpacity();
  const [dragging, setDragging] = useState(false);
  const change = (next: number, held: boolean) => {
    setDragging(held);
    setOpacity(next, held);
  };
  return (
    <>
      <div
        className={cn(
          'max-w-0 overflow-hidden opacity-0 transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none',
          dragging
            ? 'max-w-40 opacity-100 max-[400px]:max-w-0 max-[400px]:opacity-0'
            : 'min-[401px]:group-focus-within/look:max-w-40 min-[401px]:group-focus-within/look:opacity-100 min-[401px]:group-hover/look:max-w-40 min-[401px]:group-hover/look:opacity-100',
        )}
      >
        <div className="flex w-max cursor-pointer items-center gap-2 pr-2 pl-1 text-muted-foreground select-none" title={`Window opacity: ${percent}%`}>
          {window.desktop.ghostSupported && <span aria-hidden className="mr-0.5 h-5 w-px bg-border" />}
          <OpacityRange percent={percent} onChange={change} />
          <span className="w-8 text-right text-[11px] font-medium tabular-nums">{percent}%</span>
        </div>
      </div>
      <div className="invisible absolute top-full left-0 z-50 hidden -translate-y-1 pt-2 opacity-0 transition-[opacity,translate,visibility] duration-200 ease-out max-[400px]:block max-[400px]:group-focus-within/look:visible max-[400px]:group-focus-within/look:translate-y-0 max-[400px]:group-focus-within/look:opacity-100 max-[400px]:group-hover/look:visible max-[400px]:group-hover/look:translate-y-0 max-[400px]:group-hover/look:opacity-100 motion-reduce:transition-none">
        <div className="w-52 rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-glow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Window opacity</span>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">{percent}%</span>
          </div>
          <OpacityRange percent={percent} onChange={change} className="mt-3 block w-full" />
          <p className="mt-2.5 text-[11px] text-muted-foreground">
            <kbd className="font-sans">{window.desktop.shortcutModifier}↑ ↓</kbd> from anywhere
          </p>
        </div>
      </div>
    </>
  );
}

/**
 * Pin, minimize and close at the title bar's right end. The pin sits where maximize would (the
 * window doesn't maximize): filled in the primary color while on. Close goes red on hover.
 */
function WindowButtons() {
  const quitDialog = useRef<HTMLDialogElement>(null);
  const hideDialog = useRef<HTMLDialogElement>(null);
  const [pinned, setPinned] = usePinned();
  // With no tray icon, minimizing leaves nothing on screen: it asks first.
  async function minimize() {
    if (window.desktop.trayPlatform && (await window.desktop.trayMode()) === 'never') hideDialog.current?.showModal();
    else window.desktop.windowControl('minimize');
  }
  const button = 'titlebar-button inline-flex h-full w-7 items-center justify-center text-muted-foreground transition-colors hover:text-foreground';
  return (
    <div className="absolute inset-y-0 right-0 flex">
      <button
        type="button"
        aria-pressed={pinned}
        aria-label={pinned ? 'Unpin from top' : 'Keep on top'}
        title={pinned ? 'Unpin from top' : 'Keep on top'}
        onClick={() => setPinned(!pinned)}
        className={cn(button, 'hover:bg-foreground/10', pinned && 'text-primary hover:text-primary')}
      >
        <Pin className="size-3.5 rotate-45" strokeWidth={1.5} fill={pinned ? 'currentColor' : 'none'} aria-hidden />
      </button>
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => void minimize()} className={cn(button, 'hover:bg-foreground/10')}>
        <Minus className="size-3.5" strokeWidth={1.5} aria-hidden />
      </button>
      <button type="button" aria-label="Close" title="Close" onClick={() => quitDialog.current?.showModal()} className={cn(button, 'hover:bg-red-600 hover:text-white')}>
        <X className="size-3.5" strokeWidth={1.5} aria-hidden />
      </button>
      <QuitDialog dialog={quitDialog} onMinimize={() => void minimize()} />
      <HideDialog dialog={hideDialog} />
    </div>
  );
}

/** A dialog that closes on Escape or a click on its backdrop. */
function Dialog({ dialog, id, tone, title, detail, children }: { dialog: RefObject<HTMLDialogElement | null>; id: string; tone: 'info' | 'danger'; title: string; detail: string; children: React.ReactNode }) {
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-detail`}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
      className={dialogClass}
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start gap-3">
          <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', tone === 'danger' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary')}>
            {tone === 'danger' ? <TriangleAlert className="size-4" aria-hidden /> : <Info className="size-4" aria-hidden />}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="font-heading text-base font-semibold">
              {title}
            </h2>
            <p id={`${id}-detail`} className="text-sm text-muted-foreground">
              {detail}
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2">{children}</div>
      </div>
    </dialog>
  );
}

/** Close, confirmed: it quits the app. Offers to minimize instead. */
function QuitDialog({ dialog, onMinimize }: { dialog: RefObject<HTMLDialogElement | null>; onMinimize: () => void }) {
  return (
    <Dialog dialog={dialog} id="quit" tone="danger" title="Quit Humanizer?" detail="The app closes completely. Minimize to keep it running in the background.">
      <button
        type="button"
        autoFocus
        onClick={() => {
          dialog.current?.close();
          onMinimize();
        }}
        className={secondaryButton}
      >
        <Minus className="size-3.5" aria-hidden />
        Minimize
      </button>
      <button
        type="button"
        onClick={() => window.desktop.windowControl('close')}
        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-destructive px-2.5 text-sm font-medium text-white transition hover:bg-destructive/85"
      >
        <Power className="size-3.5" aria-hidden />
        Quit
      </button>
    </Dialog>
  );
}

/** Minimizing with no tray icon, confirmed: it says how to bring the window back. */
function HideDialog({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  return (
    <Dialog
      dialog={dialog}
      id="hide"
      tone="info"
      title="Minimize Humanizer?"
      detail={`It keeps running, but the tray icon is off, so nothing will show. Press ${window.desktop.shortcutModifier}H, or open Humanizer again, to bring it back.`}
    >
      <button type="button" onClick={() => dialog.current?.close()} className={secondaryButton}>
        Cancel
      </button>
      <button
        type="button"
        autoFocus
        onClick={() => {
          dialog.current?.close();
          window.desktop.windowControl('minimize');
        }}
        className={primaryButton}
      >
        <Minus className="size-3.5" aria-hidden />
        Minimize
      </button>
    </Dialog>
  );
}

/** Turning the tray icon off (Settings, or the tray menu's Hide), confirmed. */
function NeverTrayDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const ask = () => {
      if (!dialog.current?.open) dialog.current?.showModal();
    };
    window.addEventListener(CONFIRM_NEVER_TRAY, ask);
    const stop = window.desktop.onHideTrayRequest(ask);
    return () => {
      window.removeEventListener(CONFIRM_NEVER_TRAY, ask);
      stop();
    };
  }, []);
  return (
    <Dialog
      dialog={dialog}
      id="never-tray"
      tone="info"
      title="Hide the tray icon?"
      detail={`Humanizer isn't on the taskbar, so once it's minimized nothing will show. Press ${window.desktop.shortcutModifier}H, or open it again, to bring it back. You can turn the icon back on in Settings.`}
    >
      <button type="button" autoFocus onClick={() => dialog.current?.close()} className={secondaryButton}>
        Cancel
      </button>
      <button
        type="button"
        onClick={() => {
          dialog.current?.close();
          void window.desktop.trayMode('never').then(() => window.dispatchEvent(new Event(TRAY_MODE_CHANGED)));
        }}
        className={primaryButton}
      >
        Hide tray icon
      </button>
    </Dialog>
  );
}
