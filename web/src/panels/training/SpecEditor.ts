/**
 * The spec editor: a training run described in forms, from the chip's own topics and the design's
 * parts: what the policy observes and commands, the reward (terms built from templates, or an
 * expression for anything else), what ends an episode, how long episodes last and how they vary,
 * the algorithm and network. It writes a training spec (training/TrainingSpec.ts): to start on the
 * training server, or to save for `linkage-lab train`. The last spec is kept in the browser.
 *
 * @module
 */
import type { Derivation } from '../../mechanics/derive';
import { manifestOf, readTopics, writeTopics } from '../../mechanics/chips/topics';
import { chipLabel, type Design } from '../../mechanics/model';
import { defaultSpec, type Expr, parts, type Shape, shaped, specProblems, type TrainingSpecJson } from '../../training/TrainingSpec';
import { esc } from '../../ui/dom';

const KEY = 'linkage-lab:training-spec';

/** What a reward term or an ending is about: a quantity of a part, or a field the chip reads. */
interface ValueRef {
  source: 'part' | 'obs';
  part: string;
  quantity: string;
  /** "topic|field". */
  reading: string;
}

/** A reward term, as the editor shows it. */
interface TermRow {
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
interface EndRow {
  kind: 'value' | 'event' | 'custom';
  ref: ValueRef;
  abs: boolean;
  cmp: 'gt' | 'lt';
  value: number;
  event: 'wire-snapped' | 'failed';
  json: string;
}

/** What the editor needs. */
export interface SpecEditorHost {
  readonly design: () => Design;
  readonly derivation: () => Derivation | null;
  /** Whether training can start here (the app was opened from the training server). */
  readonly canStart: boolean;
  readonly start: (spec: TrainingSpecJson) => Promise<void>;
  readonly save: (spec: TrainingSpecJson) => Promise<void>;
  readonly load: () => Promise<unknown | null>;
  readonly close: () => void;
}

/** The spec editor, drawn into an element. */
export class SpecEditor {
  private spec!: TrainingSpecJson;
  private terms: TermRow[] = [];
  private ends: EndRow[] = [];
  private problems: string[] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly host: SpecEditorHost,
  ) {}

  /** Show the editor: the last spec, if it still fits the drawing's chips, else one to start from. */
  open() {
    const d = this.host.design();
    if (!d.chips?.length) {
      this.el.innerHTML = `<div class="tp-head"><h4>New training run</h4><span><button id="se-close">×</button></span></div><p class="muted">The drawing has no chip to train a policy for: put one on (the Chip tool, H) and wire it to a motor and what it should sense (the Wire tool, T).</p>`;
      this.el.querySelector('#se-close')!.addEventListener('click', () => this.host.close());
      return;
    }
    let spec: TrainingSpecJson | null = null;
    try {
      spec = JSON.parse(localStorage.getItem(KEY) ?? 'null') as TrainingSpecJson | null;
    } catch {
      /* none kept */
    }
    this.use(spec && this.fits(spec) ? spec : defaultSpec(d, d.chips[0].id));
  }

  /** Whether a spec's chip and topics are in the drawing. */
  private fits(s: TrainingSpecJson): boolean {
    const d = this.host.design();
    const c = d.chips?.find((x) => x.id === s.chip);
    if (!c) return false;
    const m = manifestOf(d, c);
    return [...s.observations.map((o) => o.topic), ...s.actions.map((a) => a.topic)].every((t) => m.topics.some((x) => x.name === t));
  }

