import { beforeEach, describe, expect, it } from 'vitest';
import type { Simulator } from '../mechanics/simulate';
import { toScreen, type Selection, type Vec } from '../render/render';
import { Follower, type FollowerApp, validBody } from './Follower';
import { JointTrail, type JointTrailApp } from './JointTrail';
import { Viewport, type ViewportApp } from './Viewport';

/** A bar 0 (joints 0, 1), a gear 5 with a motor on joint 0, a propeller 6, a chip on the bar, one on the ground. */
const design = () => ({
  points: [{ id: 0 }, { id: 1 }, { id: 2 }],
  links: [{ id: 0, a: 0, b: 1 }],
  springs: [{ id: 0, a: 0, b: 2 }],
  gears: [{ id: 5, center: 0, motor: {} }, { id: 6, center: 2, motor: {}, propeller: {} }, { id: 7, center: 2 }],
  chips: [{ id: 0, on: { kind: 'link', id: 0 } }, { id: 1, on: null }],
});

let pos: Record<number, Vec>;
let hits: (Selection | 'ground')[];
let said: string[];
let follower: Follower;
let viewport: Viewport;
let app: { doc: { design: ReturnType<typeof design>; drawing: number }; settings: { follow: boolean }; bg: boolean };

beforeEach(() => {
  pos = { 0: [0, 0], 1: [1, 0], 2: [3, 1] };
  hits = [];
  said = [];
  app = { doc: { design: design(), drawing: 1 }, settings: { follow: false }, bg: false };
  viewport = new Viewport({ session: { sim: { sys: { derivation: { joints: [{ id: 1, ground: false }] } } }, positions: new Map([[1, [1, 0]]]) } } as unknown as ViewportApp);
  Object.assign(viewport, { W: 1000, H: 600 });
  Object.assign(viewport.view, { scale: 100, ox: 400, oy: 300 });
  follower = new Follower({
    ...app,
    editingBackground: () => app.bg,
    locate: { allAt: () => hits, pos: (id: number) => pos[id], gearAngle: () => 0.5, motorAngle: () => -0.25 },
    messages: { notify: (t: string) => said.push(t) },
    session: {},
    viewport,
    changed: () => {},
  } as unknown as FollowerApp);
});

/** Bar 0 turned to `a` about joint 0, at x. */
const bar = (a: number, x = 0) => (pos = { ...pos, 0: [x, 0], 1: [x + Math.cos(a), Math.sin(a)] });

describe('what is followed', () => {
  it('picked on the drawing: the first body there; empty space, the whole mechanism; what is no body, still picking', () => {
    follower.startPick();
    hits = [{ kind: 'spring', id: 0 }];
    follower.pickAt([0, 0]);
    expect([follower.picking, app.settings.follow, said.length]).toEqual([true, false, 1]);
    hits = [{ kind: 'point', id: 0 }, { kind: 'link', id: 0 }, 'ground'];
    follower.pickAt([0, 0]);
    expect([follower.picking, app.settings.follow, follower.name, follower.key]).toEqual([false, true, 'bar 1', 'link:0']);
    hits = ['ground'];
    follower.startPick();
    follower.pickAt([0, 0]);
    expect([follower.target, follower.name, follower.key, app.settings.follow]).toEqual([null, 'the mechanism', '', true]);
    follower.startPick();
    follower.cancelPick();
    follower.startPick();
    follower.startPick(); // (again: as it was)
    expect(follower.picking).toBe(false);
  });

  it('the body a part is, or is on', () => {
    const of = (kind: string, id: number) => follower.bodyOf({ kind, id } as Selection);
    expect([of('link', 0), of('gear', 5), of('lever', 5), of('pid', 5), of('lever', 6), of('chip', 0)]).toEqual([{ kind: 'link', id: 0 }, { kind: 'gear', id: 5 }, { kind: 'motor', id: 5 }, { kind: 'motor', id: 5 }, { kind: 'gear', id: 6 }, { kind: 'link', id: 0 }]);
    expect([of('chip', 1), of('point', 0), of('spring', 0), of('wire', 0)]).toEqual([null, null, null, null]);
  });

  it('no longer once it is removed, or in another drawing; none that is not there', () => {
    const body = { kind: 'link', id: 0 } as const;
    follower.follow(body);
    expect([follower.follows(body), follower.follows({ kind: 'gear', id: 0 })]).toEqual([true, false]);
    follower.designChanged();
    expect(follower.target).toEqual(body);
    app.doc.design.links = [];
    follower.designChanged();
    expect(follower.target).toBeNull();
    follower.set({ kind: 'gear', id: 5 });
    app.doc.drawing = 2;
    follower.designChanged();
    expect(follower.target).toBeNull();
    for (const gone of [{ kind: 'link', id: 9 }, { kind: 'motor', id: 7 }, { kind: 'gear', id: 9 }] as const) {
      follower.set(gone);
      expect(follower.target).toBeNull();
    }
    follower.set({ kind: 'motor', id: 5 });
    follower.stop();
    expect([follower.key, app.settings.follow]).toEqual(['', false]);
  });

  it('in a project file: a body, or none', () => {
    expect(validBody({ kind: 'motor', id: 3, x: 1 })).toEqual({ kind: 'motor', id: 3 });
    for (const v of [null, undefined, 3, {}, { kind: 'point', id: 1 }, { kind: 'link', id: 1.5 }]) expect(validBody(v)).toBeNull();
  });
});

