import { app, net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { commonText } from '../src/common-text';
import { aiFix, aiMeaning, aiName, aiReady, aiRewrite } from './ai';
import type { ApiState, DetectorCheck, DetectResult, HumanizeAttempt, HumanizeReport, HumanizeResult } from '../src/desktop';

// The Humanize API: every API is described in one JSON (humanizer.api.json; see
// humanizer.api.example.json), imported in Settings:
//   { maxAttempts, original_text_detectors?, humanizers: [{ name, url, headers?, body, result, timeoutSeconds?, detectors? }], detectors: [...] }
// A humanizer's "detectors" lists the detectors (by name) that check its results; without it, all do.
// "original_text_detectors" lists those that check the original text (at the start of a run, and
// Detect AI); without it, the humanizer's detectors check it on a run, and every detector on Detect AI.
// Settings picks one of the humanizers by name. The Humanize button sends the Content text to it,
// checks the result with every detector, and tries again (on the original text) until all pass,
// up to maxAttempts times. An imported file is read again on every run, so edits to it apply at once.
//
// Requests go through Chromium's network stack (net.fetch): GPTinf sits behind Cloudflare, which
// turns Node's fetch away (403 "Just a moment...") but lets Chromium through.

type Api = { url: string; method?: string; headers?: Record<string, string>; body?: unknown; timeoutSeconds?: number };
/** result: a path into the JSON answer ("result[*].text"). */
/** detectors: the names of the detectors that check its results (none given: every detector). */
type Humanizer = Api & { name: string; result?: string; detectors?: string[] };
/** score: a path into the answer; scoreIs: "ai" (% AI, lower is better) or "human"; pass: { below } or { above }. */
/** scale: what the score is multiplied by first (100 for a 0–1 score), so it reads as a percent; pass is in those units. */
type Detector = Api & { name: string; score: string; scoreIs?: 'ai' | 'human'; scale?: number; pass: { below?: number; above?: number }; enabled?: boolean };
/** originalDetectors: original_text_detectors, enabled ones only (not given: undefined). */
type Config = { maxAttempts: number; humanizers: Humanizer[]; detectors: Detector[]; originalDetectors?: Detector[]; /** Every detector in the file, on or off. */ all: Detector[] };

/** What's saved (userData/api.json): the imported file's path, or the pasted JSON; and the humanizer picked. */
type Saved = { path?: string; json?: string; humanizer?: string; /** Settings → Humanize API: each detector's on (true) or off (false), over the file's own "enabled". */ detectorOn?: Record<string, boolean> };

const file = () => path.join(app.getPath('userData'), 'api.json');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readSaved(): Saved {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (isRecord(saved)) return saved as Saved;
  } catch {
    // Nothing imported yet.
  }
  return {};
}

function writeSaved(saved: Saved): void {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(saved, null, 2));
}

