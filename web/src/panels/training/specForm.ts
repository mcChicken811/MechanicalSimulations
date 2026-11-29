/**
 * The spec editor's form: its rows (reward terms and endings, read from a spec's expressions), the
 * HTML of each section, and how each plain control changes the spec.
 *
 * @module
 */
import type { Derivation } from '../../mechanics/derive';
import { manifestOf, readTopics, writeTopics } from '../../mechanics/chips/topics';
import { chipLabel, type Design } from '../../mechanics/model';
import { type Expr, parts, type Shape, type TrainingSpecJson } from '../../training/TrainingSpec';
import { esc } from '../../ui/dom';

/** What a reward term or an ending is about: a quantity of a part, or a field the chip reads. */
export interface ValueRef {
  source: 'part' | 'obs';
  part: string;
  quantity: string;
  /** "topic|field". */
  reading: string;
}

/** A reward term, as the editor shows it. */
export interface TermRow {
  weight: number;
  kind: 'value' | 'effort' | 'energy' | 'event' | 'custom';
  ref: ValueRef;
  shape: Shape;
  target: number;
  action: number;
  which: 'T' | 'V' | 'E';
  event: 'wire-snapped' | 'failed';
  json: string;
}

/** An ending, as the editor shows it. */
export interface EndRow {
  kind: 'value' | 'event' | 'custom';
  ref: ValueRef;
  abs: boolean;
  cmp: 'gt' | 'lt';
  value: number;
  event: 'wire-snapped' | 'failed';
  json: string;
}

type Term = TrainingSpecJson['reward'][number];
type Ending = TrainingSpecJson['termination'][number];

/** The expressions a reward term's row is made for (in order), each the row's fields if it is one. */
const TEMPLATES: ((e: unknown[], ref: ValueRef) => Partial<TermRow> | null)[] = [
  (e, ref) => (e[0] === 'obs' && e.length === 3 ? { kind: 'value', ref: { ...ref, source: 'obs', reading: `${e[1]}|${e[2]}` } } : null),
  (e, ref) => (e[0] === 'q' && e.length === 3 ? { kind: 'value', ref: { ...ref, source: 'part', part: String(e[1]), quantity: String(e[2]) } } : null),
  (e) => (e[0] === 'square' && Array.isArray(e[1]) && e[1][0] === 'action' ? { kind: 'effort', action: Number(e[1][1]) || 0 } : null),
  (e) => (e[0] === 'energy' ? { kind: 'energy', which: e[1] as TermRow['which'] } : null),
];

/** A reward term as a row: an event, a template's expression, or else a custom one (its JSON); `ref` for what it does not say. */
export function termRowOf(t: Term, ref: ValueRef): TermRow {
  const base: TermRow = { weight: t.weight, kind: 'custom', ref, shape: 'value', target: 0, action: 0, which: 'E', event: 'wire-snapped', json: '' };
  if ('on' in t) return { ...base, kind: 'event', event: t.on };
  const e = t.expr;
  for (const template of Array.isArray(e) ? TEMPLATES : []) {
    const fit = template(e as unknown[], ref);
    if (fit) return { ...base, ...fit };
  }
  return { ...base, json: JSON.stringify(e) };
}

/** An ending as a row: an event, or a custom expression (its JSON). */
export function endRowOf(t: Ending, ref: ValueRef): EndRow {
  return 'on' in t ? { kind: 'event', ref, abs: false, cmp: 'gt', value: 0, event: t.on, json: '' } : { kind: 'custom', ref, abs: false, cmp: 'gt', value: 0, event: 'failed', json: JSON.stringify(t.when) };
}

/** The value a row refers to, as an expression. */
export function valueOf(r: ValueRef): Expr {
  if (r.source === 'part') return ['q', r.part, r.quantity];
  const [topic, field] = r.reading.split('|');
  return ['obs', topic, field];
}

/** A custom expression's JSON read. Throws, saying where, if it is not JSON. */
export function customExpr(json: string, where: string): Expr {
  try {
    return JSON.parse(json) as Expr;
  } catch {
    throw new Error(`${where}: the expression is not JSON (for example ["square", ["action", 0]])`);
  }
}

