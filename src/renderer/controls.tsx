import { cn } from './utils';

/**
 * The opacity range input: a thin track filled in the primary color up to the value, a small round
 * thumb. Calls onChange with dragging=true while held, then once more with false when let go (the
 * 0% prompt waits for that).
 */
export function OpacityRange({ percent, onChange, className }: { percent: number; onChange: (percent: number, dragging: boolean) => void; className?: string }) {
  const settle = (event: { currentTarget: HTMLInputElement }) => onChange(Number(event.currentTarget.value), false);
  return (
    <input
      type="range"
      min={0}
      max={100}
      step={1}
      value={percent}
      onChange={(event) => onChange(Number(event.target.value), true)}
      onPointerUp={settle}
      onPointerCancel={settle}
      onKeyUp={settle}
      aria-label="Window opacity"
      style={{ background: `linear-gradient(to right, var(--primary) ${percent}%, var(--border) ${percent}%)` }}
      className={cn(
        'h-1 w-20 cursor-pointer appearance-none rounded-full outline-none',
        '[&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary',
        '[&::-webkit-slider-thumb]:shadow [&::-webkit-slider-thumb]:ring-2 [&::-webkit-slider-thumb]:ring-background [&::-webkit-slider-thumb]:transition-transform',
        'hover:[&::-webkit-slider-thumb]:scale-125 focus-visible:[&::-webkit-slider-thumb]:scale-125',
        className,
      )}
    />
  );
}

// The ghost icon, on the same 24 grid as lucide's: a round head, arms out and a scalloped hem.
const GHOST_BODY =
  'M12 2c3.5 0 6 3 7 6 3 1 4 3.73 4 6l-2.775.793a1 1 0 0 0-.725.961v1.496A1.75 1.75 0 0 1 17.75 19h-.596a2 2 0 0 0-1.668.896C14.558 21.3 13.396 22 12 22c-1.396 0-2.558-.701-3.486-2.104A2 2 0 0 0 6.846 19H6.25a1.75 1.75 0 0 1-1.75-1.75v-1.496a1 1 0 0 0-.725-.961L1 14c0-2.266 1-5 4-6 1-3 3.5-6 7-6z';
const GHOST_FACE =
  'M12 12c-.828 0-1.5 1.12-1.5 2.5S11.172 17 12 17s1.5-1.12 1.5-2.5S12.828 12 12 12zM9.5 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z';

/** Off: the body's outline with its face solid. On (`filled`): solid, the face cut out. */
export function GhostIcon({ filled, className }: { filled: boolean; className?: string }) {
  if (filled) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className={className} aria-hidden>
        <path d={`${GHOST_BODY}${GHOST_FACE}`} fill="currentColor" fillRule="evenodd" clipRule="evenodd" />
      </svg>
    );
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className={className} aria-hidden>
      <path d={GHOST_BODY} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" />
      <path d={GHOST_FACE} fill="currentColor" />
    </svg>
  );
}
