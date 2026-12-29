import { useEffect, useMemo, useRef, useState } from 'react';
import { diffWords } from 'diff';
import { Check, ChevronDown, CircleAlert, CircleCheck, CircleMinus, CircleStop, CircleX, Copy, FileText, Loader2, Play, Square, X } from 'lucide-react';
import type { ApiState, DetectorCheck, HumanizeAttempt, MeaningCheck } from '../desktop';
import { Picker } from './ai-setting';
import { useDismiss } from './theme';
import { cn, secondaryButton } from './utils';

// The result window. It opens as soon as Humanize is clicked and follows the run live: a loading
// animation until the first result, then the best result so far, with every result counted as it
// comes. Stop ends the run (closing the window only hides it); once it has ended, Continue runs more rounds on the
// original. The original is checked first: if it already passes, it isn't humanized, and either
// way it competes for the best. Three tabs. Result: the best text, the original included (with Copy),
// typed out as it arrives, its new words highlighted in green against the text it started from
// (removed words aren't shown), and each detector's verdict on it. Original: the text as it was
// given, and the detectors' verdicts on it. All results: every result (the original first), sortable
// by order or score, each with its verdicts and its text, highlighted against the original (every
// round humanizes the original afresh).

/** One Humanize run, as the window shows it. */
export type HumanizeRun = {
  original: string;
  attempts: HumanizeAttempt[];
  /** Results from before a Continue: this run's numbers count on from them. */
  offset: number;
  status: 'running' | 'stopping' | 'stopped' | 'done';
  /** The tool's latest progress message ("Attempt 2/10: checking…"). */
  progress?: string;
  maxAttempts?: number;
  /** Why it ended early, when not by Stop. */
  error?: string;
};

/**
 * The best result, the original (checked as it is) included: one that passed (every detector, and
 * the meaning kept) over one that didn't, then one whose meaning wasn't found changed, then the
 * lowest worst score (the earlier on a tie, so the original over a result). While a run goes on, one
 * still being checked (by the AI, or the AI's correction by the detectors) comes right after a passed
 * one: it's the likely answer, so the Result tab doesn't fall back to an older one meanwhile.
 */
export function bestOf(attempts: HumanizeAttempt[]): HumanizeAttempt | undefined {
  const changed = (a: HumanizeAttempt) => a.meaning?.same === false;
  const checking = (a: HumanizeAttempt) => !a.passed && !a.error && (a.meaning?.pending === true || (a.meaning?.correctedFrom !== undefined && a.checks.length === 0));
  const better = (a: HumanizeAttempt, b: HumanizeAttempt) =>
    a.passed !== b.passed ? a.passed : checking(a) !== checking(b) ? checking(a) : changed(a) !== changed(b) ? !changed(a) : a.worst < b.worst;
  return attempts.filter((a) => a.text).reduce<HumanizeAttempt | undefined>((best, a) => (!best || better(a, best) ? a : best), undefined);
}

/**
 * How much of text to show: when it changes while animate is on (a new result from a live run), it
 * types out at perSecond characters a second; otherwise (a run opened from History) it shows whole.
 */
