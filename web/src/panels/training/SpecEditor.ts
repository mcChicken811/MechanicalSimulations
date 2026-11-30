/**
 * The spec editor: a training run described in forms, from the chip's own topics and the design's
 * parts: what the policy observes and commands, the reward (terms built from templates, or an
 * expression for anything else), what ends an episode, how long episodes last and how they vary,
 * the algorithm and network. It writes a training spec (training/TrainingSpec.ts): to start on the
 * training server, or to save for `linkage-lab train`. The last spec is that of what is open
 * (`keptSpec`): kept in the browser, saved in projects, replaced when another opens.
 *
 * @module
 */
import type { Derivation } from '../../mechanics/derive';
import { manifestOf, readTopics } from '../../mechanics/chips/topics';
import type { Design } from '../../mechanics/model';
import { defaultSpec, type Expr, parts, shaped, specProblems, type TrainingSpecJson } from '../../training/TrainingSpec';
import { esc } from '../../ui/dom';
import { customExpr, type EndRow, endRowOf, num, opt, SETTERS, SpecForm, type TermRow, termRowOf, valueOf, type ValueRef } from './specForm';

const KEY = 'linkage-lab:training-spec';

/** The training spec of what is open, as last checked and kept (null: none yet; one is made for the chip). */
export function keptSpec(): unknown {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;
  } catch {
    return null;
  }
}

