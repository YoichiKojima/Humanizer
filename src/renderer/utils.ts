import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Joins class names; with Tailwind conflicts, the last one wins. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const primaryButton =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary/80';
export const secondaryButton =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-input bg-background px-2.5 text-sm font-medium text-foreground transition hover:bg-muted';
export const dialogClass =
  'm-auto w-[calc(100%-2rem)] max-w-sm rounded-xl bg-popover p-0 text-popover-foreground shadow-xl ring-1 ring-foreground/10 backdrop:bg-black/50';
