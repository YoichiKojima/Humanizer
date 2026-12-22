import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Flame, Monitor, Moon, Sun } from 'lucide-react';

// Light, dark, ember, or System (follows the OS). Saved in localStorage ('hz-theme');
// index.html applies it before React starts, so there's no flash.

export type ThemeId = 'system' | 'light' | 'dark' | 'ember';

export const THEMES = [
  { id: 'system', label: 'System', hint: 'Follows your computer', icon: Monitor },
  { id: 'light', label: 'Light', hint: 'Bright and clean', icon: Sun },
  { id: 'dark', label: 'Dark', hint: 'Easy on the eyes', icon: Moon },
  { id: 'ember', label: 'Ember', hint: 'Warm and dim', icon: Flame },
] as const satisfies readonly { id: ThemeId; label: string; hint: string; icon: unknown }[];

/** Page, card and accent colors for each theme's preview card. */
export const SWATCHES: Record<Exclude<ThemeId, 'system'>, [string, string, string]> = {
  light: ['#f6f7f9', '#ffffff', '#1f8a93'],
  dark: ['#0b1b26', '#13283a', '#46e9ce'],
  ember: ['#1c1410', '#2a1f19', '#f29a4a'],
};

const KEY = 'hz-theme';
const CHANGE = 'hz-theme-change';

function readTheme(): ThemeId {
  const saved = localStorage.getItem(KEY);
  return THEMES.some((item) => item.id === saved) ? (saved as ThemeId) : 'system';
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener('storage', onChange);
  };
}

const dark = () => matchMedia('(prefers-color-scheme: dark)');

function applyTheme(theme: ThemeId) {
  const shown = theme === 'system' ? (dark().matches ? 'dark' : 'light') : theme;
  if (shown === 'light') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', shown);
  // The window's own background matches, so it doesn't flash while repainting.
  const color = toHex(getComputedStyle(document.body).backgroundColor);
  if (color) window.desktop.setBackground(color);
}

// Theme colors are oklch(); Electron wants hex, so a canvas resolves them.
function toHex(cssColor: string): string | null {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = cssColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** The chosen theme, shared by the toolbar's picker and Settings. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, readTheme);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    const query = dark();
    const onChange = () => readTheme() === 'system' && applyTheme('system');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  const setTheme = (next: ThemeId) => {
    localStorage.setItem(KEY, next);
    window.dispatchEvent(new Event(CHANGE));
  };
  return { theme, setTheme };
}

/** Closes a popup on a click outside `ref` or on Escape. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);
  return ref;
}

/** The toolbar's theme button and its menu. */
export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const current = THEMES.find((item) => item.id === theme) ?? THEMES[0];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Theme: ${current.label}`}
        title={`Theme: ${current.label}`}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center rounded-full border border-primary/40 bg-card/60 p-1 text-foreground"
      >
        <span className="inline-flex size-7 items-center justify-center rounded-full bg-gradient-primary text-primary-foreground">
          <current.icon className="size-3.5" aria-hidden />
        </span>
      </button>
      {open && (
        <ul role="listbox" aria-label="Theme" className="absolute top-full right-0 z-50 mt-2 min-w-36 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-glow">
          {THEMES.map((item) => {
            const active = item.id === theme;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setTheme(item.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${active ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  <item.icon className="size-4" aria-hidden />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
