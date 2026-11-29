import { describe, expect, it } from 'vitest';
import { normaliseDesign } from '../../app/DesignDocument';
import { deriveEquations } from '../derive';
import { extractParts, pasteParts } from '../fragment';
import { breakBars } from '../fracture';
import { cloneDesign, type Design, wireName } from '../model';
import { NumericSystem, Simulator } from '../simulate';
import { anchorAt, anchorOn, drawnPose, offsetOn, type Pose } from './anchors';
import { WireMonitor } from './WireMonitor';
import { pruneChips } from './wiring';

/** A pendulum (bar 0 from a fixed pivot to a free joint), a geared motor on the ground, and a chip on the bar. */
const rig = (): Design => ({
  points: [
    { id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 },
    { id: 1, x: 1, y: 0, kind: 'free', mass: 0.5 },
    { id: 2, x: 3, y: 0, kind: 'fixed', mass: 0 },
  ],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }],
  springs: [],
  gears: [{ id: 0, center: 2, radius: 0.2, teeth: 13, mass: 0.5, locked: false, motor: { torque: 2, noLoadRpm: 60, mounted: true } }],
  meshes: [],
  rackMeshes: [],
  joins: [],
  chips: [{ id: 0, on: { kind: 'link', id: 0 }, at: [0.8, 0.05], rateHz: 100, program: null }],
  wires: [
    { id: 0, chip: 0, to: { kind: 'motor', gear: 0 }, length: 5 },
    { id: 1, chip: 0, to: { kind: 'sensor', body: { kind: 'point', id: 1 }, at: [0, 0] }, length: 5 },
  ],
});

describe('anchors', () => {
  it('places a point on a bar, a turning gear, a housing and the ground, and finds it again', () => {
    const d = rig();
    const pose: Pose = { x: (id) => [0, 0, 3][id] ?? 0, y: (id) => [0, -1, 0][id] ?? 0, gearAngle: () => Math.PI / 2, motorAngle: () => Math.PI };
    // the bar now hangs straight down: 0.8 along it, 0.05 to its left (towards +x)
    const onBar = anchorAt(anchorOn(d, { kind: 'link', id: 0 }, [0.8, 0.05])!, pose);
    expect(onBar[0]).toBeCloseTo(0.05, 12);
    expect(onBar[1]).toBeCloseTo(-0.8, 12);
    expect(offsetOn(d, { kind: 'link', id: 0 }, onBar, pose)).toEqual([expect.closeTo(0.8, 12), expect.closeTo(0.05, 12)]);
    // a quarter turn of the gear carries (0.1, 0) to (0, 0.1) about its centre; the housing's half turn to (−0.1, 0)
    expect(anchorAt(anchorOn(d, { kind: 'gear', id: 0 }, [0.1, 0])!, pose)).toEqual([expect.closeTo(3, 12), expect.closeTo(0.1, 12)]);
    expect(anchorAt(anchorOn(d, { kind: 'motor', id: 0 }, [0.1, 0])!, pose)).toEqual([expect.closeTo(2.9, 12), expect.closeTo(0, 12)]);
    expect(anchorAt(anchorOn(d, null, [4, 5])!, pose)).toEqual([4, 5]);
    expect(anchorOn(d, { kind: 'link', id: 9 }, [0, 0])).toBeNull();
  });
});

describe('wires', () => {
  it('snap once the motion stretches them past their length, and stay snapped', () => {
    // a free mass falling from 0.5 m beside a chip on the ground, on a 1 m wire: apart by 1 m after about 0.39 s
    const d: Design = {
      points: [{ id: 0, x: 0.5, y: 0, kind: 'free', mass: 1 }],
      links: [], springs: [], gears: [], meshes: [], rackMeshes: [], joins: [],
      chips: [{ id: 0, on: null, at: [0, 0], rateHz: 100, program: null }],
      wires: [{ id: 0, chip: 0, to: { kind: 'sensor', body: { kind: 'point', id: 0 }, at: [0, 0] }, length: 1 }],
    };
    const sim = new Simulator(new NumericSystem(deriveEquations(d, { gravity: 9.81 })));
    const wires = new WireMonitor(d, sim);
    let snappedAt = -1;
    for (let k = 0; k < 600; k++) {
      sim.step(0.001);
      if (wires.check().length) snappedAt = sim.t;
      if (snappedAt < 0) expect(wires.stretch(0)).toBeLessThanOrEqual(1);
    }
    const expected = Math.sqrt((2 * Math.sqrt(1 - 0.25)) / 9.81); // ½ g t² = √(1 − 0.5²)
    expect(snappedAt).toBeCloseTo(expected, 2);
    expect(wires.stretch(0)).toBe(Infinity);
    // a new simulator (a rebuild) keeps it snapped
    wires.rebind(d, new Simulator(new NumericSystem(deriveEquations(d, { gravity: 9.81 }))));
    expect(wires.check()).toEqual([]);
    expect(wires.snapped.has(0)).toBe(true);
  });

  it('are named by what they reach, distinct per chip', () => {
    const d = rig();
    expect(d.wires!.map((w) => wireName(d, w))).toEqual(['motor_g1', 'joint_b']);
    d.wires!.push({ id: 2, chip: 0, to: { kind: 'sensor', body: { kind: 'point', id: 1 }, at: [0, 0] }, length: 5 });
    expect(wireName(d, d.wires![2])).toBe('joint_b_2');
    d.wires![2].name = 'tip';
    expect(wireName(d, d.wires![2])).toBe('tip');
  });
});

