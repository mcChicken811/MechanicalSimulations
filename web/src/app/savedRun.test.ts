import { describe, expect, it } from 'vitest';
import { deriveEquations } from '../mechanics/derive';
import { jointForces } from '../mechanics/forces';
import { breakBars } from '../mechanics/fracture';
import type { Design } from '../mechanics/model';
import { RunCore } from '../mechanics/run/RunCore';
import { presets } from '../ui/presets';
import { normaliseDesign } from './DesignDocument';
import { History } from './History';
import { packRun, readRun, rebuildRun } from './savedRun';

const friction = { enabled: true, pin: 0.01, rail: 0.5, mesh: 0.1, coolingTime: 20, heatCapacity: 5 };
const settings = { gravity: 9.81, damping: 0.1, friction };

/** A run of a design, recorded as the app does, for `frames` of 16 ms. */
function ran(d: Design, frames: number) {
  const core = RunCore.derive(d, settings);
  const h = new History();
  h.record(core.sim);
  go(core, h, frames);
  return { core, h };
}

function go(core: RunCore, h: History, frames: number) {
  for (let i = 0; i < frames; i++) {
    for (let k = 0; k < 16; k++) core.sim.step(0.001);
    h.record(core.sim);
  }
}

/** Saved in a project file, and the file read. */
const file = (core: RunCore, h: History, own = false) => JSON.parse(JSON.stringify(packRun({ sim: core.sim, design: core.design, friction }, h, 9.81, own ? null : core.design)));

/** Read back as the app does: the design made whole, derived again. */
function opened(f: object) {
  const s = readRun(f)!;
  const d = normaliseDesign(s.design)!;
  return { s, r: rebuildRun(s, d, deriveEquations(d, { gravity: s.gravity })) };
}

const forces = (d: Design, sim: RunCore['sim'], h: { q: Float64Array; qd: Float64Array; qdd: Float64Array; loads: never }) => jointForces(d, sim.sys, h.q, h.qd, h.qdd, h.loads, { gravity: 9.81, friction: { enabled: true, pin: 0.01, rail: 0.5 }, damping: 0.1 });
const at = (h: History, i: number) => ({ q: h.q[i], qd: h.qd[i], qdd: h.qdd[i], loads: h.loads[i] as never });