/** A number box for the control `key`. */
export const num = (key: string, v: number, attrs = '') => `<input type="number" data-k="${key}" value="${v}" ${attrs}>`;

/** An option of a list, selected or not. */
export const opt = (v: string, label: string, sel: boolean) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;

/** The options [value, label] of a list, `current` selected. */
const options = (pairs: [string, string][], current: unknown) => pairs.map(([v, label]) => opt(v, label, v === current)).join('');

/** A list for the control `key`, of [value, label] options, `current` selected. */
const select = (key: string, pairs: [string, string][], current: unknown) => `<select data-k="${key}">${options(pairs, current)}</select>`;

const EVENTS: [string, string][] = [['wire-snapped', 'a wire snaps'], ['failed', 'the solver fails']];

/** A field for a custom expression's JSON. */
const jsonField = (key: string, json: string, placeholder: string) => `<input type="text" class="se-json" data-k="${key}" value="${esc(json)}" placeholder='${placeholder}' spellcheck="false">`;

/** A low…high range for the controls `key.0` and `key.1` (or `key.low`, `key.high`), when ticked; nothing when not. */
const rangeOf = (r: [number, number] | undefined, lowKey: string, highKey: string, words: [string, string, string]) => (r ? `${words[0]} ${num(lowKey, r[0])} ${words[1]} ${num(highKey, r[1])}${words[2]}` : '');

/** The parts of a term's row that depend on its kind (after the kind's list). */
const TERM_KINDS: Record<TermRow['kind'], (f: SpecForm, t: TermRow, i: number) => string> = {
  value: (f, t, i) =>
    `${f.ref(t.ref, `t.${i}.ref`)} ${select(`t.${i}.shape`, [['value', 'as it is'], ['square', 'squared'], ['distance', '|x − target|'], ['distance2', '(x − target)²'], ['cos', 'cos(x − target)']], t.shape)}${['distance', 'distance2', 'cos'].includes(t.shape) ? ` target ${num(`t.${i}.target`, t.target)}` : ''}`,
  effort: (f, t, i) => `<select data-k="t.${i}.action">${f.spec.actions.map((a, k) => opt(String(k), a.topic, k === t.action)).join('')}</select>`,
  energy: (_f, t, i) => select(`t.${i}.which`, [['E', 'E = T + V'], ['T', 'kinetic T'], ['V', 'potential V']], t.which),
  event: (_f, t, i) => select(`t.${i}.event`, EVENTS, t.event),
  custom: (_f, t, i) => jsonField(`t.${i}.json`, t.json, '["neg", ["abs", ["q", "bar 1", "omega"]]]'),
};

/** The parts of an ending's row that depend on its kind. */
const END_KINDS: Record<EndRow['kind'], (f: SpecForm, e: EndRow, i: number) => string> = {
  value: (f, e, i) =>
    `${f.ref(e.ref, `e.${i}.ref`)} <label class="se-tick"><input type="checkbox" data-k="e.${i}.abs" ${e.abs ? 'checked' : ''}> its size</label> ${select(`e.${i}.cmp`, [['gt', 'is above'], ['lt', 'is below']], e.cmp)} ${num(`e.${i}.value`, e.value)}`,
  event: (_f, e, i) => select(`e.${i}.event`, EVENTS, e.event),
  custom: (_f, e, i) => jsonField(`e.${i}.json`, e.json, '["gt", ["time"], 3]'),
};

/** The form's sections for a spec, on a design (its chip's topics, its parts, its derivation's coordinates and parameters). */
export class SpecForm {
  private readonly manifest: ReturnType<typeof manifestOf>;
  private readonly readings: string[];
  private readonly allParts: ReturnType<typeof parts>;