describe('keeping chips consistent', () => {
  it('drops chips on bodies that are gone, wires to parts that are gone, and keeps one driver per motor', () => {
    const d = rig();
    d.gears[0].motor!.pid = { kp: 1, ki: 0, kd: 0, offset: 0, sensor: null, color: '#000' };
    expect(pruneChips(d)).toBe(true);
    expect(d.wires!.map((w) => w.id)).toEqual([1]); // a motor with a PID controller is driven through it
    d.links = [];
    pruneChips(d);
    expect(d.chips).toEqual([]);
    expect(d.wires).toEqual([]);
  });

  it('normalises a saved design: chips and wires made whole, a lever on a chip-driven motor dropped', () => {
    const d = rig() as unknown as Record<string, unknown>;
    (d.gears as Design['gears'])[0].motor!.lever = { color: '#f00', scale: 1, position: 0.5 };
    (d.chips as unknown[]).push({ id: 5, at: 'nowhere' });
    (d.wires as unknown[]).push({ id: 7, chip: 0, to: { kind: 'sensor', body: { kind: 'point', id: 42 }, at: [0, 0] }, length: 0 });
    const n = normaliseDesign(d)!;
    expect(n.chips!.map((c) => c.id)).toEqual([0]);
    expect(n.wires!.map((w) => w.id)).toEqual([0, 1]);
    expect(n.gears[0].motor!.lever).toBeUndefined();
    expect(normaliseDesign({ points: [], links: [] })!.chips).toEqual([]);
  });

  it('copies a chip with its body, and its wires whose ends are copied too', () => {
    const d = rig();
    const frag = extractParts(d, { points: new Set([0, 1]), links: new Set([0]), springs: new Set(), gears: new Set() });
    expect(frag.chips).toHaveLength(1);
    expect(frag.wires!.map((w) => w.to.kind)).toEqual(['sensor']); // the motor stayed behind
    pasteParts(d, frag, 0, 2);
    const [chip, wire] = [d.chips![1], d.wires![2]];
    expect(chip).toMatchObject({ id: 1, on: { kind: 'link', id: 1 } });
    expect(wire).toMatchObject({ id: 2, chip: 1, to: { kind: 'sensor', body: { kind: 'point', id: 4 } } });
    expect(cloneDesign(d)).toEqual(d);
  });

  it('moves a chip and a sensor end on a broken bar to the piece they sit on', () => {
    const d = rig();
    d.wires!.push({ id: 2, chip: 0, to: { kind: 'sensor', body: { kind: 'link', id: 0 }, at: [0.3, 0] }, length: 5 });
    const { design } = breakBars(d, [{ link: 0, u: [0.5] }]);
    expect(design.chips![0].on).toEqual({ kind: 'link', id: 1 }); // 0.8 m along: the second piece
    expect(design.chips![0].at).toEqual([expect.closeTo(0.3, 12), 0.05]);
    expect(design.wires![2].to).toMatchObject({ body: { kind: 'link', id: 0 }, at: [0.3, 0] }); // 0.3 m along: the first
    const pose = drawnPose(design);
    expect(anchorAt(anchorOn(design, design.chips![0].on, design.chips![0].at)!, pose)).toEqual([expect.closeTo(0.8, 12), expect.closeTo(0.05, 12)]);
  });

  it('a chip-driven motor starts at no torque, its falloff set by its full torque, as a lever is', () => {
    const der = deriveEquations(rig(), { gravity: 9.81 });
    const p = (sym: string) => der.params.find((x) => x.sym === sym)!.value;
    expect(p('tau0')).toBe(0);
    expect(p('bm0')).toBeCloseTo(2 / ((60 * 2 * Math.PI) / 60), 12);
  });
});
