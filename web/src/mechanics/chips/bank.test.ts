import { describe, expect, it } from 'vitest';
import { FakeRuntime, type FakeProgram } from '../../programs/FakeRuntime';
import { deriveEquations } from '../derive';
import type { Design } from '../model';
import { RunCore } from '../run/RunCore';
import { defaultFriction } from '../simulate';
import { ChipBank, type ChipEvent } from './ChipBank';
import { manifestOf, MANIFEST_VERSION } from './topics';

const G = 9.81;
const H = 0.001;

/** A pendulum from a fixed pivot; a free gear on a ground axle with a 2 N·m motor; a chip on the ground wired to both. */
const rig = (): Design => ({
  points: [
    { id: 0, x: 0, y: 0, kind: 'fixed', mass: 0 },
    { id: 1, x: 1, y: 0, kind: 'free', mass: 0.5 },
    { id: 2, x: 3, y: 0, kind: 'fixed', mass: 0 },
  ],
  links: [{ id: 0, a: 0, b: 1, mass: 1 }],
  springs: [],
  gears: [{ id: 0, center: 2, radius: 0.2, teeth: 13, mass: 0.5, locked: false, motor: { torque: 2, noLoadRpm: 0, mounted: true } }],
  meshes: [],
  rackMeshes: [],
  joins: [],
  chips: [{ id: 0, on: null, at: [2, 0], rateHz: 100, program: null }],
  wires: [
    { id: 0, chip: 0, to: { kind: 'motor', gear: 0 }, length: 5 },
    { id: 1, chip: 0, to: { kind: 'sensor', body: { kind: 'link', id: 0 }, at: [0.5, 0] }, length: 5 },
  ],
});

const core = (d: Design) => RunCore.derive(d, { gravity: G, damping: 0, friction: defaultFriction() });

/** Step a run through its gate, waiting whenever it says so, as the session does. */
async function run(c: RunCore, bank: ChipBank, steps: number) {
  for (let i = 0; i < steps; i++) {
    let open = bank.before(c.sim, H);
    while (open !== true) {
      await open;
      open = bank.before(c.sim, H);
    }
    c.sim.step(H);
  }
}

const bankFor = (c: RunCore, f: FakeProgram, answer: 'at once' | 'by promise' = 'at once') => {
  const rt = new FakeRuntime(new Map([[0, f]]), answer);
  return { rt, bank: new ChipBank(c.design, c.sim, rt, new Map([[0, FakeRuntime.program()]])) };
};

const torque = (c: RunCore) => c.sim.sys.params[c.derivation.params.findIndex((p) => p.sym === 'tau0')];

describe('the manifest', () => {
  it('lists each wire’s topics in wire order, with fixed fields', () => {
    const m = manifestOf(rig(), rig().chips![0]);
    expect(m).toMatchObject({ version: MANIFEST_VERSION, chip: 0, namespace: '/chip_c1', rateHz: 100 });
    expect(m.topics.map((t) => [t.name, t.type, t.dir, t.fields.join(',')])).toEqual([
      ['motor_g1/command', 'std_msgs/Float64', 'out', 'data'],
      ['motor_g1/state', 'sensor_msgs/JointState', 'in', 'position,velocity,effort'],
      ['bar_1/state', 'linkage_msgs/BodyState', 'in', 'x,y,theta,vx,vy,omega'],
    ]);
  });
});