function useStreamed(text: string, animate: boolean, perSecond = 1000): number {
  const [shown, setShown] = useState({ text: '', count: 0 });
  // Read when the text changes: a run ending mid-stream doesn't cut its typing short.
  const animated = useRef(animate);
  animated.current = animate;
  useEffect(() => {
    if (!text || !animated.current || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown({ text, count: text.length });
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const count = Math.min(text.length, Math.floor(((now - start) / 1000) * perSecond));
      setShown((last) => (last.text === text && last.count === count ? last : { text, count }));
      if (count < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, perSecond]);
  return shown.text === text ? shown.count : animate ? 0 : text.length;
}

type Tab = 'result' | 'original' | 'all';

/** How All results is ordered: as they came, or by score (failed results always last). */
type Sort = 'order' | 'lowest' | 'highest';
const SORTS: { id: Sort; label: string; title: string }[] = [
  { id: 'order', label: 'Order', title: 'In the order they came' },
  { id: 'lowest', label: 'Lowest AI', title: 'Best first: passed, then the lowest worst score' },
  { id: 'highest', label: 'Highest AI', title: 'Worst first: the highest worst score' },
];

/** Which results All results shows: all, those that passed, those whose meaning changed, those an AI detector flagged. */
type Filter = 'all' | 'passed' | 'meaning' | 'ai';
const FILTERS: { id: Filter; label: string; title: string }[] = [
  { id: 'all', label: 'All', title: 'Every result' },
  { id: 'passed', label: 'Passed', title: 'Results that passed every check' },
  { id: 'meaning', label: 'Meaning failed', title: 'Results whose meaning changed' },
  { id: 'ai', label: 'AI failed', title: 'Results an AI detector flagged' },
];

function filtered(attempts: HumanizeAttempt[], filter: Filter): HumanizeAttempt[] {
  if (filter === 'all') return attempts;
  if (filter === 'passed') return attempts.filter((a) => a.passed);
  if (filter === 'meaning') return attempts.filter((a) => a.meaning?.same === false);
  return attempts.filter((a) => a.checks.some((c) => c.passed === false));
}

function sorted(attempts: HumanizeAttempt[], sort: Sort): HumanizeAttempt[] {
  if (sort === 'order') return attempts;
  const failed = (a: HumanizeAttempt) => !!a.error || !a.text;
  const dir = sort === 'lowest' ? 1 : -1;
  // Lowest AI: a result whose meaning changed goes after the others (whatever its score).
  const changed = (a: HumanizeAttempt) => a.meaning?.same === false;
  return [...attempts].sort((a, b) => {
    if (failed(a) !== failed(b)) return failed(a) ? 1 : -1;
    if (sort === 'lowest' && changed(a) !== changed(b)) return changed(a) ? 1 : -1;
    if (a.passed !== b.passed) return (a.passed ? -1 : 1) * dir;
    return (a.worst - b.worst) * dir || a.attempt - b.attempt;
  });
}

/** "Original", or "Result n". */
const nameOf = (attempt: HumanizeAttempt) => (attempt.original ? 'Original' : (attempt.label ?? `Result ${attempt.attempt}`));

export function ResultModal({ run, onStop, onContinue, onClose }: { run: HumanizeRun | null; onStop: () => void; onContinue: () => void; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<Tab>('result');
  const [sort, setSort] = useState<Sort>('lowest');
  const [filter, setFilter] = useState<Filter>('all');
  const opened = !!run;
  // Each opening starts on Result, focused (so Escape closes it).
  useEffect(() => {
    if (!opened) return;
    setTab('result');
    panel.current?.focus();
  }, [opened]);
  // Escape closes it, while it's on screen (not under another page).
  useEffect(() => {
    if (!opened) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && panel.current?.offsetParent && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, onClose]);

  const running = run?.status === 'running' || run?.status === 'stopping';
  const attempts = [...(run?.attempts ?? [])].sort((a, b) => a.attempt - b.attempt);
  const results = attempts.filter((a) => !a.original);
  const original = attempts.find((a) => a.original);
  const chosen = bestOf(attempts);
  const streamed = useStreamed(chosen?.text ?? '', running);
  if (!run) return null;
  // Over the whole page under the toolbar (not a modal: the title bar and toolbar still work).
  return (
    <div className="absolute inset-0 z-20 bg-background/80 p-3">
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-labelledby="result-title"
        className="flex h-full w-full flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border p-4">
          <div className="min-w-0 flex-1">
            <h2 id="result-title" className="flex items-center gap-2 text-base font-semibold">
              {running && <Loader2 className="size-4 animate-spin text-amber-600 dark:text-amber-400" aria-hidden />}
              {running ? (run.status === 'stopping' ? 'Stopping…' : 'Humanizing…') : 'Humanized'}
            </h2>
            <Status run={run} count={results.length} chosen={chosen} />
          </div>
          <button
            type="button"
            aria-label="Close"
            title={running ? 'Hide (keeps humanizing)' : 'Close'}
            onClick={onClose}
            className="-m-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        </header>
        {/* Wraps in reverse: in a narrow window the buttons go up a line and the tabs stay on the border. */}
        <div className="flex flex-wrap-reverse items-end gap-x-1 border-b border-border px-3 pt-2">
          <div role="tablist" className="flex items-end gap-1">
            {(
              [
                { id: 'result', label: 'Result' },
                { id: 'original', label: 'Original' },
                { id: 'all', label: `All results (${results.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={cn(
                  '-mb-px rounded-t-md border-b-2 px-2.5 py-1.5 text-sm font-medium whitespace-nowrap transition',
                  tab === item.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="mb-1.5 ml-auto flex min-w-0 items-center gap-2 pt-1">
          {running ? (
            <button
              type="button"
              onClick={onStop}
              disabled={run.status === 'stopping'}
              title="Stop humanizing: keep the best result so far"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-destructive/40 px-3 text-xs font-semibold whitespace-nowrap text-destructive transition hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {run.status === 'stopping' ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Square className="size-3 fill-current" aria-hidden />}
              {run.status === 'stopping' ? 'Stopping…' : 'Stop'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onContinue}
              title="Run more rounds on the original text"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-primary/40 px-3 text-xs font-semibold whitespace-nowrap text-primary transition hover:bg-primary/10"
            >
              <Play className="size-3 fill-current" aria-hidden />
              Continue
            </button>
          )}
          <HumanizerPicker />
          </div>
        </div>
        <div className={cn('flex min-h-0 flex-1 flex-col gap-4 p-4', tab === 'all' || (tab === 'result' && !chosen) ? 'overflow-y-auto' : 'overflow-hidden')}>
          {tab === 'result' &&
            (chosen ? (
              <>
                {/* Which result this is, and the humanizer that made it. */}
                <div className="-mt-1 -mb-2 flex min-w-0 shrink-0 items-center gap-2">
                  {running ? (
                    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-primary">Best so far · {nameOf(chosen)}</span>
                  ) : (
                    <span className="shrink-0 text-[11px] font-medium whitespace-nowrap text-muted-foreground">{nameOf(chosen)}</span>
                  )}
                  {chosen.humanizer && (
                    <span className="ml-auto min-w-0 truncate rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground" title="The humanizer that made this result">
                      {chosen.humanizer}
                    </span>
                  )}
                </div>
                {/* The text scrolls on its own; the verdicts stay in view under it. */}
                <ThinScroll className="flex-1 rounded-lg border border-border bg-background/40">
                  <Highlighted before={run.original} after={chosen.text} limit={streamed} />
                </ThinScroll>
                {chosen.checks.length > 0 && (
                  <section className="shrink-0">
                    <h3 className="mb-2 text-sm font-semibold">AI detection</h3>
                    <CheckList key={chosen.attempt} checks={chosen.checks} meaning={chosen.meaning} />
                  </section>
                )}
              </>
            ) : running ? (
              <Loading message={run.progress} />
            ) : (
              <p className="text-sm text-muted-foreground">No result.</p>
            ))}
          {tab === 'original' && (
            <>
              <ThinScroll className="flex-1 rounded-lg border border-border bg-background/40">
                <p className="text-sm leading-relaxed whitespace-pre-wrap select-text">{run.original}</p>
              </ThinScroll>
              <section className="shrink-0">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  AI detection
                  {original && <span className="ml-auto">{verdictBadge(original)}</span>}
                </h3>
                {original?.checks.length ? (
                  <CheckList checks={original.checks} />
                ) : running && !results.length ? (
                  <Loading message="Checking the original…" small />
                ) : (
                  <p className="text-xs text-muted-foreground">Not checked: the detectors only check the original at the start of a run.</p>
                )}
              </section>
            </>
          )}
          {tab === 'all' &&
            (attempts.length ? (
              <>
                <div className="-mt-1 flex flex-wrap items-center justify-between gap-2">
                  <div className="w-36">
                    <Picker
                      compact
                      label="Filter the results"
                      value={filter}
                      options={FILTERS.map((item) => ({ value: item.id, label: `${item.label} (${filtered(attempts, item.id).length})` }))}
                      onChange={(value) => setFilter(value as Filter)}
                    />
                  </div>
                  <div role="radiogroup" aria-label="Sort the results" className="inline-flex rounded-full border border-border p-0.5">
                    {SORTS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={sort === item.id}
                        title={item.title}
                        onClick={() => setSort(item.id)}
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition',
                          sort === item.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
                {filtered(attempts, filter).length ? (
                  <Attempts original={run.original} attempts={sorted(filtered(attempts, filter), sort)} chosen={chosen?.attempt} />
                ) : (
                  <p className="text-xs text-muted-foreground">{running ? 'No results match this filter yet.' : 'No results match this filter.'}</p>
                )}
                {running && <Loading message={run.progress} small />}
              </>
            ) : running ? (
              <Loading message={run.progress} />
            ) : null)}
        </div>
        <footer className="flex justify-end gap-2 border-t border-border p-3">
          <CopyButton text={chosen?.text ?? ''} label={chosen?.original ? 'Copy text' : 'Copy humanized text'} disabled={!chosen} />
          <button type="button" onClick={onClose} className={secondaryButton}>
            {running ? 'Hide' : 'Close'}
          </button>
        </footer>
      </section>
    </div>
  );
}

/**
 * A scrolling box with a very thin scrollbar of its own, inside its border, shown while the box
 * is hovered (or the bar dragged). Drawn here rather than by the browser, whose scrollbar doesn't
 * reliably repaint when only hovering changes its look.
 */
export function ThinScroll({ className, children }: { className?: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ top: number; height: number } | null>(null);
  const [hovered, setHovered] = useState(false);
  const drag = useRef<{ y: number; scrollTop: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const inset = 6; // The bar's gap from the box's top and bottom.

  const measure = () => {
    const el = box.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= clientHeight + 1) return setThumb(null);
    const track = clientHeight - inset * 2;
    const height = Math.max(24, (track * clientHeight) / scrollHeight);
    setThumb({ top: inset + (scrollTop / (scrollHeight - clientHeight)) * (track - height), height });
  };
  useEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  const scrollBy = (event: React.PointerEvent) => {
    const el = box.current;
    if (!el || !drag.current || !thumb) return;
    const track = el.clientHeight - inset * 2 - thumb.height;
    el.scrollTop = drag.current.scrollTop + ((event.clientY - drag.current.y) / Math.max(1, track)) * (el.scrollHeight - el.clientHeight);
  };

  return (
    <div className={cn('relative min-h-0', className)} onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <div ref={box} onScroll={measure} className="absolute inset-0 overflow-y-auto py-3 pr-4 pl-3">
        <div ref={content}>{children}</div>
      </div>
      {thumb && (
        <div
          aria-hidden
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { y: event.clientY, scrollTop: box.current?.scrollTop ?? 0 };
            setDragging(true);
          }}
          onPointerMove={scrollBy}
          onPointerUp={() => {
            drag.current = null;
            setDragging(false);
          }}
          className={cn(
            'absolute right-1 w-1 cursor-pointer rounded-full bg-muted-foreground/50 transition-opacity duration-150 hover:bg-muted-foreground',
            hovered || dragging ? 'opacity-100' : 'opacity-0',
            dragging && 'bg-muted-foreground',
          )}
          style={{ top: thumb.top, height: thumb.height }}
        />
      )}
    </div>
  );
}

/**
 * At the tab row's right end: the humanizer in use, and a menu to pick another for the next run
 * (Continue, or Humanize). The same choice as in Settings and on the Humanize button.
 */
function HumanizerPicker() {
  const [open, setOpen] = useState(false);
  const [api, setApi] = useState<ApiState | null>(null);
  const ref = useDismiss(open, () => setOpen(false));
  // Read again on each opening: the API JSON may have been edited.
  useEffect(() => {
    void window.desktop.apiState().then(setApi);
  }, [open]);
  if (!api?.humanizers.length) return null;
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        title="The humanizer for the next result (during a run, from the next one on)"
        onClick={() => setOpen((on) => !on)}
        className="inline-flex h-7 max-w-40 min-w-0 items-center gap-1 rounded-full border border-border px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
      >
        <span className="truncate">{api.humanizer ?? 'Choose…'}</span>
        <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <ul role="listbox" aria-label="Humanizer" className="absolute top-full right-0 z-50 mt-1.5 w-56 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-glow">
          {api.humanizers.map((name) => {
            const active = name === api.humanizer;
            return (
              <li key={name}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setOpen(false);
                    void window.desktop.apiSelect(name).then(setApi);
                  }}
                  className={cn('flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm', active ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                >
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {active && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Under the title: how the run stands. */
function Status({ run, count, chosen }: { run: HumanizeRun; count: number; chosen?: HumanizeAttempt }) {
  if (run.status === 'running' || run.status === 'stopping') {
    return <p className="mt-0.5 text-xs text-muted-foreground">{count ? `${count} result${count === 1 ? '' : 's'} so far` : 'Working on the first result…'}</p>;
  }
  if (chosen?.passed && chosen.original) {
    return (
      <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
        <CircleCheck className="size-3.5 shrink-0" aria-hidden />
        {count ? 'The original passes every detector: it is the best.' : 'The original already passes every detector: not humanized.'}
      </p>
    );
  }
  if (chosen?.passed) {
    return (
      <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
        <CircleCheck className="size-3.5 shrink-0" aria-hidden />
        Passed every detector on {chosen.label ? chosen.label : `result ${chosen.attempt}`}
        {chosen.meaning?.correctedFrom !== undefined ? `, with the meaning of result ${chosen.meaning.correctedFrom} put right by ${chosen.humanizer ?? 'Codex'}.` : chosen.meaning?.same ? ', with the same meaning as the original.' : '.'}
      </p>
    );
  }
  const stopped = run.status === 'stopped';
  return (
    <p className={cn('mt-0.5 flex items-start gap-1.5 text-xs font-medium', stopped ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400')}>
      {stopped ? <CircleStop className="mt-px size-3.5 shrink-0" aria-hidden /> : <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />}
      <span>
        {run.error ? `${run.error} ` : ''}
        {stopped ? `Stopped after ${count} result${count === 1 ? '' : 's'}.` : `Didn't pass every detector in ${count} result${count === 1 ? '' : 's'}.`}
        {chosen ? ` Showing ${chosen.original ? 'the original' : (chosen.label ?? `result ${chosen.attempt}`)}, the lowest score (worst: ${round(chosen.worst)}% AI).` : ''}
      </span>
    </p>
  );
}

/** Until there's a result: a shimmer of text lines, and what the tool is doing. */
function Loading({ message, small }: { message?: string; small?: boolean }) {
  return (
    <div className={cn('flex flex-col gap-3', small && 'gap-2')} role="status">
      {!small && (
        <div className="flex flex-col gap-2" aria-hidden>
          {[100, 94, 98, 88, 96, 72].map((width, index) => (
            <div key={index} className="h-3 animate-pulse rounded-full bg-muted" style={{ width: `${width}%`, animationDelay: `${index * 120}ms` }} />
          ))}
        </div>
      )}
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
        {message ?? 'Starting…'}
      </p>
    </div>
  );
}

/** One piece of the shown text: common, or new (green), with the original words it replaced. */
type Piece = { value: string; added: boolean; old?: string };

/** The humanized text against the original: removed words aren't shown, but are kept on the new words that took their place. */
function piecesOf(before: string, after: string): Piece[] {
  const pieces: Piece[] = [];
  let removed: string | undefined;
  for (const part of diffWords(before, after)) {
    if (part.removed) removed = (removed ?? '') + part.value;
    else if (part.added) {
      pieces.push({ value: part.value, added: true, old: removed });
      removed = undefined;
    } else {
      // Removed with nothing new after it: words dropped, shown nowhere.
      removed = undefined;
      pieces.push({ value: part.value, added: false });
    }
  }
  return merged(pieces);
}

/**
 * Joins new pieces split only by whitespace ("were" " " "performed") into one, so a changed phrase
 * reads as one mark rather than a row of separate word boxes.
 */
function merged(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const last = out[out.length - 1];
    const next = pieces[i + 1];
    if (last?.added && !piece.added && /^\s+$/.test(piece.value) && next?.added) {
      last.value += piece.value + next.value;
      last.old = [last.old, next.old].filter(Boolean).join(' ').replace(/\s+/g, ' ') || undefined;
      i++;
    } else if (last?.added && piece.added) {
      last.value += piece.value;
      last.old = [last.old, piece.old].filter(Boolean).join(' ').replace(/\s+/g, ' ') || undefined;
    } else out.push({ ...piece });
  }
  return out;
}

/**
 * The humanized text, its new words in green; words it dropped aren't shown. Hovering a green
 * piece pops up the original words it replaced. With limit: only its first limit characters, and
 * a caret, while it types out.
 */
function Highlighted({ before, after, limit }: { before: string; after: string; limit?: number }) {
  const pieces = useMemo(() => piecesOf(before, after), [before, after]);
  const [hover, setHover] = useState<{ old?: string; rect: DOMRect } | null>(null);
  const typing = limit !== undefined && limit < after.length;
  let left = limit ?? Infinity;
  return (
    <>
      <p className="text-sm leading-relaxed whitespace-pre-wrap select-text">
        {pieces.map((piece, index) => {
          if (left <= 0) return null;
          const value = piece.value.slice(0, left);
          left -= value.length;
          return piece.added ? (
            <span
              key={index}
              onMouseEnter={(event) =>
                setHover({
                  old: piece.old,
                  rect: event.currentTarget.getBoundingClientRect(),
                })
              }
              onMouseLeave={() => setHover(null)}
              className="cursor-help rounded-[3px] text-emerald-700 underline decoration-emerald-500/50 decoration-[1.5px] underline-offset-[3px] box-decoration-clone transition-colors hover:bg-emerald-500/15 hover:decoration-emerald-500 dark:text-emerald-300"
            >
              {value}
            </span>
          ) : (
            <span key={index}>{value}</span>
          );
        })}
        {typing && <span aria-hidden className="ml-px inline-block h-[1.1em] w-0.5 animate-pulse bg-primary align-text-bottom" />}
      </p>
      {hover && <OriginalPopup old={hover.old} rect={hover.rect} />}
    </>
  );
}

/** Under (or, near the bottom, over) a hovered green piece: the original words it replaced. */
function OriginalPopup({ old, rect }: { old?: string; rect: DOMRect }) {
  const width = 288;
  const below = rect.bottom + 120 < window.innerHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const text = old?.trim();
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-50 rounded-lg bg-popover px-3 py-2 text-popover-foreground shadow-lg ring-1 ring-foreground/15"
      style={{
        left,
        maxWidth: width,
        ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }),
      }}
    >
      {text ? <p className="text-xs whitespace-pre-wrap text-red-600 dark:text-red-400">{text}</p> : <p className="text-xs text-muted-foreground">Not in the original</p>}
    </div>
  );
}

/** Each result (the original too) in the order given: its verdict per detector, and its text (folded). */
function Attempts({ original, attempts, chosen }: { original: string; attempts: HumanizeAttempt[]; chosen?: number }) {
  return (
    <ol className="flex flex-col gap-3">
      {attempts.map((attempt) => (
        <li key={attempt.attempt} className={cn('rounded-lg border p-3', checkingNow(attempt) ? 'border-amber-500' : attempt.attempt === chosen ? 'border-primary' : 'border-border')}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">
              {attempt.original ? <FileText className="size-3.5" aria-hidden /> : attempt.attempt}
            </span>
            <span className="text-sm font-semibold whitespace-nowrap">{nameOf(attempt)}</span>
            {attempt.humanizer && <span className="max-w-full min-w-0 truncate rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{attempt.humanizer}</span>}
            <span className="ml-auto shrink-0">{verdictBadge(attempt)}</span>
          </div>
          {attempt.error && <p className="mt-2 text-xs break-words text-destructive">{attempt.error}</p>}
          {(attempt.checks.length > 0 || attempt.meaning) && (
            <CheckList checks={attempt.checks} meaning={attempt.meaning} className="mt-2" />
          )}
          {attempt.text && (
            <details className="group mt-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none hover:text-foreground">Show text</summary>
              <div className="mt-2 flex flex-col gap-2 rounded-md border border-border p-2.5">
                {attempt.original ? (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap select-text">{attempt.text}</p>
                ) : (
                  <>
                    <p className="text-[11px] text-muted-foreground">Underlined in green: changed from the original (hover to see what it replaced)</p>
                    <Highlighted before={original} after={attempt.text} />
                  </>
                )}
                <div className="flex justify-end">
                  <CopyButton text={attempt.text} label="Copy" small />
                </div>
              </div>
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * The detectors' verdicts, then (meaning) the AI's on the meaning. Clicking one opens its whole
 * answer under it, and closes any other.
 */
export function CheckList({ checks, meaning, className }: { checks: DetectorCheck[]; meaning?: MeaningCheck; className?: string }) {
  const [openName, setOpenName] = useState<string | null>(null);
  const toggle = (key: string) => setOpenName((name) => (name === key ? null : key));
  return (
    <ul className={cn('divide-y divide-border rounded-md bg-muted/40 px-2.5', className)}>
      {checks.map((check) => (
        <CheckRow key={check.name} check={check} open={openName === check.name} onToggle={() => toggle(check.name)} />
      ))}
      {meaning && <MeaningRow meaning={meaning} open={openName === MEANING} onToggle={() => toggle(MEANING)} />}
    </ul>
  );
}

/** The meaning row's key among the open rows (no detector is named so). */
const MEANING = '\u0000meaning';

/** The AI's verdict (Codex or Claude): same meaning as the original, changed (each change under it), or not checked. */
function MeaningRow({ meaning, open, onToggle }: { meaning: MeaningCheck; open: boolean; onToggle: () => void }) {
  const changes = meaning.changes.length;
  return (
    <li className="py-1.5 text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        disabled={meaning.pending}
        title={meaning.pending ? undefined : open ? 'Hide the details' : 'Show the details'}
        className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded px-1 text-left enabled:hover:bg-muted"
      >
        {meaning.pending ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-amber-600 dark:text-amber-400" aria-label="Checking" />
        ) : meaning.same === null ? (
          <CircleMinus className="size-3.5 shrink-0 text-muted-foreground" aria-label="Skipped" />
        ) : meaning.same ? (
          <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Passed" />
        ) : (
          <CircleX className="size-3.5 shrink-0 text-red-600 dark:text-red-400" aria-label="Failed" />
        )}
        <span className="font-medium">Meaning</span>
        <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium text-muted-foreground">{meaning.by ?? 'Codex'}</span>
        <span className="ml-auto text-right">
          {meaning.pending ? (
            <span className="font-medium text-amber-600 dark:text-amber-400">Comparing with the original…</span>
          ) : meaning.same === null ? (
            <span className="text-muted-foreground">Skipped: {meaning.error?.slice(0, 60)}</span>
          ) : meaning.basedOn !== undefined ? (
            <span className="font-semibold">From result {meaning.basedOn}</span>
          ) : meaning.correctedFrom !== undefined ? (
            <span className="font-semibold">Corrected from result {meaning.correctedFrom}</span>
          ) : meaning.same ? (
            <span className="font-semibold">Same as the original</span>
          ) : meaning.correctedIn !== undefined ? (
            <span className="font-semibold text-red-600 dark:text-red-400">
              Changed in {changes || 1} place{changes === 1 || !changes ? '' : 's'} · corrected in result {meaning.correctedIn}
            </span>
          ) : (
            <span className="font-semibold text-red-600 dark:text-red-400">
              Changed in {changes || 1} place{changes === 1 || !changes ? '' : 's'}
            </span>
          )}
        </span>
        {!meaning.pending && <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />}
      </button>
      {open && !meaning.pending && (
        <div className="mt-1.5 flex max-h-[160px] flex-col gap-1.5 overflow-auto rounded-md border border-border bg-background/60 p-2 select-text">
          {meaning.error && <p className="text-destructive">{meaning.error}</p>}
          {meaning.summary && <p className="text-muted-foreground">{meaning.summary}</p>}
          {meaning.changes.map((change, index) => (
            <div key={index} className="rounded border border-border p-1.5">
              <p>
                <span className="text-muted-foreground">Original: </span>
                {change.original}
              </p>
              <p>
                <span className="text-muted-foreground">Result: </span>
                <span className="text-red-600 dark:text-red-400">{change.rewrite}</span>
              </p>
              <p className="mt-0.5 text-muted-foreground">{change.problem}</p>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

function CheckRow({ check, open, onToggle }: { check: DetectorCheck; open: boolean; onToggle: () => void }) {
  const need = check.pass.below !== undefined ? `needs < ${check.pass.below}` : `needs > ${check.pass.above}`;
  const unit = check.scoreIs === 'human' ? '% human' : '% AI';
  return (
    <li className="py-1.5 text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        title={open ? 'Hide the full response' : 'Show the full response'}
        className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded px-1 text-left hover:bg-muted"
      >
      {check.passed === null ? (
        <CircleMinus className="size-3.5 shrink-0 text-muted-foreground" aria-label="Skipped" />
      ) : check.passed ? (
        <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Passed" />
      ) : (
        <CircleX className="size-3.5 shrink-0 text-red-600 dark:text-red-400" aria-label="Failed" />
      )}
      <span className="font-medium">{check.name}</span>
      <span className="ml-auto text-right tabular-nums">
        {check.score === null ? (
          <span className="text-muted-foreground">Skipped: {check.error?.slice(0, 60)}</span>
        ) : (
          <>
            <span className="font-semibold">
              {check.score}
              {unit}
            </span>
            <span className="text-muted-foreground"> · {need}</span>
          </>
        )}
      </span>
      <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <pre className="mt-1.5 max-h-[100px] overflow-auto rounded-md border border-border bg-background/60 p-2 font-mono text-[11px] leading-snug break-all whitespace-pre-wrap select-text">
          {check.error && <span className="text-destructive">{check.error}{'\n\n'}</span>}
          {check.response ?? 'No response was kept for this check (it ran before responses were saved, or never got one).'}
        </pre>
      )}
    </li>
  );
}

/** Still being checked (the AI's meaning check, or the AI's correction before the detectors answer). */
function checkingNow(attempt: HumanizeAttempt): boolean {
  return !attempt.error && (attempt.meaning?.pending === true || (attempt.meaning?.correctedFrom !== undefined && attempt.checks.length === 0 && !attempt.passed));
}

function verdictBadge(attempt: HumanizeAttempt) {
  if (attempt.error) return <Badge tone="bad">Failed</Badge>;
  if (attempt.meaning?.pending) return <Badge tone="warn">Checking meaning…</Badge>;
  if (attempt.meaning?.same === false) return <Badge tone="bad">Meaning changed</Badge>;
  // The AI's correction, before the detectors answer.
  if (attempt.meaning?.correctedFrom !== undefined && attempt.checks.length === 0 && !attempt.passed) return <Badge tone="warn">Checking AI…</Badge>;
  if (attempt.passed) return <Badge tone="good">Passed</Badge>;
  return <Badge tone="warn">Not passed · {round(attempt.worst)}% AI</Badge>;
}

function Badge({ tone, children }: { tone: 'good' | 'warn' | 'bad'; children: React.ReactNode }) {
  const tones = {
    good: 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300',
    warn: 'bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300',
    bad: 'bg-red-500/15 text-red-700 ring-red-500/30 dark:text-red-300',
  };
  return <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1', tones[tone])}>{children}</span>;
}

function CopyButton({ text, label, small, disabled }: { text: string; label: string; small?: boolean; disabled?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
      className={cn(
        small
          ? 'inline-flex h-7 items-center gap-1 rounded-md border border-input bg-background px-2 text-xs font-medium hover:bg-muted'
          : 'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/80 disabled:cursor-not-allowed disabled:opacity-50',
      )}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? 'Copied' : label}
    </button>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;