function parseConfig(text: string, detectorOn: Record<string, boolean> = {}): Config {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`Not valid JSON: ${(error as Error).message}`);
  }
  if (!isRecord(json)) throw new Error('Expected a JSON object.');
  const humanizers = Array.isArray(json.humanizers) ? json.humanizers : [];
  if (humanizers.length === 0) throw new Error('It needs "humanizers": a list of { "name", "url", "body", "result" }.');
  const names = new Set<string>();
  for (const h of humanizers) {
    if (!isRecord(h) || typeof h.name !== 'string' || !h.name.trim() || typeof h.url !== 'string') throw new Error(`Each humanizer needs a "name" and a "url" (${JSON.stringify(h).slice(0, 80)}).`);
    if (names.has(h.name)) throw new Error(`Two humanizers are named "${h.name}".`);
    names.add(h.name);
  }
  const all = (Array.isArray(json.detectors) ? json.detectors : []).filter(isRecord) as Detector[];
  for (const h of humanizers as Humanizer[]) {
    if (h.detectors === undefined) continue;
    if (!Array.isArray(h.detectors) || !h.detectors.every((name) => typeof name === 'string')) throw new Error(`Humanizer "${h.name}": "detectors" must be a list of detector names.`);
    const unknown = h.detectors.find((name) => !all.some((d) => d.name === name));
    if (unknown) throw new Error(`Humanizer "${h.name}" lists a detector "${unknown}", but no detector has that name.`);
  }
  const original = json.original_text_detectors;
  if (original !== undefined) {
    if (!Array.isArray(original) || !original.every((name) => typeof name === 'string')) throw new Error('"original_text_detectors" must be a list of detector names.');
    const unknown = original.find((name) => !all.some((d) => d.name === name));
    if (unknown) throw new Error(`"original_text_detectors" lists a detector "${unknown}", but no detector has that name.`);
  }
  const detectors = all.filter((d) => detectorOn[d.name] ?? d.enabled !== false);
  for (const d of detectors) {
    if (d.scale !== undefined && (typeof d.scale !== 'number' || !Number.isFinite(d.scale) || d.scale <= 0)) throw new Error(`Detector "${d.name}": "scale" must be a positive number.`);
    if (!d.name || !d.url || !d.score) throw new Error(`Each detector needs "name", "url" and "score" (${JSON.stringify(d).slice(0, 80)}).`);
    if (typeof d.pass?.below !== 'number' && typeof d.pass?.above !== 'number') throw new Error(`Detector "${d.name}" needs "pass": { "below": n } or { "above": n }.`);
  }
  const max = Number(json.maxAttempts);
  return {
    maxAttempts: Number.isFinite(max) ? Math.min(100, Math.max(1, Math.round(max))) : 10,
    humanizers: humanizers as Humanizer[],
    detectors,
    originalDetectors: Array.isArray(original) ? detectors.filter((d) => original.includes(d.name)) : undefined,
    all,
  };
}

/** The detectors that check a humanizer's results: those it lists (if enabled), else all. */
function detectorsFor(config: Config, humanizer?: Humanizer): Detector[] {
  const names = humanizer?.detectors;
  return names ? config.detectors.filter((d) => names.includes(d.name)) : config.detectors;
}

/** The config as it is now: the imported file read again, or the pasted JSON. */
function readConfig(saved: Saved): Config {
  if (saved.path) {
    let text: string;
    try {
      text = fs.readFileSync(saved.path, 'utf8');
    } catch (error) {
      throw new Error(`Couldn't read ${saved.path}: ${(error as Error).message}. Import the API JSON again in Settings.`);
    }
    return parseConfig(text, saved.detectorOn);
  }
  if (saved.json) return parseConfig(saved.json, saved.detectorOn);
  throw new Error('Import the API JSON in Settings first.');
}

function stateOf(saved: Saved): ApiState {
  if (!saved.path && !saved.json) return { humanizers: [], detectors: [], switches: [] };
  try {
    const config = readConfig(saved);
    return {
      source: saved.path ?? 'pasted',
      humanizers: config.humanizers.map((h) => h.name),
      humanizer: saved.humanizer,
      detectors: detectorsFor(config, config.humanizers.find((h) => h.name === saved.humanizer)).map((d) => d.name),
      maxAttempts: config.maxAttempts,
      switches: config.all.map((d) => ({ name: d.name, on: config.detectors.includes(d) })),
    };
  } catch (error) {
    return { source: saved.path ?? 'pasted', humanizers: [], detectors: [], switches: [], humanizer: saved.humanizer, error: (error as Error).message };
  }
}

export const apiState = (): ApiState => stateOf(readSaved());

/** Settings → Import: the JSON's text, and the file it came from (read again on every run). */
export function apiImport(text: unknown, sourcePath?: unknown): ApiState {
  if (typeof text !== 'string') throw new Error('Nothing to import.');
  const config = parseConfig(text);
  const old = readSaved();
  const names = config.humanizers.map((h) => h.name);
  const humanizer = old.humanizer && names.includes(old.humanizer) ? old.humanizer : names[0];
  const detectorOn = old.detectorOn;
  const saved: Saved = typeof sourcePath === 'string' && sourcePath ? { path: sourcePath, humanizer, detectorOn } : { json: text, humanizer, detectorOn };
  writeSaved(saved);
  return stateOf(saved);
}