describe('following a body', () => {
  const ends = () => [pos[0], pos[1]].map((p) => toScreen(viewport.view, p));
  const direction = () => (([a, b]) => Math.atan2(b[1] - a[1], b[0] - a[0]))(ends());

  it('the view turns with it: it stays as it was on the screen, and comes to the middle of the free canvas', () => {
    bar(0.3);
    follower.follow({ kind: 'link', id: 0 });
    const was = direction();
    for (let k = 0; k < 200; k++) {
      bar(0.3 + k * 0.1, k * 0.05);
      follower.update(true);
      expect(Math.cos(direction() - was)).toBeCloseTo(1, 12);
    }
    const [a, b] = ends();
    expect([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2].map(Math.round)).toEqual(viewport.middle().map(Math.round));
    // paused: the view is the user's to pan
    viewport.view.ox += 60;
    follower.update(false);
    expect(Math.round(ends()[0][0] - a[0])).toBe(60);
    // another piece of it after it broke: not a jump of the view's, its turn as it was
    const turn = viewport.view.rot;
    pos[1] = [pos[0][0] + (pos[1][0] - pos[0][0]) / 2, pos[0][1] + (pos[1][1] - pos[0][1]) / 2];
    const kept = toScreen(viewport.view, pos[0]);
    follower.rebuilt();
    follower.update(false);
    expect(viewport.view.rot).toBeCloseTo(turn!, 12);
    toScreen(viewport.view, pos[0]).forEach((c, i) => expect(c).toBeCloseTo(kept[i], 9));
  });

  it('another body: the view goes on from the turn it has; none: it turns back upright; the run ended: at once, the body where it was', () => {
    bar(0);
    follower.follow({ kind: 'link', id: 0 });
    follower.update(true);
    bar(1);
    follower.update(true);
    expect(viewport.view.rot).toBeCloseTo(-1, 12);
    follower.follow({ kind: 'gear', id: 5 });
    follower.update(true);
    expect(viewport.view.rot).toBeCloseTo(-1, 12);
    const at = toScreen(viewport.view, pos[0]);
    follower.ended();
    expect(viewport.view.rot).toBe(0);
    toScreen(viewport.view, pos[0]).forEach((c, i) => expect(c).toBeCloseTo(at[i], 9));
    viewport.turnTo(1.2);
    follower.follow(null);
    for (let k = 0; k < 100; k++) follower.update(true);
    expect(viewport.view.rot).toBe(0);
    toScreen(viewport.view, [1, 0]).forEach((c, i) => expect(c).toBeCloseTo(viewport.middle()[i], 0)); // (the mechanism, as ever)
    follower.ended(); // (nothing followed: as it is)
    viewport.turnTo(1);
    app.bg = true; // the background's images are placed on an upright view
    follower.update(true);
    expect(viewport.view.rot).toBe(0);
  });

  it('its frame: as drawn, or as the simulator has it now', () => {
    bar(0.4);
    const sim = { jointPosition: (id: number) => (id === 0 ? [5, 6] : id === 1 ? [5, 7] : null), gearAngles: () => new Map([[5, 2]]), motorAngles: () => new Map([[5, 3]]) } as unknown as Simulator;
    expect(follower.frame()).toBeNull();
    const of = (kind: 'link' | 'gear' | 'motor', id: number, s?: Simulator) => (follower.follow({ kind, id }), follower.frame(s));
    expect(of('link', 0)!.turn).toBeCloseTo(0.4, 12);
    expect(of('link', 0, sim)).toEqual({ x: 5, y: 6, turn: Math.PI / 2 });
    expect([of('gear', 5), of('motor', 5)]).toEqual([{ x: 0, y: 0, turn: 0.5 }, { x: 0, y: 0, turn: -0.25 }]);
    expect([of('gear', 5, sim), of('motor', 5, sim)]).toEqual([{ x: 5, y: 6, turn: 2 }, { x: 5, y: 6, turn: 3 }]);
    expect(of('gear', 7, sim)).toEqual({ x: 3, y: 1, turn: 0.5 }); // (a joint the simulator has not: where it is drawn)
  });

  it('the view kept in a project: upright, the same point in its middle', () => {
    viewport.turnTo(0.8);
    const u = viewport.upright();
    viewport.turnTo(0);
    expect([u.scale, u.ox, u.oy].map((x) => +x.toFixed(6))).toEqual([viewport.view.scale, viewport.view.ox, viewport.view.oy].map((x) => +x.toFixed(6)));
  });
});