  constructor(
    private readonly design: Design,
    readonly spec: TrainingSpecJson,
    private readonly der: Derivation | null,
  ) {
    const chip = design.chips!.find((c) => c.id === spec.chip)!;
    this.manifest = manifestOf(design, chip);
    this.readings = readTopics(this.manifest).flatMap((t) => t.fields.map((f) => `${t.name}|${f}`));
    this.allParts = parts(design);
  }

  /** What a row refers to: the chip's reading, or a part's quantity. */
  ref(r: ValueRef, row: string): string {
    const source = `${select(`${row}.source`, [['obs', 'the chip reads'], ['part', 'any part’s']], r.source)} `;
    if (r.source === 'obs') return source + select(`${row}.reading`, this.readings.map((x) => [x, x.replace('|', ' ')]), r.reading);
    const quantities = this.allParts.find((p) => p.name === r.part)?.quantities ?? [];
    return source + `${select(`${row}.part`, this.allParts.map((p) => [p.name, p.name]), r.part)} ${select(`${row}.quantity`, quantities.map((q) => [q, q]), r.quantity)}`;
  }

  /** The chip trained: a list if the design has several. */
  chip(): string {
    const chips = this.design.chips!;
    if (chips.length > 1) return `<label class="field">Chip${select('chip', chips.map((c) => [String(c.id), chipLabel(c.id)]), String(this.spec.chip))}</label>`;
    return `<div class="field"><span>Chip</span><span>${chipLabel(chips[0].id)}, ${chips[0].rateHz} Hz</span></div>`;
  }

  /** What it observes: each field of each topic the chip reads, ticked if observed. */
  observes(): string {
    const ticked = (topic: string, f: string) => !!this.spec.observations.find((o) => o.topic === topic)?.fields.includes(f);
    const field = (topic: string, f: string) => `<label class="se-tick"><input type="checkbox" data-obs="${esc(topic)}|${esc(f)}" ${ticked(topic, f) ? 'checked' : ''}> ${esc(f)}</label>`;
    const rows = readTopics(this.manifest).map((t) => `<div class="field"><span>${esc(t.name)}</span><span>${t.fields.map((f) => field(t.name, f)).join(' ')}</span></div>`);
    return rows.join('') || '<p class="muted">The chip reads nothing: wire it to a part or a motor.</p>';
  }

  /** What it commands: each topic the chip writes, ticked with its range if commanded. */
  commands(): string {
    const rows = writeTopics(this.manifest).map((t) => {
      const a = this.spec.actions.find((x) => x.topic === t.name);
      return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-act="${esc(t.name)}" ${a ? 'checked' : ''}> ${esc(t.name)}</label></span><span>${rangeOf(a && [a.low, a.high], `act.${t.name}.low`, `act.${t.name}.high`, ['from', 'to', ''])}</span></div>`;
    });
    return rows.join('') || '<p class="muted">The chip drives nothing: wire it to a motor or a PID controller.</p>';
  }

  /** A reward term's row. */
  term(t: TermRow, i: number): string {
    const kinds: [string, string][] = [['value', 'a value'], ['effort', 'effort (command²)'], ['energy', 'energy'], ['event', 'once, when…'], ['custom', 'an expression']];
    return `<div class="se-row">${num(`t.${i}.weight`, t.weight, 'step="any" class="se-weight" title="Weight"')} ×\n          ${select(`t.${i}.kind`, kinds, t.kind)}\n          ${TERM_KINDS[t.kind](this, t, i)} <button data-del-term="${i}" title="Remove this term">×</button></div>`;
  }

  /** An ending's row. */
  end(e: EndRow, i: number): string {
    const kinds: [string, string][] = [['value', 'a value'], ['event', 'an event'], ['custom', 'an expression']];
    return `<div class="se-row">${select(`e.${i}.kind`, kinds, e.kind)}\n          ${END_KINDS[e.kind](this, e, i)} <button data-del-end="${i}" title="Remove this ending">×</button></div>`;
  }

  /** Each coordinate, ticked with a range of rates if episodes start it moving. */
  rates(): string {
    return (this.der?.coords ?? [])
      .map((c) => {
        const r = this.spec.episode.start?.rates?.[c.sym];
        return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-rate="${esc(c.sym)}" ${r ? 'checked' : ''}> start ${esc(c.sym)} moving</label></span><span>${rangeOf(r, `rate.${c.sym}.0`, `rate.${c.sym}.1`, ['at', 'to', ' per s'])}</span></div>`;
      })
      .join('');
  }

