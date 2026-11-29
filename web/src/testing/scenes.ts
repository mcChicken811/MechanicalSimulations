/**
 * Scenes for drawing tests: every example in each drawing style, editing and running, with every
 * kind of selection, preview and overlay the app draws. Not part of the app.
 *
 * @module
 */
import type { InkStyle } from '../render/inkstyle';
import type { Scene, Selection, Vec, View } from '../render/render';
import { presets } from '../ui/presets';

export interface TestScene {
  name: string;
  scene: Scene;
  view: View;
}

const VIEW: View = { scale: 120, ox: 400, oy: 300 };
const INKS: (InkStyle | null)[] = [null, { style: 'blueprint', paper: '#1d4f8a' }, { style: 'sketch', paper: '#fbf8ef' }];

/** A scene of an example, as drawn: still, or running (turned, spinning, chips lit, wires stretched). */
function base(i: number, running: boolean, ink: InkStyle | null): Scene {
  const d = presets[i].build();
  const at = new Map(d.points.map((p) => [p.id, [p.x, p.y] as Vec]));
  const turn = running ? 0.7 : 0;
  return {
    design: d,
    pos: (id) => at.get(id) ?? [0, 0],
    selection: null,
    hover: null,
    preview: null,
    gearAngle: () => turn,
    motorAngle: () => -turn,
    spinAngle: () => 2 * turn,
    spinRate: () => (running ? 300 : 0),
    thrust: () => (running ? 4 : undefined),
    wireStretch: (id) => (running ? (id % 3 === 2 ? Infinity : 0.8) : NaN),
    chipStatus: (id) => (running ? (['running', 'crashed', 'loading'] as const)[id % 3] : 'idle'),
    heat: running ? { joints: new Map(d.points.map((p) => [p.id, 40 * (p.id % 4)])), meshes: new Map((d.meshes ?? []).map((m) => [m.id, 120])), racks: new Map((d.rackMeshes ?? []).map((m) => [m.id, 30])) } : null,
    grab: null,
    simulating: running,
    labels: true,
    ground: d.ground?.points ?? null,
    ink,
  };
}

/** The selections that can be made in a design: one of each kind it has. */
function selections(s: Scene): Selection[] {
  const d = s.design;
  const out: Selection[] = [];
  if (d.points[0]) out.push({ kind: 'point', id: d.points[0].id });
  if (d.links[0]) out.push({ kind: 'link', id: d.links[0].id });
  if (d.springs[0]) out.push({ kind: 'spring', id: d.springs[0].id });
  for (const g of d.gears) out.push({ kind: 'gear', id: g.id });
  for (const g of d.gears.filter((x) => x.motor?.lever)) out.push({ kind: 'lever', id: g.id });
  for (const g of d.gears.filter((x) => x.motor?.pid)) out.push({ kind: 'pid', id: g.id });
  for (const c of d.chips ?? []) out.push({ kind: 'chip', id: c.id });
  for (const w of d.wires ?? []) out.push({ kind: 'wire', id: w.id });
  return out;
}

/** A dimension on one part of each kind, where it is drawn by default or dragged away (and to the other side). */
function dimensions(s: Scene, dragged: boolean): NonNullable<Scene['design']['dimensions']> {
  const d = s.design;
  const out: NonNullable<Scene['design']['dimensions']> = [];
  if (d.points[0]) out.push({ kind: 'point', id: d.points[0].id, ...(dragged ? { dx: 0.4, dy: -0.3 } : {}) });
  for (const l of d.links.slice(0, 2)) out.push({ kind: 'link', id: l.id, ...(dragged ? { offset: -0.3 } : {}) });
  if (d.springs[0]) out.push({ kind: 'spring', id: d.springs[0].id, ...(dragged ? { offset: 0.02 } : {}) });
  for (const g of d.gears.slice(0, 2)) out.push({ kind: 'gear', id: g.id, ...(dragged ? { angle: 2.5, dist: g.radius * 2 } : {}) });
  out.push({ kind: 'link', id: 9999 }); // a part that is gone: not drawn
  return out;
}

/** What the editor adds on top: previews of each kind, a box, a ghost, a rail, arrows, forces, dimensions, the grid. */
function extras(s: Scene): Partial<Scene>[] {
  const kinds = ['bar', 'spring', 'gear', 'wheel', 'propeller', 'rack'] as const;
  const trail = { xs: Float64Array.from([0, 0.1, 0.2, 0.3]), ys: Float64Array.from([0, 0.05, 0.1, 0.05]), start: 1, n: 4 };
  const links = s.design.links;
  return [
    ...kinds.map((kind, k) => ({ preview: { from: [0, 0] as Vec, to: [0.5, 0.2] as Vec, kind, meshAt: k % 2 ? ([0.2, 0.1] as Vec) : null, side: (k % 2 ? 1 : -1) as 1 | -1 } })),
    { box: { from: [-1, -1], to: [1, 1] }, multi: { points: new Set(s.design.points.map((p) => p.id)), links: new Set(links.map((l) => l.id)), springs: new Set(), gears: new Set(s.design.gears.map((g) => g.id)) } },
    { ghost: { design: s.design, dx: 0.3, dy: 0.1 }, railPreview: { at: [0, 0], angle: 30, ends: [-0.2, 0.4] } },
    { railPreview: { at: [0.1, 0.1], angle: 90 }, grid: true, scaleBar: 'left', cursorLabel: { at: [100, 100], text: 'Bar' } },
    { trail, arrows: [{ from: [0, 0], to: [0.3, 0.3], color: '#f00' }], grab: { at: [0, 0], to: [0.4, 0.2], force: [3, 1] } },
    { forceArrows: { items: [{ at: [0, 0], F: [5, 2], label: 'joint' }, { at: [0.2, 0], F: [0, 0], M: 1.5, label: 'couple', color: '#00f' }, { at: [0.1, 0], F: [0, 0], M: -0.5, label: 'back' }], pxPerN: 10 } },
    { dimensionDigits: 2, groundSelected: { waypoint: 0 }, labels: false, design: { ...s.design, dimensions: dimensions(s, false) } },
    { dimensionDigits: 1, design: { ...s.design, dimensions: dimensions(s, true) } },
    { dimensionDigits: 3, scaleBar: 'none', beamShades: links.slice(0, 2).map((l) => ({ link: l.id, s: [0, 0.5, 1], f: [0, 0.5, 1], marker: 0.5 })), bends: links.slice(0, 2).map((l) => ({ link: l.id, s: [0, 0.5, 1], w: [0, 0.02, 0] })) },
    { clear: true, backdrop: null },
    { backdrop: (ctx) => ctx.fillRect(0, 0, 1, 1), overlay: (ctx) => ctx.fillRect(0, 0, 2, 2) },
  ];
}

/** Every example in every style, still and running, plain and with each selection, hover and extra. */
export function* testScenes(): Generator<TestScene> {
  for (let i = 0; i < presets.length; i++)
    for (const ink of INKS)
      for (const running of [false, true]) {
        const name = `${presets[i].name} · ${ink?.style ?? 'plain'} · ${running ? 'running' : 'editing'}`;
        const s = base(i, running, ink);
        yield { name, scene: s, view: VIEW };
        for (const sel of selections(s)) yield { name: `${name} · ${sel.kind} ${sel.id}`, scene: { ...s, selection: sel, hover: sel }, view: VIEW };
        // the extras on a third of the examples each (all of them on the first three), to keep the count down
        for (const [k, x] of extras(s).entries()) if ((k + i) % 3 === 0 || i < 3) yield { name: `${name} · extra ${k}`, scene: { ...s, ...x }, view: VIEW };
      }
}
