import { useEffect, useRef } from 'react';
import { CircleAlert, CircleCheck, CircleX, ListChecks, Loader2, RotateCw, X } from 'lucide-react';
import type { InstructionCheck } from '../desktop';
import { ThinScroll } from './result-modal';
import { cn, secondaryButton } from './utils';

// The window of Check Instructions: the chosen AI (Codex or Claude) reads the Instructions and the Content text and
// says, rule by rule, whether the text follows them. It covers the page as the Detect AI window does.

/** by: the AI asked ("Codex" or "Claude"). */
export type InstructionChecking = { instructions: string; text: string; status: 'running' | 'done'; by: string; result?: InstructionCheck; error?: string };

export function InstructionsPanel({ checking, onAgain, onClose }: { checking: InstructionChecking | null; onAgain: () => void; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  const opened = !!checking;
  useEffect(() => {
    if (!opened) return;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && panel.current?.offsetParent && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, onClose]);
  if (!checking) return null;
  const { result, error } = checking;
  const running = checking.status === 'running';
  const broken = result?.rules.filter((r) => !r.passed).length ?? 0;
  return (
    <div className="absolute inset-0 z-20 bg-background/80 p-3">
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-labelledby="instructions-check-title"
        className="flex h-full w-full flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border p-4">
          <div className="min-w-0 flex-1">
            <h2 id="instructions-check-title" className="flex items-center gap-2 text-base font-semibold">
              {running ? <Loader2 className="size-4 animate-spin text-primary" aria-hidden /> : <ListChecks className="size-4 text-primary" aria-hidden />}
              {running ? 'Checking Instructions…' : 'Instructions check'}
            </h2>
            {running ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{checking.by} is reading the Content against each rule. This takes a few seconds.</p>
            ) : error ? (
              <p className="mt-0.5 flex items-start gap-1.5 text-xs font-medium text-destructive">
                <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                {error}
              </p>
            ) : result?.passed ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CircleCheck className="size-3.5 shrink-0" aria-hidden />
                Follows every rule.
              </p>
            ) : (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                Breaks {broken} of {result?.rules.length} rules.
              </p>
            )}
          </div>
          <button type="button" aria-label="Close" title="Close" onClick={onClose} className="-m-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
          {/* ThinScroll's box is absolute inside it: it needs a set height (h-28; the list: flex-1). */}
          <section className="shrink-0">
            <h3 className="mb-2 text-sm font-semibold">Content</h3>
            <ThinScroll className="h-28 rounded-lg border border-border bg-background/40">
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{checking.text}</p>
            </ThinScroll>
          </section>
          <section className="flex min-h-0 flex-1 flex-col">
            <h3 className="mb-2 flex items-baseline justify-between gap-2 text-sm font-semibold">
              Rules
              {result && (
                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                  {result.rules.length - broken} of {result.rules.length} followed
                </span>
              )}
            </h3>
            {result ? (
              <ThinScroll className="flex-1 rounded-lg border border-border bg-background/40">
                {result.summary && <p className="mb-3 text-xs text-muted-foreground">{result.summary}</p>}
                <ul className="flex flex-col gap-2">
                  {result.rules.map((rule, index) => (
                    <li
                      key={index}
                      className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2', rule.passed ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-destructive/30 bg-destructive/5')}
                    >
                      {rule.passed ? (
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Followed" />
                      ) : (
                        <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Broken" />
                      )}
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{rule.rule}</span>
                        {rule.note && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{rule.note}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </ThinScroll>
            ) : running ? (
              // Placeholders for the rules while the AI reads.
              <ul className="flex flex-col gap-2" aria-label={`Waiting for ${checking.by}`}>
                {[0, 1, 2].map((row) => (
                  <li key={row} className="flex animate-pulse items-start gap-2.5 rounded-lg border border-border px-3 py-2.5">
                    <span className="mt-0.5 size-4 shrink-0 rounded-full bg-muted" />
                    <span className="flex-1">
                      <span className="block h-3 rounded bg-muted" style={{ width: `${[55, 70, 45][row]}%` }} />
                      <span className="mt-2 block h-2.5 rounded bg-muted/70" style={{ width: `${[80, 60, 72][row]}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No verdicts.</p>
            )}
          </section>
        </div>
        <footer className="flex justify-end gap-2 border-t border-border p-3">
          <button type="button" onClick={onAgain} disabled={running} className={cn(secondaryButton, 'disabled:cursor-not-allowed disabled:opacity-60')}>
            <RotateCw className="size-3.5" aria-hidden />
            Check again
          </button>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {running ? 'Stop' : 'Close'}
          </button>
        </footer>
      </section>
    </div>
  );
}
