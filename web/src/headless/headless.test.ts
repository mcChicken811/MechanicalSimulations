import { describe, expect, it } from 'vitest';
import { ChipBank } from '../mechanics/chips/ChipBank';
import { buildPackage, packPackage, type PackageSettings } from '../mechanics/run/package';
import { RunCore } from '../mechanics/run/RunCore';
import { defaultFriction } from '../mechanics/simulate';
import { FakeRuntime } from '../programs/FakeRuntime';
import { swingUpPendulum } from '../ui/presets';
import { EngineServer, OP, serveFrames } from './EngineServer';

const SETTINGS: PackageSettings = { gravity: 9.81, damping: 0, friction: defaultFriction(), integrator: 'rk4', step: 0.001, tolerance: 1e-6 };
const torques = (t: number) => Math.sin(7 * t); // the commands both runs give

/** A frame: u32 length, u8 op or status, payload. */
function frame(op: number, payload: Uint8Array): Uint8Array {
  const f = new Uint8Array(5 + payload.length);
  new DataView(f.buffer).setUint32(0, 1 + payload.length, true);
  f[4] = op;
  f.set(payload, 5);
  return f;
}

describe('the training engine', () => {
  it('runs an episode exactly as the app runs the same commands on the chip', async () => {
    const design = swingUpPendulum();
    const server = new EngineServer();
    const info = await server.open({ package: packPackage(buildPackage(design, SETTINGS)), chip: 0, envs: 2, probes: [{ kind: 'quantity', body: { kind: 'link', id: 0 }, quantity: 'angle' }, { kind: 'time' }] });
    expect(info).toMatchObject({ readSize: 9, writeSize: 1, probeSize: 2, step: 0.001, period: 0.02, writes: ['motor_g1/command'] });
    expect(info.reads.slice(3, 5)).toEqual([{ topic: 'bar_1/state', field: 'x' }, { topic: 'bar_1/state', field: 'y' }]);
    const reset = new Uint8Array(4 + 4);
    new DataView(reset.buffer).setUint32(0, 1, true); // one environment: 0
    let block = new Float64Array((await server.handle(OP.RESET, reset)).slice().buffer);
    expect(block[0]).toBe(0);
    expect(block[2 + 5]).toBeCloseTo(-Math.PI / 2, 12); // hanging: the bar's angle
    for (let k = 0; k < 50; k++) {
      const t = k * 0.02;
      const all = new Float64Array([torques(t), 0]);
      block = new Float64Array((await server.handle(OP.STEP, new Uint8Array(all.buffer))).slice().buffer);
    }
    const size = 2 + 9 + 2;
    expect(block[0]).toBeCloseTo(1, 12);
    // the app's way: the same design, its chip given the same commands by a program
    const core = RunCore.derive(design, SETTINGS);
    const bank = new ChipBank(design, core.sim, new FakeRuntime(new Map([[0, (input) => [torques(Math.round(input.t / 0.02) * 0.02)]]])), new Map([[0, FakeRuntime.program()]]));
    while (core.sim.t < 1 - 1e-9) {
      bank.before(core.sim, 0.001);
      core.sim.step(0.001);
    }
    const state = server.state(0);
    expect(state.q).toEqual([...core.sim.q]);
    expect(state.qd).toEqual([...core.sim.qd]);
    expect(block[2 + 9]).toBe(block[2 + 5]); // the angle probe and the chip's reading of the bar's angle, at the same tick
    expect(block[2 + 10]).toBe(block[0]); // the time probe
    expect(block.length).toBe(2 * size);
  });

  it('answers over frames, and refuses a package the physics no longer matches', async () => {
    const pkg = buildPackage(swingUpPendulum(), SETTINGS);
    const bad = { ...pkg, design: { ...pkg.design, links: pkg.design.links.map((l) => ({ ...l, mass: 9 })) } };
    bad.fingerprint = (await import('../mechanics/run/package')).fingerprintOf(bad); // a consistent file, from other physics
    const enc = new TextEncoder();
    const requests = [
      frame(OP.OPEN, enc.encode(JSON.stringify({ package: 'nowhere.llpkg', chip: 0, envs: 1 }))),
      frame(OP.CLOSE, new Uint8Array(0)),
    ];
    const replies: Uint8Array[] = [];
    await serveFrames(
      (async function* () {
        yield requests[0].subarray(0, 3); // split across chunks
        yield requests[0].subarray(3);
        yield requests[1];
      })(),
      (b) => replies.push(b),
    );
    expect(replies.map((r) => r[4])).toEqual([1, 0]); // an error (no such file), then closed
    const server = new EngineServer();
    await expect(server.open({ package: packPackage(bad), chip: 0, envs: 1 })).rejects.toThrow('different version of the physics');
  });
});