  /**
   * Edit a spec: what it leaves out (a spec written by hand may) as in one made for its chip; its
   * terms and endings as rows (expressions that are not a template's become custom rows).
   */
  private use(given: TrainingSpecJson) {
    const d = this.host.design();
    const raw = JSON.parse(JSON.stringify(given)) as Partial<TrainingSpecJson>;
    const chip = d.chips?.some((c) => c.id === raw.chip) ? raw.chip! : d.chips![0].id;
    const def = defaultSpec(d, chip);
    const s: TrainingSpecJson = {
      ...def,
      ...raw,
      chip,
      reward: raw.reward ?? [],
      termination: raw.termination ?? [],
      episode: { ...def.episode, ...raw.episode },
      algorithm: { ...def.algorithm, ...raw.algorithm, settings: { ...(raw.algorithm?.settings ?? def.algorithm.settings) } },
      network: { ...def.network, ...raw.network },
      record: { ...def.record, ...raw.record },
      evaluation: { ...def.evaluation!, ...raw.evaluation },
    };
    this.spec = s;
    const ref = this.blankRef();
    this.terms = s.reward.map((t): TermRow => {
      const base: TermRow = { weight: t.weight, kind: 'custom', ref, shape: 'value', target: 0, action: 0, which: 'E', event: 'wire-snapped', json: '' };
      if ('on' in t) return { ...base, kind: 'event', event: t.on };
      const e = t.expr;
      if (Array.isArray(e) && e[0] === 'obs' && e.length === 3) return { ...base, kind: 'value', ref: { ...ref, source: 'obs', reading: `${e[1]}|${e[2]}` } };
      if (Array.isArray(e) && e[0] === 'q' && e.length === 3) return { ...base, kind: 'value', ref: { ...ref, source: 'part', part: String(e[1]), quantity: String(e[2]) } };
      if (Array.isArray(e) && e[0] === 'square' && Array.isArray(e[1]) && e[1][0] === 'action') return { ...base, kind: 'effort', action: Number(e[1][1]) || 0 };
      if (Array.isArray(e) && e[0] === 'energy') return { ...base, kind: 'energy', which: e[1] as 'T' | 'V' | 'E' };
      return { ...base, json: JSON.stringify(e) };
    });
    this.ends = s.termination.map((t): EndRow => ('on' in t ? { kind: 'event', ref, abs: false, cmp: 'gt', value: 0, event: t.on, json: '' } : { kind: 'custom', ref, abs: false, cmp: 'gt', value: 0, event: 'failed', json: JSON.stringify(t.when) }));
    this.render();
  }

  private blankRef(): ValueRef {
    const d = this.host.design();
    const p = parts(d)[0];
    const c = d.chips?.find((x) => x.id === this.spec?.chip) ?? d.chips?.[0];
    const r = c ? readTopics(manifestOf(d, c))[0] : undefined;
    return { source: r ? 'obs' : 'part', part: p?.name ?? '', quantity: p?.quantities[0] ?? 'x', reading: r ? `${r.name}|${r.fields[0]}` : '' };
  }

  /** The value a row refers to, as an expression. */
  private value(r: ValueRef): Expr {
    if (r.source === 'obs') {
      const [topic, field] = r.reading.split('|');
      return ['obs', topic, field];
    }
    return ['q', r.part, r.quantity];
  }

  /** The spec as written by the form. Throws with what is wrong with a custom expression. */
  build(): TrainingSpecJson {
    const custom = (json: string, where: string): Expr => {
      try {
        return JSON.parse(json) as Expr;
      } catch {
        throw new Error(`${where}: the expression is not JSON (for example ["square", ["action", 0]])`);
      }
    };
    const s = this.spec;
    s.reward = this.terms.map((t, i) => {
      if (t.kind === 'event') return { weight: t.weight, on: t.event };
      const expr: Expr = t.kind === 'value' ? shaped(this.value(t.ref), t.shape, t.target) : t.kind === 'effort' ? ['square', ['action', t.action]] : t.kind === 'energy' ? ['energy', t.which] : custom(t.json, `reward term ${i + 1}`);
      return { weight: t.weight, expr };
    });
    s.termination = this.ends.map((e, i) => {
      if (e.kind === 'event') return { on: e.event };
      if (e.kind === 'custom') return { when: custom(e.json, `ending ${i + 1}`) };
      const v = this.value(e.ref);
      return { when: [e.cmp, e.abs ? ['abs', v] : v, e.value] as Expr };
    });
    return s;
  }

