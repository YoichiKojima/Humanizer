import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, Download, History, Trash2 } from 'lucide-react';
import { bestOf, type HumanizeRun } from './result-modal';
import { cn, dialogClass, primaryButton, secondaryButton } from './utils';

// Every Humanize run that got a result, newest first, in localStorage. A run carried on with
// Continue stays one entry. Opening one shows it in the result window again (where Continue works too).

const KEY = 'hz-history';
const SETTINGS_KEY = 'hz-history-settings';
const CHANGED = 'hz-history-changed';

/** Settings → History: whether runs are kept, and how many. */
export type HistorySettings = { enabled: boolean; max: number };
export const HISTORY_MAX_LIMIT = 500;
const DEFAULTS: HistorySettings = { enabled: true, max: 30 };

export function historySettings(): HistorySettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return {
      enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULTS.enabled,
      max: Number.isInteger(saved.max) ? Math.min(HISTORY_MAX_LIMIT, Math.max(1, saved.max)) : DEFAULTS.max,
    };
  } catch {
    return DEFAULTS;
  }
}

export function useHistorySettings(): [HistorySettings, (next: HistorySettings) => void] {
  const [settings, setSettings] = useState(historySettings);
  useEffect(() => {
    const reload = () => setSettings(historySettings());
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  }, []);
  return [
    settings,
    (next) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      // A lower count drops the oldest runs now.
      store(load());
    },
  ];
}

/** A run as kept: ended, with an id and when it started. */
export type SavedRun = HumanizeRun & { id: string; startedAt: number };

function load(): SavedRun[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function store(list: SavedRun[]) {
  // Full storage: drop the oldest runs until it fits.
  for (let keep = list.slice(0, historySettings().max); ; keep = keep.slice(0, -1)) {
    try {
      localStorage.setItem(KEY, JSON.stringify(keep));
      break;
    } catch {
      if (keep.length === 0) break;
    }
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Keep a run that ended (replacing its earlier entry, if Continue carried it on). */
export function saveRun(run: SavedRun) {
  if (!historySettings().enabled || !run.attempts.some((a) => a.text)) return;
  const saved: SavedRun = { ...run, progress: undefined };
  store([saved, ...load().filter((r) => r.id !== run.id)]);
}

/** Export: every saved run, as a JSON file (Electron asks where to save it). */
function exportHistory(list: SavedRun[]) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `humanizer-history-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function useHistory(): SavedRun[] {
  const [list, setList] = useState(load);
  useEffect(() => {
    const reload = () => setList(load());
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  }, []);
  return list;
}

export function HistoryView({ onBack, onOpen }: { onBack: () => void; onOpen: (run: SavedRun) => void }) {
  const list = useHistory();
  const [confirming, setConfirming] = useState(false);
  // Escape cancels the confirmation, while it's on screen.
  useEffect(() => {
    if (!confirming) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setConfirming(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming]);
  const [settings] = useHistorySettings();
  return (
    <main className="flex w-full flex-col gap-4 p-4">
      <header>
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back
        </button>
        <div className="mt-3 flex items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">History</h1>
            <p className="text-xs text-muted-foreground">{settings.enabled ? `Your last ${settings.max} Humanize runs, on this computer.` : 'Saving new runs is off (Settings → History).'}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={list.length === 0}
              onClick={() => exportHistory(list)}
              title="Save all runs to a JSON file"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
            >
              <Download className="size-3.5" aria-hidden />
              Export
            </button>
            {list.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden />
                Clear all
              </button>
            )}
          </div>
        </div>
      </header>
      {confirming && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-background/70 p-4" onMouseDown={() => setConfirming(false)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="clear-history-title" className={cn(dialogClass, 'w-full max-w-sm p-4')} onMouseDown={(event) => event.stopPropagation()}>
            <h2 id="clear-history-title" className="text-sm font-semibold">
              Clear all history?
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">Every saved run is removed from this computer. This can't be undone.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" autoFocus onClick={() => setConfirming(false)} className={secondaryButton}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirming(false);
                  store([]);
                }}
                className={cn(primaryButton, 'bg-destructive text-white hover:bg-destructive/80')}
              >
                Clear all
              </button>
            </div>
          </div>
        </div>
      )}
      {list.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-card px-4 py-10 text-center ring-1 ring-foreground/10">
          <History className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">No history yet</p>
          <p className="text-xs text-muted-foreground">{settings.enabled ? 'Each Humanize run is kept here, with all its results.' : 'Turn on Save history in Settings to keep your runs here.'}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((run) => (
            <Entry key={run.id} run={run} onOpen={() => onOpen(run)} onDelete={() => store(load().filter((r) => r.id !== run.id))} />
          ))}
        </ul>
      )}
    </main>
  );
}

function Entry({ run, onOpen, onDelete }: { run: SavedRun; onOpen: () => void; onDelete: () => void }) {
  const best = bestOf(run.attempts);
  const count = run.attempts.filter((a) => !a.original).length;
  return (
    <li className="group relative">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-xl bg-card p-3 text-left ring-1 ring-foreground/10 transition hover:ring-primary/50">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 pr-7 text-[11px] text-muted-foreground">
            <span>
              {new Date(run.startedAt).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </span>
            <span>·</span>
            <span>
              {count} result{count === 1 ? '' : 's'}
            </span>
            {best && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-semibold ring-1',
                  best.passed ? 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300',
                )}
              >
                {best.passed ? 'Passed' : `Best ${Math.round(best.worst * 100) / 100}% AI`}
              </span>
            )}
          </div>
          <p className="mt-1.5 line-clamp-2 text-sm">{best?.text || run.original}</p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Delete from history"
        title="Delete from history"
        onClick={onDelete}
        className="absolute top-2 right-8 rounded-md p-1 text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100"
      >
        <Trash2 className="size-3.5" aria-hidden />
      </button>
    </li>
  );
}