/** Keep a spec as that of what is open (a project opened gives its own; null: none). */
export function keepSpec(spec: unknown) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(spec));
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
  /** A spec was kept (checked, to start or save): what is open has changed. */
  readonly kept?: () => void;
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
    const spec = keptSpec() as TrainingSpecJson | null;
    this.use(spec && this.fits(spec) ? spec : defaultSpec(d, d.chips[0].id));
  }

  /** Whether a spec's chip and topics are in the drawing. */
  private fits(s: TrainingSpecJson): boolean {
    const d = this.host.design();
    const c = d.chips?.find((x) => x.id === s.chip);
    if (!c || !Array.isArray(s.observations) || !Array.isArray(s.actions)) return false;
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
    this.terms = s.reward.map((t) => termRowOf(t, ref));
    this.ends = s.termination.map((t) => endRowOf(t, ref));
    this.render();
  }

  private blankRef(): ValueRef {
    const d = this.host.design();
    const p = parts(d)[0];
    const c = d.chips?.find((x) => x.id === this.spec?.chip) ?? d.chips?.[0];
    const r = c ? readTopics(manifestOf(d, c))[0] : undefined;
    return { source: r ? 'obs' : 'part', part: p?.name ?? '', quantity: p?.quantities[0] ?? 'x', reading: r ? `${r.name}|${r.fields[0]}` : '' };
  }

  /** The spec as written by the form. Throws with what is wrong with a custom expression. */
  build(): TrainingSpecJson {
    const s = this.spec;
    s.reward = this.terms.map((t, i) => (t.kind === 'event' ? { weight: t.weight, on: t.event } : { weight: t.weight, expr: termExpr(t, i) }));
    s.termination = this.ends.map((e, i) => ending(e, i));
    return s;
  }

  private render() {
    const s = this.spec;
    const f = new SpecForm(this.host.design(), s, this.host.derivation());
    this.el.innerHTML = `
      <div class="tp-head"><h4>New training run</h4><span><button id="se-close" title="Close">×</button></span></div>
      <p class="muted">Train a policy for a chip: what it observes and commands, what it is rewarded for, and how it learns. Values are in SI units (m, rad, m/s, rad/s, N·m).</p>
      <div class="se-grid">
      ${f.chip()}
      <h5>It observes</h5>
      ${f.observes()}
      <h5>It commands</h5>
      ${f.commands()}
      <h5>Reward, each step</h5>
      ${this.terms.map((t, i) => f.term(t, i)).join('')}
      <div class="row"><button id="se-add-term">Add a term</button></div>
      <h5>An episode ends when</h5>
      <p class="muted">Its time is up, or the solver fails; and when</p>
      ${this.ends.map((e, i) => f.end(e, i)).join('')}
      <div class="row"><button id="se-add-end">Add an ending</button></div>
      <h5>Episodes</h5>
      <label class="field">Length (s)${num('seconds', s.episode.seconds, 'min="0.01" step="0.5"')}</label>
      ${f.rates()}
      <h5>Vary the mechanism, each episode</h5>
      ${f.vary()}
      <h5>How it learns</h5>
      <label class="field">Algorithm<select data-k="algorithm">${opt('ppo', 'PPO', s.algorithm.name === 'ppo')}${opt('sac', 'SAC', s.algorithm.name === 'sac')}</select></label>
      <label class="field">Steps${num('steps', s.algorithm.steps, 'min="1" step="10000"')}</label>
      ${f.setting('learning_rate', 'Learning rate', 0.0003)}
      ${f.setting('gamma', 'Discount γ', 0.99)}
      ${f.algorithmSettings()}
      <label class="field">Network layers<input type="text" data-k="layers" value="${s.network.layers.join(', ')}" title="Units in each hidden layer, separated by commas"></label>
      <label class="field">Activation<select data-k="activation">${opt('tanh', 'tanh', s.network.activation === 'tanh')}${opt('relu', 'ReLU', s.network.activation === 'relu')}</select></label>
      <label class="field">Engine<select data-k="engine" title="What simulates: the app's own physics in Node, or the C++ engine (the same physics ported: faster per thread, and run in threads)">${opt('node', 'Node (the app’s own)', (s.engine ?? 'node') === 'node')}${opt('cpp', 'C++', s.engine === 'cpp')}</select></label>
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
      if (JSON.stringify(keptSpec()) !== JSON.stringify(s)) this.host.kept?.();
      keepSpec(s);
      await f(s);
    } catch (e) {
      this.problems = [e instanceof Error ? e.message : String(e)];
      this.render();
    }
  }

  /** A ticked box adding to or taking from the spec, by its data attribute. */
  private readonly ticks: Record<'obs' | 'act' | 'rate' | 'param', (key: string, on: boolean) => void> = {
    obs: (key, on) => this.observe(key, on),
    act: (key, on) => this.command(key, on),
    rate: (key, on) => this.startMoving(key, on),
    param: (key, on) => this.vary(key, on),
  };

  /** A control changed: update the model (and redraw where the form's shape follows). */
  private change(x: HTMLInputElement | HTMLSelectElement) {
    const ticked = (x as HTMLInputElement).checked;
    for (const [attr, tick] of Object.entries(this.ticks)) {
      const key = x.dataset[attr];
      if (key) return tick(key, ticked);
    }
    const segs = x.dataset.k!.split('.');
    if (segs[0] === 'chip') return this.use(defaultSpec(this.host.design(), Number(x.value)));
    if (segs[0] === 't' || segs[0] === 'e') return this.changeRow(x, segs, ticked);
    if (SETTERS.get(segs[0])?.(this.spec, x.value, segs)) this.render();
  }

  /** A field a chip's topic carries observed, or not. */
  private observe(key: string, on: boolean) {
    const s = this.spec;
    const [topic, field] = key.split('|');
    let o = s.observations.find((y) => y.topic === topic);
    if (!o) s.observations.push((o = { topic, fields: [] }));
    o.fields = on ? [...new Set([...o.fields, field])] : o.fields.filter((f) => f !== field);
    s.observations = s.observations.filter((y) => y.fields.length);
  }

  /** A topic the chip writes commanded (over the range a spec made for the chip gives it), or not. */
  private command(topic: string, on: boolean) {
    const s = this.spec;
    if (on) s.actions.push(defaultSpec(this.host.design(), s.chip).actions.find((a) => a.topic === topic) ?? { topic, low: -1, high: 1 });
    else s.actions = s.actions.filter((a) => a.topic !== topic);
    this.render();
  }

  /** Episodes starting a coordinate moving (at −1…1 per s to begin with), or not. */
  private startMoving(sym: string, on: boolean) {
    const rates = ((this.spec.episode.start ??= {}).rates ??= {});
    if (on) rates[sym] = [-1, 1];
    else delete rates[sym];
    this.render();
  }

  /** A parameter varied each episode (±20 % to begin with), or not. */
  private vary(sym: string, on: boolean) {
    const r = (this.spec.randomise ??= {});
    const p = this.host.derivation()?.params.find((y) => y.sym === sym);
    if (on && p) r[p.sym] = [+(p.value * 0.8).toPrecision(4), +(p.value * 1.2).toPrecision(4)];
    else delete r[sym];
    this.render();
  }

  /** A control of a reward term's row (t) or an ending's (e) changed. */
  private changeRow(x: HTMLInputElement | HTMLSelectElement, segs: string[], ticked: boolean) {
    const row = (segs[0] === 't' ? this.terms : this.ends)[Number(segs[1])] as unknown as Record<string, unknown>;
    const key = segs[2];
    if (key === 'ref') return this.changeRef(row.ref as ValueRef, segs[3], x.value);
    row[key] = x.type === 'checkbox' ? ticked : x.type === 'number' || key === 'action' ? Number(x.value) : x.value;
    if (key === 'kind' || key === 'shape') this.render();
  }

  /** What a row refers to changed: a new part gets a quantity it has. */
  private changeRef(ref: ValueRef, field: string, v: string) {
    (ref as unknown as Record<string, string>)[field] = v;
    if (field === 'part') ref.quantity = this.partQuantities(v)[0] ?? 'x';
    this.render();
  }

  private partQuantities(name: string): string[] {
    return parts(this.host.design()).find((p) => p.name === name)?.quantities ?? [];
  }
}

/** A reward term's expression (not an event's). Throws if a custom one is not JSON. */
function termExpr(t: TermRow, i: number): Expr {
  if (t.kind === 'value') return shaped(valueOf(t.ref), t.shape, t.target);
  if (t.kind === 'effort') return ['square', ['action', t.action]];
  if (t.kind === 'energy') return ['energy', t.which];
  return customExpr(t.json, `reward term ${i + 1}`);
}

/** An ending as the spec writes it. Throws if a custom one is not JSON. */
function ending(e: EndRow, i: number): TrainingSpecJson['termination'][number] {
  if (e.kind === 'event') return { on: e.event };
  if (e.kind === 'custom') return { when: customExpr(e.json, `ending ${i + 1}`) };
  const v = valueOf(e.ref);
  return { when: [e.cmp, e.abs ? ['abs', v] : v, e.value] as Expr };
}
