import { useEffect, useRef } from 'react';
import { CircleAlert, CircleCheck, Loader2, RotateCw, ScanSearch, X } from 'lucide-react';
import type { DetectResult } from '../desktop';
import { CheckList, ThinScroll } from './result-modal';
import { cn, secondaryButton } from './utils';

// The window of the Content panel's Detect: the Content text as it is, checked by every detector in
// the API JSON (no humanizing). It covers the page under the toolbar, as the result window does.

export type Detection = { text: string; status: 'running' | 'done'; result?: DetectResult; error?: string };

export function DetectPanel({ detection, onAgain, onClose }: { detection: Detection | null; onAgain: () => void; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  const opened = !!detection;
  useEffect(() => {
    if (!opened) return;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && panel.current?.offsetParent && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, onClose]);
  if (!detection) return null;
  const { result, error } = detection;
  const running = detection.status === 'running';
  const flagged = result?.checks.filter((c) => c.passed === false).length ?? 0;
  return (
    <div className="absolute inset-0 z-20 bg-background/80 p-3">
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-labelledby="detect-title"
        className="mx-auto flex h-full max-w-xl flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none"
      >
        <header className="flex items-start gap-3 border-b border-border p-4">
          <div className="min-w-0 flex-1">
            <h2 id="detect-title" className="flex items-center gap-2 text-base font-semibold">
              {running ? <Loader2 className="size-4 animate-spin text-primary" aria-hidden /> : <ScanSearch className="size-4 text-primary" aria-hidden />}
              {running ? 'Detecting…' : 'AI detection'}
            </h2>
            {running ? (
              <p className="mt-0.5 text-xs text-muted-foreground">Asking every detector about the Content text…</p>
            ) : error ? (
              <p className="mt-0.5 flex items-start gap-1.5 text-xs font-medium text-destructive">
                <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                {error}
              </p>
            ) : result?.passed ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CircleCheck className="size-3.5 shrink-0" aria-hidden />
                Passed every detector.
              </p>
            ) : (
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                {flagged ? `${flagged} of ${result?.checks.length} detectors flagged it as AI.` : 'No detector could answer.'}
              </p>
            )}
          </div>
          <button type="button" aria-label="Close" title="Close" onClick={onClose} className="-m-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" aria-hidden />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 p-4">
          <ThinScroll className="flex-1 rounded-lg border border-border bg-background/40">
            <p className="p-3 text-sm leading-relaxed whitespace-pre-wrap">{detection.text}</p>
          </ThinScroll>
          <section className="shrink-0">
            <h3 className="mb-2 text-sm font-semibold">AI detection</h3>
            {result ? (
              <CheckList checks={result.checks} />
            ) : running ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
                Waiting for the detectors…
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">No verdicts.</p>
            )}
          </section>
        </div>
        <footer className="flex justify-end gap-2 border-t border-border p-3">
          <button type="button" onClick={onAgain} disabled={running} className={cn(secondaryButton, 'disabled:cursor-not-allowed disabled:opacity-60')}>
            <RotateCw className="size-3.5" aria-hidden />
            Detect again
          </button>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {running ? 'Stop' : 'Close'}
          </button>
        </footer>
      </section>
    </div>
  );
}
