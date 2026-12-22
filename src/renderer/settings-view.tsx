import { useEffect, useState, type ReactNode } from 'react';

/** A Settings section that can be opened to (scrolled to and highlighted). */
export type SettingsTarget = 'api' | 'ai';
import { ArrowLeft, Pin } from 'lucide-react';
import type { HotkeyInfo, TrayMode } from '../desktop';
import { AiSetting, ModelSelect, useAiProvider } from './ai-setting';
import { CodexLimits } from './codex-setting';
import { GhostIcon, OpacityRange } from './controls';
import { HISTORY_MAX_LIMIT, useHistorySettings } from './history';
import { HumanizeApiSetting } from './humanize-api';
import { SWATCHES, THEMES, useTheme, type ThemeId } from './theme';
import { cn } from './utils';
import { useGhost, useOpacity, usePinned } from './window-look';

/** Every section's card: highlighted when Settings was opened to it. */
const card = (highlight?: boolean) =>
  cn('scroll-mt-4 rounded-xl bg-card p-4 text-card-foreground ring-1 transition-shadow duration-500', highlight ? 'ring-2 ring-primary' : 'ring-foreground/10');

/** aside: a column at the right, beside the title, description and content; under them in a narrow window. */
function Section({ id, highlight, title, description, aside, children }: { id?: string; highlight?: boolean; title: string; description?: string; aside?: ReactNode; children: ReactNode }) {
  if (aside) {
    return (
      <section id={id} className={cn('@container', card(highlight))}>
        <div className="flex flex-col gap-3 @sm:flex-row @sm:items-stretch @sm:gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
            <div className="mt-3">{children}</div>
          </div>
          {/* empty:hidden: no rule when the aside shows nothing (Codex signed out). */}
          <div className="flex shrink-0 items-center border-t border-border pt-3 empty:hidden @sm:border-t-0 @sm:border-l @sm:pt-0 @sm:pl-4">{aside}</div>
        </div>
      </section>
    );
  }
  return (
    <section id={id} className={card(highlight)}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Toggle({ label, hint, icon, checked, disabled, onChange }: { label: string; hint: string; icon?: ReactNode; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 py-2', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <span className="flex items-start gap-2.5">
        {icon && <span className={cn('mt-0.5 shrink-0', checked ? 'text-primary' : 'text-muted-foreground')}>{icon}</span>}
        <span>
          <span className="block text-sm font-medium">{label}</span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
      </span>
      <input type="checkbox" className="hz-check mt-0.5" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function ThemePreview({ theme }: { theme: Exclude<ThemeId, 'system'> }) {
  const [page, card, accent] = SWATCHES[theme];
  return (
    <div className="flex h-full w-full flex-col gap-1.5 p-2.5" style={{ background: page }}>
      <div className="h-1.5 w-1/2 rounded-full" style={{ background: accent }} />
      <div className="flex flex-1 flex-col justify-end gap-1 rounded-md p-1.5" style={{ background: card }}>
        <div className="h-1 w-3/4 rounded-full opacity-40" style={{ background: accent }} />
        <div className="h-1 w-1/2 rounded-full opacity-40" style={{ background: accent }} />
      </div>
    </div>
  );
}

/** The themes as cards: a preview over the name and hint (System: light and dark side by side). */
function ThemeCards() {
  const { theme, setTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-3">
      {THEMES.map((item) => {
        const active = item.id === theme;
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(item.id)}
            className={cn('flex flex-col overflow-hidden rounded-xl border text-left transition', active ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-primary/50')}
          >
            <div className="aspect-[4/3] w-full border-b border-border">
              {item.id === 'system' ? (
                <div className="grid h-full grid-cols-2">
                  <ThemePreview theme="light" />
                  <ThemePreview theme="dark" />
                </div>
              ) : (
                <ThemePreview theme={item.id} />
              )}
            </div>
            <div className="flex items-start gap-2 p-3">
              <item.icon className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{item.label}</p>
                <p className="text-xs text-muted-foreground">{item.hint}</p>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** Settings → Window: the same pin, ghost and opacity as the title bar and toolbar, kept in step with them. */
function WindowSettings() {
  const [pinned, setPinned] = usePinned();
  const [ghost, setGhost] = useGhost();
  const [percent, setOpacity] = useOpacity();
  return (
    <div className="divide-y divide-border">
      <Toggle
        label="Keep on top"
        hint="Stay above other windows. Also the pin in the title bar."
        icon={<Pin className="size-4 rotate-45" fill={pinned ? 'currentColor' : 'none'} aria-hidden />}
        checked={pinned}
        onChange={setPinned}
      />
      {window.desktop.ghostSupported && (
        <Toggle
          label="Ghost mode"
          hint="Hidden from screen sharing, recording and screenshots, while it still shows here."
          icon={<GhostIcon filled={ghost} className="size-4" />}
          checked={ghost}
          onChange={setGhost}
        />
      )}
      {window.desktop.opacitySupported && (
        <div className="py-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Opacity</span>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">{percent}%</span>
          </div>
          <span className="block text-xs text-muted-foreground">How see-through the window is. At 0%, a prompt offers to bring it back.</span>
          <OpacityRange percent={percent} onChange={setOpacity} className="mt-3 block w-full" />
        </div>
      )}
    </div>
  );
}

const TRAY_MODES: { id: TrayMode; label: string; hint: string }[] = [
  { id: 'always', label: 'Always', hint: 'The icon stays in the tray; click it to show or hide Humanizer.' },
  { id: 'minimized', label: 'When minimized', hint: 'The icon shows in the tray while Humanizer is minimized; click it to bring it back.' },
  { id: 'never', label: 'Never', hint: 'No tray icon: use the shortcut, or open Humanizer again, to bring it back.' },
];

/** Asks (app.tsx) before the tray icon is turned off. */
export const CONFIRM_NEVER_TRAY = 'hz-confirm-never-tray';
/** Sent once that prompt has turned the icon off. */
export const TRAY_MODE_CHANGED = 'hz-tray-mode-changed';

function TraySetting() {
  const [mode, setMode] = useState<TrayMode>('always');
  useEffect(() => {
    const read = () => void window.desktop.trayMode().then(setMode);
    read();
    window.addEventListener(TRAY_MODE_CHANGED, read);
    window.addEventListener('focus', read);
    return () => {
      window.removeEventListener(TRAY_MODE_CHANGED, read);
      window.removeEventListener('focus', read);
    };
  }, []);
  function choose(next: TrayMode) {
    if (next === 'never') {
      if (mode !== 'never') window.dispatchEvent(new Event(CONFIRM_NEVER_TRAY));
      return;
    }
    void window.desktop.trayMode(next).then(setMode);
  }
  return (
    <div role="radiogroup" aria-label="Tray icon" className="flex flex-col gap-2">
      {TRAY_MODES.map((item) => {
        const active = item.id === mode;
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => choose(item.id)}
            className={cn('flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition', active ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-primary/50')}
          >
            <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border', active ? 'border-primary' : 'border-muted-foreground/50')} aria-hidden>
              {active && <span className="size-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium">{item.label}</span>
              <span className="block text-xs text-muted-foreground">{item.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function StartupSetting() {
  const [open, setOpen] = useState<boolean | null>(false);
  useEffect(() => {
    void window.desktop.openAtLogin().then(setOpen);
  }, []);
  return (
    <Toggle
      label="Open at startup"
      hint={open === null ? 'Only in the installed app.' : 'Open Humanizer automatically when you sign in to this computer.'}
      checked={open === true}
      disabled={open === null}
      onChange={(value) => void window.desktop.openAtLogin(value).then(setOpen)}
    />
  );
}

/** Settings → Keyboard shortcuts: each one's keys, and whether it works (another app may hold it). */
function HotkeyList() {
  const [hotkeys, setHotkeys] = useState<HotkeyInfo[]>([]);
  useEffect(() => {
    void window.desktop.hotkeys().then(setHotkeys);
  }, []);
  return (
    <ul className="divide-y divide-border">
      {hotkeys.map((hotkey) => (
        <li key={hotkey.keys} className="flex items-center justify-between gap-4 py-2">
          <span className={cn('text-sm', !hotkey.available && 'text-muted-foreground')}>
            {hotkey.label}
            {!hotkey.available && <span className="block text-xs">In use by another app</span>}
          </span>
          <kbd className={cn('shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground', !hotkey.available && 'line-through opacity-60')}>
            {hotkey.keys}
          </kbd>
        </li>
      ))}
    </ul>
  );
}

/** Save history on or off, and how many runs to keep (the oldest go first). */
function HistorySetting() {
  const [settings, setSettings] = useHistorySettings();
  const [count, setCount] = useState(String(settings.max));
  useEffect(() => setCount(String(settings.max)), [settings.max]);
  const commit = () => {
    const max = Math.min(HISTORY_MAX_LIMIT, Math.max(1, Math.round(Number(count)) || settings.max));
    setCount(String(max));
    if (max !== settings.max) setSettings({ ...settings, max });
  };
  return (
    <div className="flex flex-col divide-y divide-border">
      <Toggle label="Save history" hint="Keep each Humanize run when it ends. Turning this off keeps what's already saved." checked={settings.enabled} onChange={(enabled) => setSettings({ ...settings, enabled })} />
      <label className={cn('flex items-center justify-between gap-4 py-2', !settings.enabled && 'opacity-60')}>
        <span>
          <span className="block text-sm font-medium">Max history count</span>
          <span className="block text-xs text-muted-foreground">Runs to keep, 1 to {HISTORY_MAX_LIMIT}. Older ones are deleted.</span>
        </span>
        <input
          type="number"
          min={1}
          max={HISTORY_MAX_LIMIT}
          value={count}
          disabled={!settings.enabled}
          onChange={(event) => setCount(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === 'Enter' && commit()}
          className="h-8 w-20 shrink-0 rounded-md border border-input bg-background px-2 text-right text-sm tabular-nums outline-none focus:border-primary disabled:cursor-not-allowed"
        />
      </label>
    </div>
  );
}

/** Settings → AI: Codex or Claude, and its sign-in; its plan's usage limits and its model at the right. */
function AiSection({ highlight }: { highlight: boolean }) {
  const [provider, setProvider] = useAiProvider();
  return (
    <Section
      id="settings-ai"
      highlight={highlight}
      title="AI"
      description="Checks Instructions, and whether each result keeps the original's meaning."
      aside={
        provider && provider !== 'none' ? (
          <div className="flex w-full flex-col gap-4 @sm:w-44">
            <CodexLimits key={provider} provider={provider} />
            <ModelSelect key={`model-${provider}`} provider={provider} />
          </div>
        ) : undefined
      }
    >
      {provider ? (
        <AiSetting provider={provider} onChange={setProvider} />
      ) : (
        <p className="text-xs text-muted-foreground">Loading…</p>
      )}
    </Section>
  );
}

/** target: the section to scroll to and highlight for a moment (from "Open Settings" elsewhere). */
export function SettingsView({ onBack, target }: { onBack: () => void; target?: SettingsTarget | null }) {
  const [highlight, setHighlight] = useState<SettingsTarget | null>(null);
  useEffect(() => {
    if (!target) return;
    // After this render, so the section is there to scroll to.
    const frame = requestAnimationFrame(() => document.getElementById(`settings-${target}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    setHighlight(target);
    const timer = setTimeout(() => setHighlight(null), 1800);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [target]);
  return (
    <main className="flex w-full flex-col gap-4 p-4">
      <header>
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back
        </button>
        <h1 className="mt-3 text-xl font-extrabold tracking-tight">Settings</h1>
        <p className="text-xs text-muted-foreground">For this app on this computer.</p>
      </header>

      <Section
        id="settings-api"
        highlight={highlight === 'api'}
        title="Humanize API"
        description="Import the API JSON: its humanizers, the AI detectors that check each result, and how many tries. The Humanize button uses the humanizer you pick here."
      >
        <HumanizeApiSetting />
      </Section>

      <AiSection highlight={highlight === 'ai'} />

      <Section title="History" description="Humanize runs, with all their results, kept on this computer. Open them from the history button in the toolbar.">
        <HistorySetting />
      </Section>

      <Section title="Appearance" description="Also available from the theme button in the toolbar.">
        <ThemeCards />
      </Section>

      <Section title="Window" description="Remembered for next time.">
        <WindowSettings />
      </Section>

      {window.desktop.startupSupported && (
        <Section title="Startup">
          <StartupSetting />
        </Section>
      )}

      {window.desktop.trayPlatform && (
        <Section title="Tray icon" description="Humanizer isn't on the taskbar. Choose when its icon shows in the tray (the ^ by the clock).">
          <TraySetting />
        </Section>
      )}

      <Section title="Keyboard shortcuts" description="These work from anywhere, even while Humanizer isn't the window in front.">
        <HotkeyList />
      </Section>
    </main>
  );
}