/** Settings → Humanize API: turns one detector on or off (kept with the saved API, not in the file). */
export function apiSetDetector(name: unknown, on: unknown): ApiState {
  if (typeof name !== 'string') throw new Error('Pick a detector.');
  const saved = readSaved();
  writeSaved({ ...saved, detectorOn: { ...saved.detectorOn, [name]: on === true } });
  return stateOf(readSaved());
}

export function apiRemove(): ApiState {
  writeSaved({});
  return stateOf({});
}

/** Settings → which humanizer, by name. */
export function apiSelect(name: unknown): ApiState {
  const saved = readSaved();
  saved.humanizer = typeof name === 'string' && name ? name : undefined;
  writeSaved(saved);
  return stateOf(saved);
}

// ---- Calling the APIs ----

/** `body` with every "{{text}}" in its strings replaced. */
function fill(body: unknown, text: string): unknown {
  if (typeof body === 'string') return body.replaceAll('{{text}}', text);
  if (Array.isArray(body)) return body.map((item) => fill(item, text));
  if (isRecord(body)) return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, fill(v, text)]));
  return body;
}

/** The values at `path` ("a.b", "list[*].text", "list[0].x"): a list, as [*] can give many. */
function pick(json: unknown, at: string): unknown[] {
  let values: unknown[] = [json];
  for (const part of at.split('.')) {
    const match = /^([^[\]]*)((?:\[(?:\*|\d+)\])*)$/.exec(part);
    if (!match) throw new Error(`bad path "${at}"`);
    const [, key, indexes] = match;
    if (key) values = values.map((v) => (isRecord(v) ? v[key] : undefined));
    for (const [, index] of indexes.matchAll(/\[(\*|\d+)\]/g)) {
      values = index === '*' ? values.flatMap((v) => (Array.isArray(v) ? v : [])) : values.map((v) => (Array.isArray(v) ? v[Number(index)] : undefined));
    }
  }
  return values.filter((v) => v !== undefined && v !== null);
}

/** The answer's body as shown in the app: JSON pretty-printed, anything else as it came (capped). */
function shown(status: number, raw: string, json: unknown): string {
  const body = json === undefined ? raw : JSON.stringify(json, null, 2);
  return `HTTP ${status}\n${body.length > 20_000 ? `${body.slice(0, 20_000)}\n…` : body}`;
}

