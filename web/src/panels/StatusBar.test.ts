// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { StatusBar, type StatusBarApp } from './StatusBar';

/** A design of n bars, racks, springs, gears, wheels and propellers (only what the bar counts). */
const design = (bars: number, racks: number, springs: number, gears: number, wheels: number, props: number) =>
  ({
    links: [...Array(bars).fill({}), ...Array(racks).fill({ rack: {} })],
    springs: Array(springs).fill({}),
    gears: [...Array(gears).fill({}), ...Array(wheels).fill({ wheel: {} }), ...Array(props).fill({ propeller: {} })],
    meshes: [{ id: 0, a: 0, b: 1 }],
    rackMeshes: [{ id: 0, gear: 0, rack: 2 }],
  }) as unknown as StatusBarApp['design'];

/** A simulator as the bar reads it. */
const sim = (o: { nc?: number; motors?: number; props?: number; ground?: boolean; dissipated?: number } = {}) =>
  ({
    t: 1.234,
    energy: () => ({ T: 1.5, V: -0.25 }),
    constraintError: () => 3.2e-9,
    contactCount: () => 2,
    ground: o.ground ? {} : null,
    dissipated: o.dissipated ?? 0,
    motorWork: 0.5,
    airWork: 0.125,
    sys: { nc: o.nc ?? 0, derivation: { motors: Array(o.motors ?? 0), propellers: Array(o.props ?? 0) } },
  }) as unknown as NonNullable<StatusBarApp['sim']>;

function bar(over: Partial<Record<keyof StatusBarApp, unknown>> = {}) {
  const graphs = { isGraphed: (_k: string, _i: number, key: string) => key === 'E', energySeries: (q: string) => ({ m: { key: q }, at: () => 0 }), addSeries: vi.fn(), open: vi.fn(), close: vi.fn(), selected: null as unknown };
  const app = {
    derivation: { coords: [1, 2, 3], constraints: [1] },
    design: design(2, 1, 1, 1, 1, 1),
    friction: { enabled: false },
    grab: null,
    grabPull: [3, 4],
    graphs,
    hasInitialRates: () => false,
    messages: { notify: vi.fn() },
    running: true,
    replay: null,
    sim: null,
    simError: null,
    simHeat: { joints: new Map(), meshes: new Map(), racks: new Map() },
    statusEl: document.createElement('div'),
    steppingText: () => 'RK4, 1 ms',
    chipsText: () => '',
    ...over,
  } as unknown as StatusBarApp;
  const sb = new StatusBar(app);
  const text = () => {
    sb.render();
    return app.statusEl.innerHTML;
  };
  return { sb, app, graphs, text };
}

test('editing: what is drawn, and its degrees of freedom', () => {
  expect(bar().text()).toMatchInlineSnapshot(`"Editing · <b>2</b> bars · <b>1</b> rack · <b>1</b> spring · <b>1</b> gear · <b>1</b> wheel · <b>1</b> propeller · <b>2</b> degrees of freedom"`);
  expect(bar({ design: design(1, 0, 0, 0, 0, 0), derivation: { coords: [1, 2], constraints: [1] }, hasInitialRates: () => true }).text()).toMatchInlineSnapshot(`"Editing · <b>1</b> bar · <b>1</b> degree of freedom · starts moving (initial velocities set)"`);
  expect(bar({ design: design(0, 2, 2, 2, 2, 2), derivation: null }).text()).toMatchInlineSnapshot(`"Editing · <b>0</b> bars · <b>2</b> racks · <b>2</b> springs · <b>2</b> gears · <b>2</b> wheels · <b>2</b> propellers · <b>0</b> degrees of freedom"`);
});

test('a simulation error, in red and once in the message bar', () => {
  const { text, app, sb } = bar({ simError: 'It blew up' });
  expect(text()).toMatchInlineSnapshot(`"<span class="err">It blew up</span>"`);
  text();
  expect(app.messages.notify).toHaveBeenCalledTimes(1);
  (app as { simError: string | null }).simError = null;
  text();
  expect(sb.toldError).toBeNull();
});