describe('a run’s record in a project', () => {
  it.each(presets.map((p) => [p.name, p] as const))('%s: opened as it was saved', (_name, p) => {
    const { core, h } = ran(p.build(), 12);
    const { s, r } = opened(file(core, h));
    expect(r).not.toBeNull();
    const n = h.q.filter((q) => q.every(Number.isFinite)).length; // (the hand with friction goes unstable at 3 ms: its frames before that)
    expect(n === h.t.length).toBe(!p.name.startsWith('Human hand'));
    expect(s.frames.map((x) => x.t)).toEqual(h.t.slice(0, n));
    expect(s.frames.map((x) => x.q)).toEqual(h.q.slice(0, n));
    for (const k of ['e', 'w', 'wm', 'wa', 'phi'] as const) expect(s.frames.map((x) => x[k])).toEqual(h[k].slice(0, n));
    expect([r!.sim.t, r!.sim.damping, r!.friction]).toEqual([h.t[n - 1], 0.1, friction]);
    // the joint forces worked out again from it, to the rates' 7 figures
    const i = n - 1;
    const [was, now] = [forces(core.design, core.sim, at(h, i)), forces(r!.design, r!.sim, s.frames[i] as never)];
    expect(now.items.map((x) => x.key)).toEqual(was.items.map((x) => x.key));
    if (was.indeterminate) return; // (its split of redundant forces is the solver's)
    const size = Math.max(1, ...was.items.map((x) => Math.hypot(...x.F)));
    now.items.forEach((x, k) => expect(Math.hypot(x.F[0] - was.items[k].F[0], x.F[1] - was.items[k].F[1])).toBeLessThan(1e-4 * size));
  }, 30000); // (the ring chain takes 5 s on a busy machine)

  it('bars broken: the frames since, of the pieces, opened with the broken design', () => {
    const { core, h } = ran(presets[0].build(), 10);
    const link = core.design.links[3];
    const res = breakBars(core.design, [{ link: link.id, u: [0.4] }]);
    core.breakTo(res.design, deriveEquations(res.design, { gravity: 9.81 }), res.cuts, res.pieces);
    h.clear();
    h.record(core.sim);
    go(core, h, 10);
    const { s, r } = opened(file(core, h));
    expect(r!.design.links.length).toBe(presets[0].build().links.length + 1);
    expect([...r!.sim.jointPositions()]).toEqual([...core.sim.jointPositions()]);
    expect(s.frames).toHaveLength(11);
    // not with the bars as drawn: it has other coordinates
    const whole = presets[0].build();
    expect(rebuildRun(s, whole, deriveEquations(whole, { gravity: 9.81 }))).toBeNull();
  });

  it('a parameter changed while it ran (a lever, a chip) is kept; the project’s own design is not saved twice', () => {
    const { core, h } = ran(presets[0].build(), 2);
    const k = core.derivation.params.findIndex((p) => p.sym === 'g');
    core.sim.sys.params[k] = 3;
    expect(opened(file(core, h)).r!.sim.sys.params[k]).toBe(3);
    expect(readRun(file(core, h, true))!.design).toBeNull();
    expect(packRun({ sim: core.sim, design: core.design, friction }, new History(), 9.81, null)).toBeNull(); // (no frames)
  });

  it('refused if its joints would not be where they were, or a parameter is not known', () => {
    const { core, h } = ran(presets[0].build(), 2);
    const f = file(core, h);
    expect(opened({ ...f, joints: f.joints.map(([id, x, y]: number[]) => [id, x + 1e-3, y]) }).r).toBeNull();
    expect(opened({ ...f, joints: [[999, 0, 0]] }).r).toBeNull();
    expect(opened({ ...f, params: {} }).r).toBeNull();
    expect(opened(f).r).not.toBeNull();
  });

  it('a file that is not a run, or any part of it, is not read', () => {
    const i = presets.findIndex((p) => p.name.startsWith('Box dropped'));
    const { core, h } = ran(presets[i].build(), 60);
    expect(h.loads.some((l) => l.points.length)).toBe(true); // (contacts)
    const f = file(core, h);
    expect(readRun(f)).not.toBeNull();
    const n = h.t.length;
    const frames = (o: object) => ({ ...f, frames: { ...f.frames, ...o } });
    const loads = (l: unknown) => frames({ loads: JSON.stringify(Array(n).fill(l)) });
    const point = { type: 'contact', at: [0, 0], F: [0, 1], on: { kind: 'node', id: 0 } };
    expect(readRun(loads({ points: [point], stops: [{ joint: 0, along: 1 }], motors: [{ id: 0, tau: 1 }] }))).not.toBeNull();
    const badPoints = [null, { ...point, type: 'x' }, { ...point, at: [0] }, { ...point, F: [0, null] }, { ...point, on: null }, { ...point, on: { kind: 'x', id: 0 } }, { ...point, on: { kind: 'seg', a: 1 } }];
    const bad = [
      undefined, null, 3, [], {}, { ...f, gravity: 'x' }, { ...f, damping: null }, { ...f, params: [] }, { ...f, params: { a: 'x' } }, { ...f, coords: 'x' }, { ...f, coords: [1] }, { ...f, coords: [...f.coords, 'more'] }, { ...f, joints: [[0, 1]] }, { ...f, joints: 2 },
      { ...f, friction: null }, { ...f, friction: { ...friction, enabled: 1 } }, { ...f, friction: { ...friction, pin: 'x' } }, { ...f, frames: 4 },
      frames({ t: '' }), frames({ t: '!!' }), frames({ t: 5 }), frames({ t: f.frames.e }), frames({ q: f.frames.t }), frames({ qd: f.frames.q }), frames({ qdd: 'AAAA' }), frames({ phi: undefined }), frames({ loads: '{' }), frames({ loads: '[]' }),
      loads(null), loads({ points: [] }), loads({ points: [], stops: [1] }), loads({ points: [], stops: [], motors: [{ id: 0 }] }), ...badPoints.map((p) => loads({ points: [p], stops: [] })),
    ];
    bad.forEach((b, k) => expect(readRun(b), `case ${k}`).toBeNull());
  });
});