/** `seen` hears the whole answer (status and body), whatever it is. */
async function call(api: Api, text: string, signal: AbortSignal, seen?: (response: string) => void): Promise<unknown> {
  const method = api.method ?? 'POST';
  const response = await net.fetch(api.url, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...api.headers },
    body: method === 'GET' ? undefined : JSON.stringify(fill(api.body ?? { text: '{{text}}' }, text)),
    signal: AbortSignal.any([signal, AbortSignal.timeout((api.timeoutSeconds ?? 120) * 1000)]),
  });
  const raw = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = undefined;
  }
  seen?.(shown(response.status, raw, json));
  if (!response.ok) {
    const detail = isRecord(json) ? (json.message ?? json.error ?? json.detail) : raw.replace(/\s+/g, ' ').slice(0, 160);
    throw new Error(`HTTP ${response.status}${detail ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
  if (json === undefined) throw new Error(`not JSON: ${raw.slice(0, 120)}`);
  return json;
}

async function humanizeOnce(api: Humanizer, text: string, signal: AbortSignal): Promise<string> {
  const parts = pick(await call(api, text, signal), api.result ?? 'text').filter((v): v is string => typeof v === 'string');
  const out = parts.join('\n\n').trim();
  if (!out) throw new Error(`no text at "${api.result ?? 'text'}" in the answer`);
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** One detector's verdict. aiPercent: lower is better. passed: null when it couldn't be asked (skipped). */
async function check(detector: Detector, text: string, signal: AbortSignal): Promise<DetectorCheck> {
  const base = { name: detector.name, scoreIs: detector.scoreIs === 'human' ? ('human' as const) : ('ai' as const), pass: detector.pass };
  let response: string | undefined;
  try {
    const [value] = pick(await call(detector, text, signal, (r) => (response = r)), detector.score);
    const read = typeof value === 'string' ? Number(value) : value;
    if (typeof read !== 'number' || !Number.isFinite(read)) throw new Error(`no number at "${detector.score}" in the answer`);
    const score = read * (detector.scale ?? 1);
    const passed = typeof detector.pass.below === 'number' ? score < detector.pass.below : score > detector.pass.above!;
    const aiPercent = base.scoreIs === 'human' ? 100 - score : score;
    return { ...base, score: round(score), aiPercent: round(aiPercent), passed, response };
  } catch (error) {
    return { ...base, score: null, aiPercent: null, passed: null, error: (error as Error).message ?? String(error), response };
  }
}

const describe = (c: DetectorCheck) => (c.passed === null ? `${c.name} skipped` : `${c.name} ${c.score}${c.scoreIs === 'human' ? '% human' : '% AI'} ${c.passed ? '✓' : '✗'}`);

/** Passed: every detector that answered passed, and at least one answered (or there are none). */
const passedAll = (checks: DetectorCheck[]) => checks.length === 0 || (checks.some((c) => c.passed !== null) && checks.every((c) => c.passed !== false));

/** How an attempt ranks when none pass: its worst answering detector (none answering: 100). */
function worstOf(checks: DetectorCheck[]): number {
  const answered = checks.filter((c) => c.aiPercent !== null).map((c) => c.aiPercent!);
  return answered.length ? Math.max(...answered) : 100;
}

/** The text as the APIs get it: the app's common text (src/common-text.ts), trimmed. */
const clean = (text: string) => commonText(text).trim();

// ---- The run ----

// The run in progress (one at a time): Stop aborts it, its requests in flight too.
let running: AbortController | null = null;

export function humanizeStop(): void {
  running?.abort();
}

/**
 * The Humanize button: humanizes `text` with the chosen humanizer (read again before each result,
 * so a change mid-run applies from the next one), then checks it with its detectors; while the AI
 * chosen in Settings (Codex or Claude) is signed in, a result that passes them goes to it, which checks its meaning against `text` and
 * puts it right if it changed (the correction is the next result, checked by the detectors). Until one passes
 * or maxAttempts is reached; every try starts from `text` itself.
 * With detectOriginal, `text` itself is checked first (attempt 0) by original_text_detectors (none listed: the humanizer's detectors): if it passes every detector, it
 * isn't humanized at all; either way it competes with the results for the best.
 * Answers with the first that passed, else the lowest-scoring, and a report of every try.
 * `onProgress` hears what it's doing; `onAttempt`, each result as it's checked.
 * Stopped (humanizeStop), it rejects with "Stopped." (the results so far came through onAttempt).
 */
export async function humanize(
  text: unknown,
  listeners: { onProgress?: (message: string) => void; onAttempt?: (attempt: HumanizeAttempt, maxAttempts: number) => void } = {},
  options: { detectOriginal?: boolean } = {},
): Promise<HumanizeResult> {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Type some Content first.');
  const saved = readSaved();
  const config = readConfig(saved);
  const first = config.humanizers.find((h) => h.name === saved.humanizer);
  if (!first) throw new Error(saved.humanizer ? `No humanizer named "${saved.humanizer}" in the API JSON. Pick one in Settings.` : 'Pick a humanizer in Settings first.');

  running?.abort();
  const controller = new AbortController();
  running = controller;
  const { signal } = controller;
  const { maxAttempts } = config;
  // Read again before each result, so a humanizer picked during the run is used from the next one
  // (one no longer in the API JSON: the last one used goes on).
  let last = first;
  const current = () => (last = config.humanizers.find((h) => h.name === readSaved().humanizer) ?? last);
  const originalDetectors = config.originalDetectors ?? detectorsFor(config, first);
  const input = clean(text);
  const attempts: HumanizeAttempt[] = [];
  try {
    if (options.detectOriginal && originalDetectors.length) {
      listeners.onProgress?.(`Checking the original with ${originalDetectors.length} AI detectors…`);
      const checks = await Promise.all(originalDetectors.map((d) => check(d, input, signal)));
      if (!signal.aborted) {
        const original: HumanizeAttempt = { attempt: 0, original: true, text: input, checks, passed: passedAll(checks), worst: worstOf(checks) };
        attempts.push(original);
        listeners.onAttempt?.(original, maxAttempts);
        if (original.passed) listeners.onProgress?.('The original already passes every detector: not humanized.');
      }
    }
    // The original passing: nothing to humanize.
    const originalPassed = attempts[0]?.passed === true;
    // Checks a candidate text: its detectors, then (when they pass, meaningToo, and the AI is ready) its meaning against the original.
    const judge = async (n: number, by: string, text: string, detectors: Detector[], meaningToo = true, label?: string, basedOn?: number): Promise<HumanizeAttempt> => {
      const checks = await Promise.all(detectors.map((d) => check(d, text, signal)));
      const attempt: HumanizeAttempt = { attempt: n, humanizer: by, text, checks, passed: false, worst: worstOf(checks), ...(label && { label }) };
      // An AI try: written from the original, in the style of the result it's based on (its meaning isn't checked).
      if (basedOn !== undefined) attempt.meaning = { same: true, summary: `Written from the original, in the style of result ${basedOn}, by ${by}. Its meaning isn't checked.`, changes: [], by, basedOn };
      if (!passedAll(checks)) return attempt;
      if (!meaningToo || !(await aiReady())) {
        attempt.passed = true;
        return attempt;
      }
      attempt.meaning = await aiMeaning(input, text, signal);
      attempt.passed = attempt.meaning.same !== false;
      return attempt;
    };
    // n: the number of each try, in order. The humanizer's tries (rounds) are maxAttempts; the AI's tries
    // after a meaning change have their own maxAttempts on top.
    let n = 0;
    let aiTries = 0;
    for (let round = 1; !originalPassed && round <= maxAttempts; round++) {
      if (signal.aborted) break;
      // The humanizer picked now: changing it mid-run applies from the next result.
      const humanizer = current();
      const detectors = detectorsFor(config, humanizer);
      n++;
      const step = (message: string) => listeners.onProgress?.(`Attempt ${round}/${maxAttempts}: ${message}`);
      const writer = humanizer.name;
      step(`humanizing with ${humanizer.name}…`);
      let output: string;
      try {
        output = await humanizeOnce(humanizer, input, signal);
      } catch (error) {
        if (signal.aborted) break;
        // The first one failing is the run failing; later, the best so far is still an answer.
        const message = `${writer}: ${(error as Error).message ?? error}`;
        if (attempts.every((a) => a.original)) throw new Error(message);
        const failed: HumanizeAttempt = { attempt: n, humanizer: writer, text: '', checks: [], passed: false, worst: 100, error: message };
        attempts.push(failed);
        listeners.onAttempt?.(failed, maxAttempts);
        break;
      }
      step(`checking with ${detectors.length} AI detectors…`);
      const checks = await Promise.all(detectors.map((d) => check(d, output, signal)));
      if (signal.aborted) break;
      const passed = passedAll(checks);
      // Each result that passes every detector goes to the AI once: does it keep the original's
      // meaning? (One detected as AI isn't sent: it's humanized again anyway.) Until it answers,
      // it isn't passed. ai: its name, read now (a switch mid-run applies from the next result).
      const ai = aiName();
      const askAi = passed && (await aiReady());
      const attempt: HumanizeAttempt = {
        attempt: n,
        humanizer: writer,
        text: output,
        checks,
        passed: passed && !askAi,
        worst: worstOf(checks),
        ...(askAi && { meaning: { same: null, summary: '', changes: [], by: ai, pending: true } }),
      };
      attempts.push(attempt);
      listeners.onAttempt?.(attempt, maxAttempts);
      step(checks.map(describe).join(', ') || 'no detectors');
      if (!askAi) {
        if (passed) break;
        continue;
      }
      step(`checking the meaning against the original with ${ai}…`);
      const meaning = await aiMeaning(input, output, signal);
      if (signal.aborted) {
        attempt.meaning = undefined;
        attempt.error = `Stopped before ${ai} checked its meaning.`;
        listeners.onAttempt?.(attempt, maxAttempts);
        break;
      }
      // Same meaning, or the AI couldn't be asked (the detectors' verdict stands): passed.
      if (meaning.same !== false) {
        attempt.meaning = meaning;
        attempt.passed = true;
        if (meaning.same === null) step(`couldn't check the meaning: ${meaning.error}`);
        listeners.onAttempt?.(attempt, maxAttempts);
        break;
      }
      // Changed: this result passed the detectors but not the meaning check. Then: 2. the AI writes the
      // original again, in this result's style; if that is detected as AI, 3. this result with only the
      // places the meaning check flagged put right. Each is checked by the detectors, then the meaning.
      attempt.meaning = meaning;
      listeners.onAttempt?.(attempt, maxAttempts);
      step(`failed: the meaning changed. Trying again with ${ai}…`);
      let fixedOnce = false;
      const tryAi = async (label: string, make: () => Promise<string>, name: string): Promise<HumanizeAttempt | undefined> => {
        const basedOn = attempt.attempt;
        n++;
        aiTries++;
        step(`${label}…`);
        let text: string;
        try {
          text = await make();
        } catch (error) {
          if (signal.aborted) return undefined;
          const failedTry: HumanizeAttempt = { attempt: n, humanizer: ai, label: name, text: '', checks: [], passed: false, worst: 100, error: `${ai}: ${(error as Error).message ?? error}` };
          attempts.push(failedTry);
          listeners.onAttempt?.(failedTry, maxAttempts);
          return undefined;
        }
        // The AI's tries are checked by the detectors only (their meaning isn't checked).
        const judged = await judge(n, ai, text, detectors, false, name, basedOn);
        if (signal.aborted) return undefined;
        attempts.push(judged);
        listeners.onAttempt?.(judged, maxAttempts);
        step(judged.checks.map(describe).join(', ') || 'no detectors');
        return judged;
      };
      const rewritten = aiTries < maxAttempts && !signal.aborted ? await tryAi(`${ai} writes the original again in this result's style`, () => aiRewrite(input, output, signal), 'AI rewrite') : undefined;
      if (rewritten?.passed) {
        fixedOnce = true;
      } else if (rewritten && rewritten.checks.some((c) => c.passed === false) && aiTries < maxAttempts && !signal.aborted) {
        // Detected as AI: this result, with only the changed places put right.
        const fixed = await tryAi(`${ai} puts right the changed places of this result`, () => aiFix(output, input, meaning.changes, signal), 'AI fix');
        if (fixed?.passed) fixedOnce = true;
      }
      if (fixedOnce) break;
      continue;
    }
    if (signal.aborted) throw new Error('Stopped.');
    const scored = attempts.filter((a) => a.text);
    // None passed: the lowest score, but one whose meaning was lost only if there's nothing else.
    const changed = (a: HumanizeAttempt) => a.meaning?.same === false;
    const best = scored.find((a) => a.passed) ?? scored.reduce((a, b) => (changed(a) !== changed(b) ? (changed(a) ? b : a) : b.worst < a.worst ? b : a));
    const report: HumanizeReport = { passed: best.passed, chosen: best.attempt, maxAttempts, original: input, text: best.text, attempts };
    return { text: best.text, report };
  } finally {
    if (running === controller) running = null;
  }
}

// ---- Detect only ----

// The detection in progress (one at a time): closing its window aborts it.
let detecting: AbortController | null = null;

export function detectStop(): void {
  detecting?.abort();
}

/**
 * Detect AI: checks `text` as it is with the original_text_detectors (none listed: every detector) in the API JSON (no humanizing).
 * Stopped (detectStop), it rejects with "Stopped.".
 */
export async function detect(text: unknown): Promise<DetectResult> {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Type some Content first.');
  const config = readConfig(readSaved());
  const detectors = config.originalDetectors ?? config.detectors;
  if (detectors.length === 0) throw new Error(config.originalDetectors ? 'No enabled detectors in "original_text_detectors" in the API JSON.' : 'No detectors in the API JSON: add some to "detectors" in Settings.');
  detecting?.abort();
  const controller = new AbortController();
  detecting = controller;
  try {
    const checks = await Promise.all(detectors.map((d) => check(d, clean(text), controller.signal)));
    if (controller.signal.aborted) throw new Error('Stopped.');
    return { checks, passed: passedAll(checks), worst: worstOf(checks) };
  } finally {
    if (detecting === controller) detecting = null;
  }
}