  private render() {
    const d = this.host.design();
    const s = this.spec;
    const chip = d.chips!.find((c) => c.id === s.chip)!;
    const m = manifestOf(d, chip);
    const der = this.host.derivation();
    const allParts = parts(d);
    const readings = readTopics(m).flatMap((t) => t.fields.map((f) => `${t.name}|${f}`));
    const num = (key: string, v: number, attrs = '') => `<input type="number" data-k="${key}" value="${v}" ${attrs}>`;
    const opt = (v: string, label: string, sel: boolean) => `<option value="${esc(v)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
    const refHtml = (r: ValueRef, row: string) =>
      `<select data-k="${row}.source">${opt('obs', 'the chip reads', r.source === 'obs')}${opt('part', 'any part’s', r.source === 'part')}</select> ` +
      (r.source === 'obs'
        ? `<select data-k="${row}.reading">${readings.map((x) => opt(x, x.replace('|', ' '), x === r.reading)).join('')}</select>`
        : `<select data-k="${row}.part">${allParts.map((p) => opt(p.name, p.name, p.name === r.part)).join('')}</select> <select data-k="${row}.quantity">${(allParts.find((p) => p.name === r.part)?.quantities ?? []).map((q) => opt(q, q, q === r.quantity)).join('')}</select>`);
    const settings = s.algorithm.settings ?? {};
    const setting = (k: string, label: string, v: number, step = 'any') => `<label class="field">${label}${num(`settings.${k}`, settings[k] ?? v, `step="${step}"`)}</label>`;
    this.el.innerHTML = `
      <div class="tp-head"><h4>New training run</h4><span><button id="se-close" title="Close">×</button></span></div>
      <p class="muted">Train a policy for a chip: what it observes and commands, what it is rewarded for, and how it learns. Values are in SI units (m, rad, m/s, rad/s, N·m).</p>
      <div class="se-grid">
      ${d.chips!.length > 1 ? `<label class="field">Chip<select data-k="chip">${d.chips!.map((c) => opt(String(c.id), chipLabel(c.id), c.id === s.chip)).join('')}</select></label>` : `<div class="field"><span>Chip</span><span>${chipLabel(chip.id)}, ${chip.rateHz} Hz</span></div>`}
      <h5>It observes</h5>
      ${readTopics(m).map((t) => `<div class="field"><span>${esc(t.name)}</span><span>${t.fields.map((f) => `<label class="se-tick"><input type="checkbox" data-obs="${esc(t.name)}|${esc(f)}" ${s.observations.find((o) => o.topic === t.name)?.fields.includes(f) ? 'checked' : ''}> ${esc(f)}</label>`).join(' ')}</span></div>`).join('') || '<p class="muted">The chip reads nothing: wire it to a part or a motor.</p>'}
      <h5>It commands</h5>
      ${writeTopics(m).map((t) => {
        const a = s.actions.find((x) => x.topic === t.name);
        return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-act="${esc(t.name)}" ${a ? 'checked' : ''}> ${esc(t.name)}</label></span><span>${a ? `from ${num(`act.${t.name}.low`, a.low)} to ${num(`act.${t.name}.high`, a.high)}` : ''}</span></div>`;
      }).join('') || '<p class="muted">The chip drives nothing: wire it to a motor or a PID controller.</p>'}
      <h5>Reward, each step</h5>
      ${this.terms
        .map(
          (t, i) => `<div class="se-row">${num(`t.${i}.weight`, t.weight, 'step="any" class="se-weight" title="Weight"')} ×
          <select data-k="t.${i}.kind">${opt('value', 'a value', t.kind === 'value')}${opt('effort', 'effort (command²)', t.kind === 'effort')}${opt('energy', 'energy', t.kind === 'energy')}${opt('event', 'once, when…', t.kind === 'event')}${opt('custom', 'an expression', t.kind === 'custom')}</select>
          ${
            t.kind === 'value'
              ? `${refHtml(t.ref, `t.${i}.ref`)} <select data-k="t.${i}.shape">${opt('value', 'as it is', t.shape === 'value')}${opt('square', 'squared', t.shape === 'square')}${opt('distance', '|x − target|', t.shape === 'distance')}${opt('distance2', '(x − target)²', t.shape === 'distance2')}${opt('cos', 'cos(x − target)', t.shape === 'cos')}</select>${['distance', 'distance2', 'cos'].includes(t.shape) ? ` target ${num(`t.${i}.target`, t.target)}` : ''}`
              : t.kind === 'effort'
                ? `<select data-k="t.${i}.action">${s.actions.map((a, k) => opt(String(k), a.topic, k === t.action)).join('')}</select>`
                : t.kind === 'energy'
                  ? `<select data-k="t.${i}.which">${opt('E', 'E = T + V', t.which === 'E')}${opt('T', 'kinetic T', t.which === 'T')}${opt('V', 'potential V', t.which === 'V')}</select>`
                  : t.kind === 'event'
                    ? `<select data-k="t.${i}.event">${opt('wire-snapped', 'a wire snaps', t.event === 'wire-snapped')}${opt('failed', 'the solver fails', t.event === 'failed')}</select>`
                    : `<input type="text" class="se-json" data-k="t.${i}.json" value="${esc(t.json)}" placeholder='["neg", ["abs", ["q", "bar 1", "omega"]]]' spellcheck="false">`
          } <button data-del-term="${i}" title="Remove this term">×</button></div>`,
        )
        .join('')}
      <div class="row"><button id="se-add-term">Add a term</button></div>
      <h5>An episode ends when</h5>
      <p class="muted">Its time is up, or the solver fails; and when</p>
      ${this.ends
        .map(
          (e, i) => `<div class="se-row"><select data-k="e.${i}.kind">${opt('value', 'a value', e.kind === 'value')}${opt('event', 'an event', e.kind === 'event')}${opt('custom', 'an expression', e.kind === 'custom')}</select>
          ${
            e.kind === 'value'
              ? `${refHtml(e.ref, `e.${i}.ref`)} <label class="se-tick"><input type="checkbox" data-k="e.${i}.abs" ${e.abs ? 'checked' : ''}> its size</label> <select data-k="e.${i}.cmp">${opt('gt', 'is above', e.cmp === 'gt')}${opt('lt', 'is below', e.cmp === 'lt')}</select> ${num(`e.${i}.value`, e.value)}`
              : e.kind === 'event'
                ? `<select data-k="e.${i}.event">${opt('wire-snapped', 'a wire snaps', e.event === 'wire-snapped')}${opt('failed', 'the solver fails', e.event === 'failed')}</select>`
                : `<input type="text" class="se-json" data-k="e.${i}.json" value="${esc(e.json)}" placeholder='["gt", ["time"], 3]' spellcheck="false">`
          } <button data-del-end="${i}" title="Remove this ending">×</button></div>`,
        )
        .join('')}
      <div class="row"><button id="se-add-end">Add an ending</button></div>
      <h5>Episodes</h5>
      <label class="field">Length (s)${num('seconds', s.episode.seconds, 'min="0.01" step="0.5"')}</label>
      ${(der?.coords ?? [])
        .map((c) => {
          const r = s.episode.start?.rates?.[c.sym];
          return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-rate="${esc(c.sym)}" ${r ? 'checked' : ''}> start ${esc(c.sym)} moving</label></span><span>${r ? `at ${num(`rate.${c.sym}.0`, r[0])} to ${num(`rate.${c.sym}.1`, r[1])} per s` : ''}</span></div>`;
        })
        .join('')}
      <h5>Vary the mechanism, each episode</h5>
      ${(der?.params ?? [])
        .filter((p) => !p.sym.startsWith('tau') && !p.sym.startsWith('C'))
        .map((p) => {
          const r = s.randomise?.[p.sym];
          return `<div class="field"><span><label class="se-tick"><input type="checkbox" data-param="${esc(p.sym)}" ${r ? 'checked' : ''}> ${esc(p.sym)}</label> <span class="muted">${+p.value.toPrecision(4)} ${esc(p.unit)}</span></span><span>${r ? `from ${num(`param.${p.sym}.0`, r[0])} to ${num(`param.${p.sym}.1`, r[1])}` : ''}</span></div>`;
        })
        .join('')}
      <h5>How it learns</h5>
      <label class="field">Algorithm<select data-k="algorithm">${opt('ppo', 'PPO', s.algorithm.name === 'ppo')}${opt('sac', 'SAC', s.algorithm.name === 'sac')}</select></label>
      <label class="field">Steps${num('steps', s.algorithm.steps, 'min="1" step="10000"')}</label>
      ${setting('learning_rate', 'Learning rate', 0.0003)}
      ${setting('gamma', 'Discount γ', 0.99)}
      ${s.algorithm.name === 'ppo' ? `${setting('n_steps', 'Steps per update (each environment)', 512, '1')}${setting('batch_size', 'Batch', 256, '1')}` : `${setting('learning_starts', 'Steps before learning', 1000, '1')}${setting('batch_size', 'Batch', 256, '1')}`}
      <label class="field">Network layers<input type="text" data-k="layers" value="${s.network.layers.join(', ')}" title="Units in each hidden layer, separated by commas"></label>
      <label class="field">Activation<select data-k="activation">${opt('tanh', 'tanh', s.network.activation === 'tanh')}${opt('relu', 'ReLU', s.network.activation === 'relu')}</select></label>
      <label class="field">Engine<select data-k="engine" title="What simulates: the app's own physics in Node, or the C++ engine (faster; not yet with ground contact, slider stops, propellers, friction or RK45)">${opt('node', 'Node (the app’s own)', (s.engine ?? 'node') === 'node')}${opt('cpp', 'C++', s.engine === 'cpp')}</select></label>
      <label class="field">Environments${num('envs', s.envs, 'min="1" step="1"')}</label>
      <label class="field">Seed${num('seed', s.seed, 'step="1"')}</label>
      <label class="field">Evaluate every (steps)${num('evalEvery', s.evaluation?.every ?? 20000, 'min="1" step="1000"')}</label>
      <label class="field">Evaluation episodes${num('evalEpisodes', s.evaluation?.episodes ?? 2, 'min="1" step="1"')}</label>
      <label class="field">Record every Nth training episode (0: none)${num('recordEvery', s.record?.episodes?.every ?? 0, 'min="0" step="1"')}</label>
      </div>
      ${this.problems.length ? `<p class="err">${this.problems.map(esc).join('<br>')}</p>` : ''}
      <div class="row se-actions">${this.host.canStart ? '<button id="se-start" class="primary">Start training</button>' : ''}<button id="se-save" title="Save the spec, to train with linkage-lab train">Save spec…</button><button id="se-load" title="Fill the form from a spec file">Load spec…</button><button id="se-reset" title="Start again from a spec made for this chip">Start over</button></div>`;
    this.bind();
  }

  private bind() {
    const el = this.el;
    el.querySelector('#se-close')!.addEventListener('click', () => this.host.close());
    el.querySelector('#se-add-term')!.addEventListener('click', () => {
      this.terms.push({ weight: 1, kind: 'value', ref: this.blankRef(), shape: 'value', target: 0, action: 0, which: 'E', event: 'wire-snapped', json: '' });
      this.render();
    });
    el.querySelector('#se-add-end')!.addEventListener('click', () => {
      this.ends.push({ kind: 'value', ref: this.blankRef(), abs: true, cmp: 'gt', value: 10, event: 'wire-snapped', json: '' });
      this.render();
    });
    el.querySelectorAll<HTMLButtonElement>('[data-del-term]').forEach((b) =>
      b.addEventListener('click', () => {
        this.terms.splice(Number(b.dataset.delTerm), 1);
        this.render();
      }),
    );
    el.querySelectorAll<HTMLButtonElement>('[data-del-end]').forEach((b) =>
      b.addEventListener('click', () => {
        this.ends.splice(Number(b.dataset.delEnd), 1);
        this.render();
      }),
    );
    el.querySelector('#se-reset')!.addEventListener('click', () => this.use(defaultSpec(this.host.design(), this.spec.chip)));
    el.querySelector('#se-start')?.addEventListener('click', () => void this.submit(this.host.start));
    el.querySelector('#se-save')!.addEventListener('click', () => void this.submit(this.host.save));
    el.querySelector('#se-load')!.addEventListener('click', async () => {
      const raw = (await this.host.load()) as TrainingSpecJson | null;
      if (raw) this.use(raw);
    });
    el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k],[data-obs],[data-act],[data-rate],[data-param]').forEach((x) => x.addEventListener('change', () => this.change(x)));
  }

  /** Check, keep and hand over the spec (to start, or to save). */
  private async submit(f: (s: TrainingSpecJson) => Promise<void>) {
    try {
      const s = this.build();
      this.problems = specProblems(s);
      if (this.problems.length) return this.render();
      localStorage.setItem(KEY, JSON.stringify(s));
      await f(s);
    } catch (e) {
      this.problems = [e instanceof Error ? e.message : String(e)];
      this.render();
    }
  }

  /** A control changed: update the model (and redraw where the form's shape follows). */
  private change(x: HTMLInputElement | HTMLSelectElement) {
    const s = this.spec;
    const v = x.value;
    const n = Number(v);
    const ticked = (x as HTMLInputElement).checked;
    const d = this.host.design();
    if (x.dataset.obs) {
      const [topic, field] = x.dataset.obs.split('|');
      let o = s.observations.find((y) => y.topic === topic);
      if (!o) s.observations.push((o = { topic, fields: [] }));
      o.fields = ticked ? [...new Set([...o.fields, field])] : o.fields.filter((f) => f !== field);
      s.observations = s.observations.filter((y) => y.fields.length);
      return;
    }
    if (x.dataset.act) {
      const topic = x.dataset.act;
      if (ticked) s.actions.push(defaultSpec(d, s.chip).actions.find((a) => a.topic === topic) ?? { topic, low: -1, high: 1 });
      else s.actions = s.actions.filter((a) => a.topic !== topic);
      return this.render();
    }
    if (x.dataset.rate) {
      const rates = ((s.episode.start ??= {}).rates ??= {});
      if (ticked) rates[x.dataset.rate] = [-1, 1];
      else delete rates[x.dataset.rate];
      return this.render();
    }
    if (x.dataset.param) {
      const r = (s.randomise ??= {});
      const p = this.host.derivation()?.params.find((y) => y.sym === x.dataset.param);
      if (ticked && p) r[p.sym] = [+(p.value * 0.8).toPrecision(4), +(p.value * 1.2).toPrecision(4)];
      else delete r[x.dataset.param!];
      return this.render();
    }
    const k = x.dataset.k!;
    const segs = k.split('.');
    switch (segs[0]) {
      case 'chip':
        return this.use(defaultSpec(d, n));
      case 'act': {
        const a = s.actions.find((y) => y.topic === segs.slice(1, -1).join('.'));
        if (a) a[segs[segs.length - 1] as 'low' | 'high'] = n;
        return;
      }
      case 'rate':
        s.episode.start!.rates![segs[1]][Number(segs[2])] = n;
        return;
      case 'param':
        s.randomise![segs[1]][Number(segs[2])] = n;
        return;
      case 'seconds':
        s.episode.seconds = n;
        return;
      case 'algorithm':
        s.algorithm.name = v as 'ppo' | 'sac';
        s.algorithm.settings = v === 'ppo' ? { learning_rate: 0.0003, gamma: 0.99, n_steps: 512, batch_size: 256 } : { learning_rate: 0.0003, gamma: 0.99, learning_starts: 1000, batch_size: 256 };
        return this.render();
      case 'steps':
        s.algorithm.steps = Math.max(1, Math.round(n));
        return;
      case 'settings':
        (s.algorithm.settings ??= {})[segs[1]] = n;
        return;
      case 'layers':
        s.network.layers = v.split(/[,\s]+/).filter(Boolean).map(Number);
        return;
      case 'activation':
        s.network.activation = v as 'tanh' | 'relu';
        return;
      case 'envs':
        s.envs = Math.max(1, Math.round(n));
        return;
      case 'engine':
        s.engine = v as 'node' | 'cpp';
        return;
      case 'seed':
        s.seed = Math.round(n);
        return;
      case 'evalEvery':
        (s.evaluation ??= { every: 20000, episodes: 2 }).every = Math.max(1, Math.round(n));
        return;
      case 'evalEpisodes':
        (s.evaluation ??= { every: 20000, episodes: 2 }).episodes = Math.max(1, Math.round(n));
        return;
      case 'recordEvery':
        ((s.record ??= {}).episodes ??= { every: 0 }).every = Math.max(0, Math.round(n));
        return;
      case 't':
      case 'e': {
        const row = (segs[0] === 't' ? this.terms : this.ends)[Number(segs[1])] as unknown as Record<string, unknown>;
        const key = segs[2];
        if (key === 'ref') {
          const ref = row.ref as ValueRef;
          (ref as unknown as Record<string, string>)[segs[3]] = v;
          if (segs[3] === 'part') ref.quantity = this.partQuantities(v)[0] ?? 'x'; // a quantity the new part has
          return this.render();
        }
        row[key] = x.type === 'checkbox' ? ticked : x.type === 'number' || key === 'action' ? n : v;
        if (key === 'kind' || key === 'shape') this.render();
        return;
      }
    }
  }

  private partQuantities(name: string): string[] {
    return parts(this.host.design()).find((p) => p.name === name)?.quantities ?? [];
  }
}