it('a joint’s path: in the world, or as the view that follows a body shows it, beginning again when that changes', () => {
  let [joint, frame, key]: [Vec, { x: number; y: number; turn: number } | null, string] = [[2, 0], null, ''];
  const sim = { jointPosition: () => joint, t: 0, sys: { pointIndex: new Map([[4, 0]]) } };
  const trail = new JointTrail({ follower: { frame: () => frame, get key() { return key; } }, selModel: { current: { kind: 'point', id: 4 } }, session: { sim }, viewport: { view: { scale: 100 } } } as unknown as JointTrailApp);
  const points = () => Array.from({ length: trail.path.n }, (_, i) => [trail.path.xs[i], trail.path.ys[i]].map((c) => +c.toFixed(6)));
  trail.update();
  expect(trail.drawn()).toBeNull(); // (one point)
  joint = [3, 1];
  trail.record(sim as unknown as Simulator);
  trail.update();
  expect([points(), trail.drawn()!.at]).toEqual([[[2, 0], [3, 1]], null]);
  // in a body turned a quarter at (3, 0): its own x is the world's y
  [frame, key] = [{ x: 3, y: 0, turn: Math.PI / 2 }, 'link:0'];
  trail.update();
  expect(points()).toEqual([[1, 0]]);
  [joint, frame] = [[5, 2], { x: 5, y: 0, turn: Math.PI / 2 }];
  trail.record(sim as unknown as Simulator);
  expect([points(), trail.drawn()!.at]).toEqual([[[1, 0], [2, 0]], frame]);
  // moving with the body: no path
  [joint, frame] = [[7, 2], { x: 7, y: 0, turn: Math.PI / 2 }];
  trail.record(sim as unknown as Simulator);
  expect(trail.path.n).toBe(2);
  frame = null; // (the body gone: its path cannot be placed)
  expect(trail.drawn()).toBeNull();
  key = '';
  trail.update();
  expect(points()).toEqual([[7, 2]]);
});