test('running: time, energy, constraint error, pull, contacts, work and heat, the hottest place, chips', () => {
  const heat = { joints: new Map([[0, 0.5]]), meshes: new Map([[0, 2], [9, 50]]), racks: new Map([[0, 3]]) };
  expect(bar({ sim: sim({ nc: 2, ground: true, motors: 1, props: 1, dissipated: 0.25 }), grab: { a: 0, b: 1, s: 0.5 }, friction: { enabled: true }, simHeat: heat, chipsText: () => 'chips: 0.6× real time' }).text()).toMatchInlineSnapshot(`"Running · t = <b>1.23 s</b> · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · <button class="st-q" data-q="phi" title="Graph it over time (shift-click: add it to a phase plot)">max|Φ| = 3.2e-9</button> · |F| = <b>5.0 N</b> · 2 touching the ground · <button class="st-q" data-q="W" title="Graph it over time (shift-click: add it to a phase plot)">heat W = <b>0.250 J</b></button> · <button class="st-q" data-q="Wm" title="Graph it over time (shift-click: add it to a phase plot)">motor work W<sub>m</sub> = <b>0.500 J</b></button> · <button class="st-q" data-q="Wa" title="Graph it over time (shift-click: add it to a phase plot)">air work W<sub>a</sub> = <b>0.125 J</b></button> · <button class="st-q" data-q="budget" title="Graph it over time (shift-click: add it to a phase plot)">E + W − W<sub>m</sub> − W<sub>a</sub> = 0.8750 J</button> · hottest: gear g1 on rack 3 +3.0 K · RK4, 1 ms · chips: 0.6× real time"`);
  expect(bar({ sim: sim({ motors: 1 }), simHeat: { joints: new Map([[1, 0.005]]), meshes: new Map(), racks: new Map() } }).text()).toMatchInlineSnapshot(`"Running · t = <b>1.23 s</b> · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · <button class="st-q" data-q="Wm" title="Graph it over time (shift-click: add it to a phase plot)">motor work W<sub>m</sub> = <b>0.500 J</b></button> · <button class="st-q" data-q="budget" title="Graph it over time (shift-click: add it to a phase plot)">E − W<sub>m</sub> = 0.6250 J</button> · RK4, 1 ms"`);
  expect(bar({ sim: sim({ dissipated: 0.1 }), simHeat: { joints: new Map([[1, 4]]), meshes: new Map([[0, 2]]), racks: new Map([[0, 1]]) } }).text()).toMatchInlineSnapshot(`"Running · t = <b>1.23 s</b> · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · <button class="st-q" data-q="W" title="Graph it over time (shift-click: add it to a phase plot)">heat W = <b>0.100 J</b></button> · <button class="st-q" data-q="budget" title="Graph it over time (shift-click: add it to a phase plot)">E + W = 0.7250 J</button> · hottest: joint B +4.0 K · RK4, 1 ms"`);
  expect(bar({ sim: sim(), running: false, chipsText: () => 'chips: slow' }).text()).toMatchInlineSnapshot(`"Paused · t = <b>1.23 s</b> · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · RK4, 1 ms"`);
});

test('replaying an episode, and paused on it', () => {
  const replay = { label: 'episode 3', t: 1.5, duration: 4 };
  expect(bar({ sim: sim(), replay }).text()).toMatchInlineSnapshot(`"Replaying episode 3 · t = <b>1.50</b> of 4.00 s · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · RK4, 1 ms"`);
  expect(bar({ sim: sim(), replay, running: false }).text()).toMatchInlineSnapshot(`"Paused on episode 3 · t = <b>1.50</b> of 4.00 s · <button class="st-q on" data-q="E" title="Graph it over time (shift-click: add it to a phase plot)">E = T + V = <b>1.2500 J</b></button> · RK4, 1 ms"`);
});

test('the HTML is rewritten only when it changes', () => {
  const { app, text } = bar({ sim: sim() });
  text();
  const first = app.statusEl.firstChild;
  text();
  expect(app.statusEl.firstChild).toBe(first);
});

test('an energy figure pressed: its graph opened, the selected graph closed if it shows it alone, added to a phase plot with shift', () => {
  const { app, graphs, text } = bar({ sim: sim() });
  text();
  const press = (shiftKey = false) => app.statusEl.querySelector('[data-q="E"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, shiftKey }));
  press();
  expect(graphs.open).toHaveBeenCalledWith('system', 0, { key: 'E' }, expect.any(Function));
  press(true);
  expect(graphs.addSeries).toHaveBeenCalledTimes(1);
  const panel = { current: { extra: [], kind: 'system', key: 'E' } };
  graphs.selected = panel;
  press();
  expect(graphs.close).toHaveBeenCalledWith(panel);
  (app as { sim: unknown }).sim = null;
  press();
  app.statusEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  expect([graphs.open.mock.calls.length, graphs.close.mock.calls.length]).toEqual([1, 1]);
});
