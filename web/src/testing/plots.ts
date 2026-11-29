/**
 * Graphs for drawing tests: every kind the plotter draws (a quantity over time, phase plots in
 * 2D and 3D, a bar's diagram), following and scrolled back, with holes in the values, flat, with
 * the mouse over them, in each style. Not part of the app.
 *
 * @module
 */
import { Plotter } from '../panels/graphs/Plotter';
import { recordingContext } from './canvas';
import type { Measure } from '../ui/measure';
import type { InkStyleName } from '../render/inkstyle';

/** A canvas of w × h CSS px, as the plotter reads it (jsdom lays nothing out). */
export function sizedCanvas(w = 400, h = 160): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  Object.defineProperty(cv, 'clientWidth', { value: w });
  Object.defineProperty(cv, 'clientHeight', { value: h });
  return cv;
}

const measure = (sym: string, unit = 'm'): Measure => ({ key: sym, sym, name: sym, unit, value: () => 0, atHistory: () => 0 });

/** Every kind of plot, drawn on canvases from `canvas`; each one's name and what it drew on. */
export function* testPlots(canvas: () => HTMLCanvasElement): Generator<{ name: string; draw: () => unknown }> {
  const t = Array.from({ length: 400 }, (_, i) => i * 0.01);
  const wave = t.map((x) => Math.sin(3 * x));
  const holes = wave.map((v, i) => (i % 7 === 3 ? NaN : v));
  const flat = t.map(() => 2);
  const zero = t.map(() => 0);
  for (const ink of [null, 'blueprint', 'sketch'] as (InkStyleName | null)[]) {
    const p = new Plotter({ TRAIL_SECONDS: 2, uiInk: ink });
    const s = ink ?? 'plain';
    const view = { span: 2, end: null, yAuto: true, lo: 0, hi: 0 };
    yield { name: `graph ${s}`, draw: () => p.drawGraph(canvas(), t, wave, measure('x'), view, null) };
    yield { name: `graph hover ${s}`, draw: () => p.drawGraph(canvas(), t, holes, measure('x'), view, 200, true) };
    yield { name: `graph scrolled ${s}`, draw: () => p.drawGraph(canvas(), t, holes, measure('x'), { ...view, end: 1.5, yAuto: false, lo: -2, hi: 2 }, 70) };
    yield { name: `graph flat ${s}`, draw: () => p.drawGraph(canvas(), t, flat, measure('x'), view, 390) };
    yield { name: `graph zero ${s}`, draw: () => p.drawGraph(canvas(), t, zero, measure('x'), view, null) };
    yield { name: `graph empty ${s}`, draw: () => p.drawGraph(canvas(), [], [], measure('x'), view, null) };
    yield { name: `graph start ${s}`, draw: () => p.drawGraph(canvas(), t.slice(0, 20), wave.slice(0, 20), measure('x'), { ...view, span: 5 }, 120) };
    const xy = [{ m: measure('x'), vals: wave }, { m: measure('y', 'm/s'), vals: t.map((x) => Math.cos(3 * x)) }];
    yield { name: `phase ${s}`, draw: () => p.drawPhase(canvas(), t, xy, { yaw: 0.5, pitch: 0.3 }, null, null) };
    yield { name: `phase hover ${s}`, draw: () => p.drawPhase(canvas(), t, [xy[0], { m: measure('y'), vals: holes }], { yaw: 0, pitch: 0 }, 200, 80) };
    yield { name: `phase flat ${s}`, draw: () => p.drawPhase(canvas(), t, [{ m: measure('x'), vals: flat }, { m: measure('y'), vals: zero }], { yaw: 0, pitch: 0 }, 5, 5) };
    yield { name: `phase 3d ${s}`, draw: () => p.drawPhase(canvas(), t, [...xy, { m: measure('z'), vals: t.map((x) => x * x) }], { yaw: 0.7, pitch: -0.4 }, 200, 80) };
    yield { name: `phase empty ${s}`, draw: () => p.drawPhase(canvas(), [], xy, { yaw: 0, pitch: 0 }, null, null) };
    const d = { L: 1.2, s: Array.from({ length: 50 }, (_, i) => (i * 1.2) / 49), at: [0.4, 0.8] } as unknown as Parameters<Plotter['drawBeam']>[1];
    const vals = Array.from({ length: 50 }, (_, i) => Math.sin(i / 8) * 3);
    yield { name: `beam ${s}`, draw: () => p.drawBeam(canvas(), d, vals, 'N', view, { lo: -3, hi: 3 }, 2, null, ['A', 'B']) };
    yield { name: `beam hover ${s}`, draw: () => p.drawBeam(canvas(), d, vals.map((v, i) => (i === 10 ? NaN : v)), 'N·m', view, { lo: -3, hi: 3 }, 2, 180, ['A', 'B']) };
    yield { name: `beam set ${s}`, draw: () => p.drawBeam(canvas(), d, vals.map(() => 0), 'N', { ...view, yAuto: false, lo: -5, hi: 5 }, { lo: 0, hi: 0 }, 1, 395, ['C', 'D']) };
    yield { name: `beam zero ${s}`, draw: () => p.drawBeam(canvas(), d, vals.map(() => 0), 'N', view, { lo: 0, hi: 0 }, 1, null, ['C', 'D']) };
  }
}

/** A sized canvas whose context records what is drawn on it. */
export function recordedCanvas(w = 400, h = 160) {
  const cv = sizedCanvas(w, h);
  const rec = recordingContext(w, h, cv);
  cv.getContext = (() => rec.ctx) as unknown as HTMLCanvasElement['getContext'];
  return { cv, rec, texts: () => rec.named('fillText').map((c) => String(c.args[0])) };
}

export { measure as testMeasure };