describe('a run with chips', () => {
  it('ticks at the chip’s rate, holding each command until the next, clamped to the motor’s torque', async () => {
    const c = core(rig());
    const { rt, bank } = bankFor(c, (input) => [input.t < 0.0455 ? 25 * input.t : 5]);
    await run(c, bank, 45);
    expect(rt.ticks.map((t) => +t.toFixed(6))).toEqual([0, 0.01, 0.02, 0.03, 0.04]);
    expect(torque(c)).toBeCloseTo(1, 12); // the command at t = 0.04, held
    await run(c, bank, 20);
    expect(torque(c)).toBe(2); // 5 N·m asked, 2 N·m the most this motor gives
    expect(bank.status(0)).toBe('running');
  });

  it('gives each chip the keys pressed and released since its last tick, once, in order', async () => {
    const c = core(rig());
    const seen: string[][] = [];
    const { bank } = bankFor(c, (input) => {
      seen.push((input.keys ?? []).map((k) => `${k.key}${k.down ? '↓' : '↑'}`));
    });
    await run(c, bank, 15); // (ticks at 0 and 10 ms)
    bank.key({ key: 'a', code: 'KeyA', down: true });
    bank.key({ key: 'a', code: 'KeyA', down: false });
    await run(c, bank, 20); // (ticks at 20 and 30 ms)
    expect(seen).toEqual([[], [], ['a↓', 'a↑'], []]);
  });

  it('reads the parts’ states and the motor’s, as the simulator has them', async () => {
    const c = core(rig());
    let seen: Float64Array[] = [];
    const { bank } = bankFor(c, (input) => {
      seen = input.read.map((r) => Float64Array.from(r));
      return [1];
    });
    await run(c, bank, 300);
    expect(bank.before(c.sim, H)).toBe(true); // the tick at t = 0.3, on the state there
    const s = c.sim;
    const [motor, bar] = seen;
    const pos = s.jointPositions();
    const [a, b] = [pos.get(0)!, pos.get(1)!];
    expect(bar[0]).toBeCloseTo((a[0] + b[0]) / 2, 12);
    expect(bar[1]).toBeCloseTo((a[1] + b[1]) / 2, 12);
    expect(bar[2]).toBeCloseTo(Math.atan2(b[1] - a[1], b[0] - a[0]), 12);
    expect(motor[2]).toBe(1); // the torque it was told to give (no falloff: constant torque)
    expect(motor[1]).toBeCloseTo(s.qd[c.derivation.motors[0].terms[0].coord], 12);
  });

  it('gives the same run twice, and the same whether the runtime answers at once or by promise', async () => {
    const program: FakeProgram = (input) => [Math.sin(20 * input.t) * 1.5 - input.read[1][2]];
    const runs: Float64Array[] = [];
    for (const answer of ['at once', 'at once', 'by promise'] as const) {
      const c = core(rig());
      await run(c, bankFor(c, program, answer).bank, 500);
      runs.push(Float64Array.from([...c.sim.q, ...c.sim.qd]));
    }
    expect([...runs[1]]).toEqual([...runs[0]]);
    expect([...runs[2]]).toEqual([...runs[0]]);
  });

  it('cuts a motor off when its wire snaps, and tells the chip at its next tick', async () => {
    const d = rig();
    d.wires![0].length = 0.5; // the motor is 1 m from the chip: it snaps at once
    const c = core(d);
    const snapped: string[][] = [];
    const { bank } = bankFor(c, (input) => {
      if (input.snapped.length) snapped.push([...input.snapped]);
      return [2];
    });
    const events: ChipEvent[] = [];
    bank.on((e) => events.push(e));
    await run(c, bank, 30);
    expect(torque(c)).toBe(0);
    expect(snapped).toEqual([['motor_g1']]);
    expect(events.filter((e) => e.kind === 'wire-snapped')).toEqual([{ kind: 'wire-snapped', wires: [0] }]);
  });

  it('cuts off what a program drives when it stops with an error', async () => {
    const c = core(rig());
    const { bank } = bankFor(c, (input) => {
      if (input.t > 0.025) throw new Error('division by zero');
      return [1.5];
    });
    const events: ChipEvent[] = [];
    bank.on((e) => events.push(e));
    await run(c, bank, 25);
    expect(torque(c)).toBe(1.5);
    await run(c, bank, 20);
    expect(torque(c)).toBe(0);
    expect(bank.status(0)).toBe('crashed');
    expect(events.find((e) => e.kind === 'error')).toEqual({ kind: 'error', error: { chip: 0, message: 'division by zero', traceback: '' } });
  });

  it('carries on into a rebuilt simulator, and starts over on restart', async () => {
    const c = core(rig());
    const { rt, bank } = bankFor(c, (input) => [input.t]);
    await run(c, bank, 25);
    c.rebuild(deriveEquations(c.design, { gravity: G }));
    bank.rebind(c.design, c.sim);
    await run(c, bank, 20);
    expect(rt.ticks.map((t) => +t.toFixed(6))).toEqual([0, 0.01, 0.02, 0.03, 0.04]);
    c.reset();
    await bank.restart(c.design, c.sim);
    await run(c, bank, 1);
    expect(rt.ticks).toEqual([0]);
  });
});

describe('a run’s setup', () => {
  it('starts over exactly, and runs with parameters varied', () => {
    const c = core(rig());
    for (let i = 0; i < 400; i++) c.sim.step(H);
    const first = [...c.sim.q];
    c.reset();
    for (let i = 0; i < 400; i++) c.sim.step(H);
    expect([...c.sim.q]).toEqual(first);
    c.reset({ g: 0 }); // no gravity this time: the pendulum stays where it is drawn
    for (let i = 0; i < 400; i++) c.sim.step(H);
    expect(c.sim.q[0]).toBeCloseTo(0, 12);
    c.reset();
    expect(c.derivation.params.find((p) => p.sym === 'g')!.value).toBe(G);
  });
});
