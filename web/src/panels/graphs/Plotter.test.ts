// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import { fakeCanvases } from '../../testing/canvas';
import { recordedCanvas, sizedCanvas, testMeasure, testPlots } from '../../testing/plots';
import { fmt3, graphWindow, phaseLabel, Plotter } from './Plotter';
import { besideCursor, fitted, niceStep, padded, Pen, tickLabel } from './plotting';
import type { BeamDiagram } from '../../mechanics/beam';

fakeCanvases();
const plotter = new Plotter({ TRAIL_SECONDS: 2, uiInk: null });
const t = Array.from({ length: 400 }, (_, i) => i * 0.01);
const wave = t.map((x) => Math.sin(3 * x));
const view = { span: 2, end: null, yAuto: true, lo: 0, hi: 0 };
const finite = (calls: { args: unknown[] }[]) => calls.every((c) => c.args.every((a) => typeof a !== 'number' || Number.isFinite(a)));

describe('the pieces', () => {
  test('round steps, tick labels and fitted ranges', () => {
    expect([niceStep(10, 4), niceStep(1, 4), niceStep(0.7, 4), niceStep(70, 4), niceStep(0, 4)]).toEqual([2, 0.2, 0.2, 20, 1]);
    expect([tickLabel(1e-12, 0.5), tickLabel(0.123456, 0.1)]).toEqual(['0', '0.1235']);
    expect(padded([0, 10], 0.1)).toEqual([-1, 11]);
    expect(fitted([1, NaN, 3], 0, 2, 0)).toEqual([1, 3]);
    expect(fitted([NaN, NaN], 0, 1, 0)).toEqual([-1, 1]); // nothing known
    expect(fitted([2, 2], 0, 1, 0)).toEqual([1.9, 2.1]); // flat: room relative to its size
    expect(fitted([0, 0], 0, 1, 0)).toEqual([-1e-3, 1e-3]);
    expect([fmt3(-0.0001), fmt3(1.23456), fmt3(NaN)]).toEqual(['0.000', '1.235', '–']);
    expect(phaseLabel({ ...testMeasure('θ<sub>1</sub>', 'rad') })).toBe('θ1 (rad)');
    expect(phaseLabel({ ...testMeasure('<b>n</b>', '') })).toBe('n');
  });

  test('a tooltip is kept in the plot; a pen starts where it is first put', () => {
    const box = { L: 58, R: 10, T: 8, B: 22, W: 400, H: 160 };
    expect(besideCursor(box, 395, NaN)(100)).toEqual([290, 8]); // at the right edge, no value: at the top
    expect(besideCursor(box, 0, 100)(50)).toEqual([58, 74]);
    const { rec } = recordedCanvas();
    const pen = new Pen(rec.ctx);
    pen.to(1, 2);
    pen.to(3, 4);
    expect(rec.calls.map((c) => c.name)).toEqual(['moveTo', 'lineTo']);
  });

  test('a graph’s window follows the latest time, starts at the beginning early on, and scrolls back', () => {
    const now = graphWindow(t, 400, view);
    expect([now.a, now.b]).toEqual([3.99 - 2, 3.99]);
    expect(graphWindow(t, 50, view)).toMatchObject({ a: 0, b: 2, i0: 0, i1: 49 });
    const w = graphWindow(t, 400, { ...view, end: 3 });
    expect([w.a, w.b, t[w.i0] <= 1, t[w.i1] >= 3]).toEqual([1, 3, true, true]);
  });
});

describe('a graph', () => {
  test('is laid out, labelled in seconds, its curve drawn true through the holes', () => {
    const { cv, rec, texts } = recordedCanvas();
    const holes = wave.map((v, i) => (i % 5 ? v : NaN));
    const layout = plotter.drawGraph(cv, t, holes, testMeasure('x'), view, null)!;
    expect(layout).toMatchObject({ a: 3.99 - 2, b: 3.99, L: 58, R: 10, W: 400, H: 160 });
    expect(layout.lo).toBeLessThan(-0.9);
    expect(texts().filter((s) => s.endsWith(' s')).length).toBeGreaterThan(2);
    expect(finite(rec.named('lineTo'))).toBe(true);
    expect(texts().some((s) => s.startsWith('t ='))).toBe(false); // no mouse: no tooltip
    expect([cv.width, cv.height]).toEqual([400, 160]);
  });

  test('hovered: the value at the time under the mouse; notes when working out and scrolled back', () => {
    const { cv, texts } = recordedCanvas();
    plotter.drawGraph(cv, t, wave, testMeasure('x', 'm/s'), { ...view, end: 3 }, 58 + 166, true);
    const tip = texts().find((s) => s.startsWith('t ='))!;
    expect(tip).toMatch(/^t = 2\.\d{3} s {3}-?\d\.\d{3} m\/s$/);
    expect(texts()).toEqual(expect.arrayContaining(['working out…', '◂ scrolled back · double-click for now']));
  });

  test('a value not worked out under the mouse shows the nearest known one; none known, no tooltip', () => {
    const vals = wave.map((v, i) => (i >= 300 && i < 310 ? NaN : v));
    const { cv, texts } = recordedCanvas();
    plotter.drawGraph(cv, t, vals, testMeasure('x'), view, 58 + (1.06 / 2) * 332, false); // at 3.05 s, in the hole 3.00…3.09
    expect(texts().find((s) => s.startsWith('t ='))).toMatch(/^t = 3\.100 s/);
    const none = recordedCanvas();
    plotter.drawGraph(none.cv, t, t.map(() => NaN), testMeasure('x'), view, 200);
    expect(none.texts().some((s) => s.startsWith('t ='))).toBe(false);
  });

  test('its range set by the user is kept, a zero line drawn across it; nothing to draw, no layout', () => {
    const { cv, rec } = recordedCanvas();
    const layout = plotter.drawGraph(cv, t, wave, testMeasure('x'), { ...view, yAuto: false, lo: -5, hi: 5 }, null)!;
    expect([layout.lo, layout.hi]).toEqual([-5, 5]);
    expect(rec.named('set strokeStyle').map((c) => c.args[0])).toContain('#c9c9c0');
    expect(plotter.drawGraph(sizedCanvas(), [], [], testMeasure('x'), view, null)).toBeNull();
  });
});

