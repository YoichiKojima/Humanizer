import { useEffect, useRef, useState } from 'react';
import { CircleCheck, ClipboardPaste, FileUp, Trash2 } from 'lucide-react';
import type { ApiState } from '../desktop';
import { cn, primaryButton, secondaryButton } from './utils';

// Settings → Humanize API: import the API JSON (a file, read again on every run; or pasted), then
// pick which of its humanizers the Humanize button uses.

const EXAMPLE = `{
  "maxAttempts": 10,
  "original_text_detectors": ["…"],
  "humanizers": [
    { "name": "…", "url": "https://…", "headers": { "Authorization": "Bearer …" },
      "body": { "text": "{{text}}" }, "result": "result[*].text" }
  ],
  "detectors": [
    { "name": "…", "url": "https://…", "body": { "text": "{{text}}" },
      "score": "score", "scoreIs": "ai", "pass": { "below": 3 } }
  ]
}`;

const selectClass =
  'h-8 w-full min-w-0 cursor-pointer rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-60';

export function HumanizeApiSetting() {
  const [state, setState] = useState<ApiState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.desktop.apiState().then(setState);
  }, []);

  async function importJson(text: string, sourcePath?: string) {
    setError(null);
    try {
      setState(await window.desktop.apiImport(text, sourcePath));
      setPasting(false);
      setPasted('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!state) return <p className="text-xs text-muted-foreground">Loading…</p>;
  const imported = !!state.source;
  const ready = !state.error && !!state.humanizer && state.humanizers.includes(state.humanizer);

  return (
    <div className="flex flex-col gap-3">
      {imported && (
        <div className="flex flex-col gap-2.5">
          <p className="text-xs break-all text-muted-foreground">
            {state.source === 'pasted' ? 'Pasted JSON' : <span className="font-mono">{state.source}</span>}
          </p>
          {state.humanizers.length > 0 && (
            <Field label="Humanizer">
              <select className={selectClass} value={state.humanizer ?? ''} onChange={(event) => void window.desktop.apiSelect(event.target.value).then(setState)}>
                {!state.humanizer && <option value="">Choose a humanizer…</option>}
                {state.humanizers.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {state.switches.length > 0 && (
            <Field label="AI detectors">
              <ul className="divide-y divide-border rounded-lg border border-border">
                {state.switches.map((detector) => (
                  <li key={detector.name} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className={cn('text-sm', !detector.on && 'text-muted-foreground line-through')}>{detector.name}</span>
                    <Switch label={detector.name} on={detector.on} onChange={(on) => void window.desktop.apiSetDetector(detector.name, on).then(setState)} />
                  </li>
                ))}
              </ul>
            </Field>
          )}
          {state.error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">{state.error}</p>}
          {ready && (
            <p className="flex items-start gap-1.5 text-xs font-medium text-primary">
              <CircleCheck className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                Ready: {state.humanizer}, checked by {state.detectors.length ? state.detectors.join(', ') : 'no detectors'}, up to {state.maxAttempts} tries.
              </span>
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => fileInput.current?.click()} className={imported ? secondaryButton : primaryButton}>
          <FileUp className="size-3.5" aria-hidden />
          {imported ? 'Import again' : 'Import API JSON'}
        </button>
        <button type="button" aria-pressed={pasting} onClick={() => setPasting((on) => !on)} className={cn(secondaryButton, pasting && 'bg-muted')}>
          <ClipboardPaste className="size-3.5" aria-hidden />
          Paste JSON
        </button>
        {imported && (
          <button type="button" onClick={() => void window.desktop.apiRemove().then(setState)} className={cn(secondaryButton, 'ml-auto text-destructive')}>
            <Trash2 className="size-3.5" aria-hidden />
            Remove
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void file.text().then((text) => importJson(text, window.desktop.pathForFile(file)));
          }}
        />
      </div>

      {pasting && (
        <div className="flex flex-col gap-2">
          <textarea
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
            placeholder={EXAMPLE}
            spellCheck={false}
            rows={12}
            className="resize-y rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs outline-none placeholder:text-muted-foreground/60 focus:border-primary"
          />
          <div className="flex justify-end">
            <button type="button" disabled={!pasted.trim()} onClick={() => void importJson(pasted)} className={cn(primaryButton, 'disabled:opacity-50')}>
              Import
            </button>
          </div>
        </div>
      )}

      {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition focus-visible:outline-2 focus-visible:outline-ring',
        on ? 'bg-primary' : 'bg-muted-foreground/30',
      )}
    >
      <span className={cn('block size-4 rounded-full bg-background shadow transition-transform', on ? 'translate-x-[1.125rem]' : 'translate-x-0.5')} />
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