  /** Each parameter that can vary (not motors' torques nor chips'), ticked with its range if it does. */
  vary(): string {
    return (this.der?.params ?? [])
      .filter((p) => !p.sym.startsWith('tau') && !p.sym.startsWith('C'))
      .map((p) => {
        const r = this.spec.randomise?.[p.sym];
        return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-param="${esc(p.sym)}" ${r ? 'checked' : ''}> ${esc(p.sym)}</label> <span class="muted">${+p.value.toPrecision(4)} ${esc(p.unit)}</span></span><span>${rangeOf(r, `param.${p.sym}.0`, `param.${p.sym}.1`, ['from', 'to', ''])}</span></div>`;
      })
      .join('');
  }

  /** One of the algorithm's settings (`v` if not set). */
  setting(k: string, label: string, v: number, step = 'any'): string {
    return `<label class="field">${label}${num(`settings.${k}`, this.spec.algorithm.settings?.[k] ?? v, `step="${step}"`)}</label>`;
  }

  /** The settings only the chosen algorithm has, and its batch. */
  algorithmSettings(): string {
    const own = this.spec.algorithm.name === 'ppo' ? this.setting('n_steps', 'Steps per update (each environment)', 512, '1') : this.setting('learning_starts', 'Steps before learning', 1000, '1');
    return own + this.setting('batch_size', 'Batch', 256, '1');
  }
}

/** Changing one of the plain controls (by its key's first part): the spec changed; true if the form's shape follows. */
type Setter = (s: TrainingSpecJson, v: string, segs: string[]) => boolean | void;

const count = (v: string, least: number) => Math.max(least, Math.round(Number(v)));

export const SETTERS = new Map<string, Setter>([
  ['act', (s, v, segs) => {
    const a = s.actions.find((y) => y.topic === segs.slice(1, -1).join('.'));
    if (a) a[segs[segs.length - 1] as 'low' | 'high'] = Number(v);
  }],
  ['rate', (s, v, segs) => void (s.episode.start!.rates![segs[1]][Number(segs[2])] = Number(v))],
  ['param', (s, v, segs) => void (s.randomise![segs[1]][Number(segs[2])] = Number(v))],
  ['seconds', (s, v) => void (s.episode.seconds = Number(v))],
  ['algorithm', (s, v) => {
    s.algorithm.name = v as 'ppo' | 'sac';
    s.algorithm.settings = v === 'ppo' ? { learning_rate: 0.0003, gamma: 0.99, n_steps: 512, batch_size: 256 } : { learning_rate: 0.0003, gamma: 0.99, learning_starts: 1000, batch_size: 256 };
    return true;
  }],
  ['steps', (s, v) => void (s.algorithm.steps = count(v, 1))],
  ['settings', (s, v, segs) => void ((s.algorithm.settings ??= {})[segs[1]] = Number(v))],
  ['layers', (s, v) => void (s.network.layers = v.split(/[,\s]+/).filter(Boolean).map(Number))],
  ['activation', (s, v) => void (s.network.activation = v as 'tanh' | 'relu')],
  ['envs', (s, v) => void (s.envs = count(v, 1))],
  ['engine', (s, v) => void (s.engine = v as 'node' | 'cpp')],
  ['seed', (s, v) => void (s.seed = Math.round(Number(v)))],
  ['evalEvery', (s, v) => void ((s.evaluation ??= { every: 20000, episodes: 2 }).every = count(v, 1))],
  ['evalEpisodes', (s, v) => void ((s.evaluation ??= { every: 20000, episodes: 2 }).episodes = count(v, 1))],
  ['recordEvery', (s, v) => void (((s.record ??= {}).episodes ??= { every: 0 }).every = count(v, 0))],
]);
