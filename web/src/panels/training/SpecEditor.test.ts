// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import { deriveEquations } from '../../mechanics/derive';
import type { Design } from '../../mechanics/model';
import type { TrainingSpecJson } from '../../training/TrainingSpec';
import { swingUpPendulum } from '../../ui/presets';
import { keepSpec, keptSpec, SpecEditor, type SpecEditorHost } from './SpecEditor';
import { customExpr, endRowOf, termRowOf, valueOf } from './specForm';

/** The swing-up pendulum with a second chip, its editor open in an element. */
function editor(over: Partial<SpecEditorHost> = {}) {
  const d: Design = swingUpPendulum();
  d.chips!.push({ id: 7, on: null, at: [0.1, 0.1], rateHz: 20, program: null });
  const der = deriveEquations(d, { gravity: 9.81 });
  const el = document.createElement('div');
  const handed: [string, TrainingSpecJson | null][] = [];
  let toLoad: unknown = null;
  const host: SpecEditorHost = {
    design: () => d,
    derivation: () => der,
    canStart: true,
    start: async (s) => void handed.push(['start', structuredClone(s)]),
    save: async (s) => void handed.push(['save', structuredClone(s)]),
    load: async () => toLoad,
    close: () => void handed.push(['close', null]),
    ...over,
  };
  const ed = new SpecEditor(el, host);
  ed.open();
  const q = <T extends Element = HTMLInputElement>(sel: string) => el.querySelector(sel) as T;
  const set = (sel: string, v: string | boolean) => {
    const x = q(sel);
    if (typeof v === 'boolean') x.checked = v;
    else x.value = v;
    x.dispatchEvent(new Event('change'));
  };
  const click = async (sel: string) => {
    q<HTMLButtonElement>(sel).click();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { d, der, el, ed, handed, set, click, q, load: (x: unknown) => (toLoad = x) };
}

beforeEach(() => localStorage.clear());

describe('the form’s rows', () => {
  const ref = { source: 'part' as const, part: 'bar 1', quantity: 'x', reading: '' };
  test('reward terms read as templates where they are one, else as expressions', () => {
    expect(termRowOf({ weight: 1, expr: ['obs', 'a', 'b'] }, ref)).toMatchObject({ kind: 'value', ref: { source: 'obs', reading: 'a|b' } });
    expect(termRowOf({ weight: 1, expr: ['q', 'bar 2', 'omega'] }, ref)).toMatchObject({ kind: 'value', ref: { source: 'part', part: 'bar 2', quantity: 'omega' } });
    expect(termRowOf({ weight: 1, expr: ['square', ['action', 1]] }, ref)).toMatchObject({ kind: 'effort', action: 1 });
    expect(termRowOf({ weight: 1, expr: ['square', ['action', 'z']] }, ref)).toMatchObject({ kind: 'effort', action: 0 });
    expect(termRowOf({ weight: 1, expr: ['energy', 'V'] }, ref)).toMatchObject({ kind: 'energy', which: 'V' });
    expect(termRowOf({ weight: 1, expr: ['square', ['q', 'x', 'y']] }, ref)).toMatchObject({ kind: 'custom', json: '["square",["q","x","y"]]' });
    expect(termRowOf({ weight: 2, expr: 3 }, ref)).toMatchObject({ kind: 'custom', json: '3', weight: 2 });
    expect(termRowOf({ weight: 1, on: 'failed' }, ref)).toMatchObject({ kind: 'event', event: 'failed' });
    expect(endRowOf({ on: 'wire-snapped' }, ref)).toMatchObject({ kind: 'event', event: 'wire-snapped' });
    expect(endRowOf({ when: ['gt', ['time'], 2] }, ref)).toMatchObject({ kind: 'custom', json: '["gt",["time"],2]' });
  });

  test('what a row refers to, and custom expressions read', () => {
    expect(valueOf(ref)).toEqual(['q', 'bar 1', 'x']);
    expect(valueOf({ ...ref, source: 'obs', reading: 'joint|y' })).toEqual(['obs', 'joint', 'y']);
    expect(customExpr('["neg", 1]', 'here')).toEqual(['neg', 1]);
    expect(() => customExpr('nope', 'reward term 2')).toThrow(/^reward term 2: the expression is not JSON/);
  });
});

describe('the spec editor', () => {
  test('starts from a spec made for the first chip; a list of chips when there are several', () => {
    const { ed, q, d } = editor();
    expect(ed.build().chip).toBe(d.chips![0].id);
    expect(q<HTMLSelectElement>('[data-k="chip"]').options).toHaveLength(2);
  });

  test('reward terms of every kind, edited into the spec', async () => {
    const { ed, set, click, q } = editor();
    set('[data-k="t.0.ref.source"]', 'part');
    set('[data-k="t.0.ref.part"]', q<HTMLSelectElement>('[data-k="t.0.ref.part"]').options[1].value);
    set('[data-k="t.0.ref.quantity"]', 'vx');
    set('[data-k="t.0.shape"]', 'cos');
    set('[data-k="t.0.target"]', '3.14');
    set('[data-k="t.0.weight"]', '2.5');
    for (const [i, kind, field, v] of [[1, 'effort', 'action', '0'], [2, 'energy', 'which', 'T'], [3, 'event', 'event', 'failed'], [4, 'custom', 'json', '["neg", 1]']] as const) {
      await click('#se-add-term');
      set(`[data-k="t.${i}.kind"]`, kind);
      set(`[data-k="t.${i}.${field}"]`, v);
    }
    const part = q<HTMLSelectElement>('[data-k="t.0.ref.part"]').value;
    expect(ed.build().reward).toEqual([
      { weight: 2.5, expr: ['cos', ['sub', ['q', part, 'vx'], 3.14]] },
      { weight: 1, expr: ['square', ['action', 0]] },
      { weight: 1, expr: ['energy', 'T'] },
      { weight: 1, on: 'failed' },
      { weight: 1, expr: ['neg', 1] },
    ]);
    await click('[data-del-term="1"]');
    expect(ed.build().reward).toHaveLength(4);
  });

  test('endings of every kind', async () => {
    const { ed, set, click, q } = editor();
    await click('#se-add-end');
    set('[data-k="e.0.abs"]', false);
    set('[data-k="e.0.cmp"]', 'lt');
    set('[data-k="e.0.value"]', '0.5');
    const reading = q<HTMLSelectElement>('[data-k="e.0.ref.reading"]').options[0].value.split('|');
    await click('#se-add-end');
    set('[data-k="e.1.kind"]', 'event');
    set('[data-k="e.1.event"]', 'failed');
    await click('#se-add-end');
    set('[data-k="e.2.kind"]', 'custom');
    set('[data-k="e.2.json"]', '["gt", ["time"], 3]');
    await click('#se-add-end');
    set('[data-k="e.3.ref.source"]', 'part');
    expect(ed.build().termination).toEqual([
      { when: ['lt', ['obs', ...reading], 0.5] },
      { on: 'failed' },
      { when: ['gt', ['time'], 3] },
      { when: ['gt', ['abs', ['q', expect.any(String), expect.any(String)]], 10] },
    ]);
    await click('[data-del-end="0"]');
    expect(ed.build().termination).toHaveLength(3);
  });

  test('what it observes and commands, rates and parameters varied, how it learns', () => {
    const { ed, set, q, der } = editor();
    const obs = q('[data-obs]').dataset.obs!.split('|');
    set('[data-obs]', false);
    expect(ed.build().observations.find((o) => o.topic === obs[0])?.fields ?? []).not.toContain(obs[1]);
    set('[data-obs]', true);
    expect(ed.build().observations.find((o) => o.topic === obs[0])?.fields).toContain(obs[1]);
    const act = q('[data-act]').dataset.act!;
    set('[data-act]', false);
    expect(ed.build().actions).toEqual([]);
    set('[data-act]', true);
    set(`[data-k="act.${act}.low"]`, '-2');
    expect(ed.build().actions[0]).toMatchObject({ topic: act, low: -2 });
    const sym = der.coords[0].sym;
    set(`[data-rate="${sym}"]`, true);
    set(`[data-k="rate.${sym}.0"]`, '-3');
    expect(ed.build().episode.start?.rates?.[sym]).toEqual([-3, 1]);
    const p = q('[data-param]').dataset.param!;
    const value = der.params.find((x) => x.sym === p)!.value;
    set('[data-param]', true);
    expect(ed.build().randomise?.[p]).toEqual([+(value * 0.8).toPrecision(4), +(value * 1.2).toPrecision(4)]);
    set(`[data-k="param.${p}.1"]`, '5');
    expect(ed.build().randomise?.[p][1]).toBe(5);
    set('[data-param]', false);
    set(`[data-rate="${sym}"]`, false);
    expect([ed.build().randomise, ed.build().episode.start?.rates]).toEqual([{}, {}]);
    for (const [k, v] of [['seconds', '7'], ['algorithm', 'sac'], ['steps', '1234.6'], ['settings.learning_starts', '50'], ['layers', '32, 16 8'], ['activation', 'relu'], ['engine', 'cpp'], ['envs', '0'], ['seed', '3.7'], ['evalEvery', '0'], ['evalEpisodes', '3'], ['recordEvery', '-1']]) set(`[data-k="${k}"]`, v);
    const s = ed.build();
    expect(s.episode.seconds).toBe(7);
    expect(s.algorithm).toEqual({ name: 'sac', steps: 1235, settings: { learning_rate: 0.0003, gamma: 0.99, learning_starts: 50, batch_size: 256 } });
    expect([s.network, s.engine, s.envs, s.seed, s.evaluation, s.record?.episodes]).toEqual([{ layers: [32, 16, 8], activation: 'relu' }, 'cpp', 1, 4, { every: 1, episodes: 3 }, { every: 0 }]);
    expect(q('[data-k="settings.learning_starts"]')).not.toBeNull(); // SAC's own setting shown
    set('[data-k="algorithm"]', 'ppo');
    expect(q('[data-k="settings.n_steps"]')).not.toBeNull();
  });

  test('saved and started when it passes its checks, kept for next time; problems shown when not', async () => {
    const { el, set, click, handed, ed, q } = editor();
    await click('#se-save');
    await click('#se-start');
    expect(handed.map(([k]) => k)).toEqual(['save', 'start']);
    expect(JSON.parse(localStorage.getItem('linkage-lab:training-spec')!)).toEqual(handed[0][1]);
    await click('#se-add-term');
    set('[data-k="t.1.kind"]', 'custom');
    set('[data-k="t.1.json"]', 'nope');
    await click('#se-save');
    expect(el.querySelector('.err')?.textContent).toMatch(/^reward term 2: the expression is not JSON/);
    set('[data-k="t.1.json"]', '1');
    set('[data-act]', false);
    await click('#se-save');
    expect(el.querySelector('.err')).not.toBeNull(); // nothing commanded
    expect(handed).toHaveLength(2);
    await click('#se-close');
    expect(handed.at(-1)![0]).toBe('close');
    void ed;
    void q;
  });

  test('another chip, starting over, a spec loaded (what it leaves out filled in), reopened', async () => {
    const { ed, set, click, load, d } = editor();
    set('[data-k="chip"]', '7');
    expect(ed.build()).toMatchObject({ chip: 7, observations: [], actions: [] });
    await click('#se-reset');
    expect(ed.build().chip).toBe(7);
    load({ chip: 99, reward: [{ weight: 3, expr: ['energy', 'V'] }], termination: [{ on: 'failed' }], algorithm: { name: 'sac', steps: 5 } });
    await click('#se-load');
    const s = ed.build();
    expect(s).toMatchObject({ chip: d.chips![0].id, reward: [{ weight: 3, expr: ['energy', 'V'] }], termination: [{ on: 'failed' }], episode: { seconds: 5 } });
    expect(s.algorithm).toMatchObject({ name: 'sac', steps: 5, settings: { learning_rate: 0.0003 } });
    load(null);
    await click('#se-load'); // nothing chosen: unchanged
    expect(ed.build().reward).toEqual([{ weight: 3, expr: ['energy', 'V'] }]);
    localStorage.setItem('linkage-lab:training-spec', JSON.stringify({ ...s, seed: 42 }));
    ed.open();
    expect(ed.build().seed).toBe(42); // kept, it still fits
    localStorage.setItem('linkage-lab:training-spec', JSON.stringify({ ...s, seed: 42, observations: [{ topic: 'nope', fields: ['x'] }] }));
    ed.open();
    expect(ed.build().seed).toBe(0); // its topics are not the chip's: one made for the chip
    localStorage.setItem('linkage-lab:training-spec', '{bad');
    ed.open();
    expect(ed.build().seed).toBe(0);
  });

  test('the spec of what is open: kept, replaced (a project’s own), none; a change of it told; one that is not a spec, a default one', async () => {
    const told: string[] = [];
    const { click, ed } = editor({ kept: () => told.push('kept') });
    await click('#se-save');
    await click('#se-save'); // (the same again: no change)
    expect(told).toEqual(['kept']);
    expect(keptSpec()).toEqual(ed.build());
    keepSpec({ ...ed.build(), seed: 9 });
    ed.open();
    expect(ed.build().seed).toBe(9);
    for (const not of [null, 3, 'x', [1]]) {
      keepSpec(not);
      expect(keptSpec()).toBeNull();
    }
    keepSpec({ chip: 0, observations: 'none' }); // (from a file: not a spec it can use)
    ed.open();
    expect(ed.build().seed).toBe(0);
  });

  test('with no chip in the drawing, says to put one on', async () => {
    const closed: string[] = [];
    const { el, click } = editor({ design: () => ({ ...swingUpPendulum(), chips: [] }), close: () => void closed.push('x') });
    expect(el.textContent).toContain('no chip to train a policy for');
    await click('#se-close');
    expect(closed).toEqual(['x']);
  });
});