describe('a phase plot', () => {
  const xy = [{ m: testMeasure('x'), vals: wave }, { m: testMeasure('v', 'm/s'), vals: t.map((x) => Math.cos(3 * x)) }];

  test('2D: axes labelled with the quantities, the path fading, the state now dotted', () => {
    const { cv, rec, texts } = recordedCanvas();
    plotter.drawPhase(cv, t, xy, { yaw: 0, pitch: 0 }, null, null);
    expect(texts()).toEqual(expect.arrayContaining(['x (m)', 'v (m/s)']));
    const fades = rec.named('set strokeStyle').map((c) => String(c.args[0])).filter((s) => s.startsWith('rgba(59,110,168'));
    expect(fades.length).toBe(24);
    expect(rec.named('arc')).toHaveLength(1);
  });

  test('hovered near the path: the nearest point ringed, its time and values; far from it, nothing', () => {
    const { cv, rec, texts } = recordedCanvas();
    plotter.drawPhase(cv, t, xy, { yaw: 0, pitch: 0 }, null, null);
    const [nx, ny] = rec.named('arc')[0].args as number[];
    const near = recordedCanvas();
    plotter.drawPhase(near.cv, t, xy, { yaw: 0, pitch: 0 }, nx + 2, ny);
    expect(near.texts().find((s) => s.startsWith('t ='))).toBe(`t = 3.990 s   ${fmt3(wave[399])}, ${fmt3(Math.cos(3 * 3.99))}`);
    const far = recordedCanvas();
    plotter.drawPhase(far.cv, t, xy, { yaw: 0, pitch: 0 }, -500, -500);
    expect(far.texts().some((s) => s.startsWith('t ='))).toBe(false);
    expect(texts()).not.toContain(undefined);
  });

  test('3D: a turnable box with its axes and their highest values; no history, nothing drawn', () => {
    const { cv, texts } = recordedCanvas();
    plotter.drawPhase(cv, t, [...xy, { m: testMeasure('z'), vals: t }], { yaw: 0.6, pitch: -0.3 }, null, null);
    expect(texts()).toEqual(expect.arrayContaining(['x (m)', 'v (m/s)', 'z (m)', 'drag to turn · double-click to reset']));
    const empty = recordedCanvas();
    plotter.drawPhase(empty.cv, [], xy, { yaw: 0, pitch: 0 }, null, null);
    expect(empty.rec.calls.map((c) => c.name)).toEqual(['setTransform', 'clearRect']);
  });
});

describe('a bar’s diagram', () => {
  const d = { L: 1.2, s: Array.from({ length: 49 }, (_, i) => (i * 1.2) / 48), at: [0.3, 0.9] } as unknown as BeamDiagram;
  const vals = d.s.map((s) => (s < 0.6 ? 2 : -1));

  test('along the bar from end to end, the loads’ places dashed, the range what it has reached', () => {
    const { cv, rec, texts } = recordedCanvas();
    const layout = plotter.drawBeam(cv, d, vals, 'N', view, { lo: -1, hi: 2 }, 4, null, ['A', 'B'])!;
    expect(layout).toMatchObject({ a: 0, b: 1.2, t0: 0, t1: 1.2 });
    expect(layout.lo).toBeCloseTo(-1 - 0.24);
    expect(texts()).toEqual(expect.arrayContaining(['A', 'B']));
    expect(texts().some((s) => s.endsWith(' m'))).toBe(true);
    expect(rec.named('setLineDash').map((c) => c.args[0])).toEqual([[3, 3], []]);
    const flat = plotter.drawBeam(recordedCanvas().cv, d, d.s.map(() => 0), 'N', view, { lo: 0, hi: 0 }, 4, null, ['A', 'B'])!;
    expect(flat.hi).toBeGreaterThan(0);
  });

  test('hovered: the place and the value there', () => {
    const { cv, texts } = recordedCanvas();
    plotter.drawBeam(cv, d, vals, 'N', view, { lo: -1, hi: 2 }, 4, 58 + 33, ['A', 'B']);
    expect(texts().find((s) => s.startsWith('s ='))).toBe('s = 0.120 m   2.000 N');
  });
});

test('every kind of plot draws in every style', () => {
  for (const { name, draw } of testPlots(() => sizedCanvas())) expect(() => draw(), name).not.toThrow();
});
