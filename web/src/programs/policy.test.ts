import { describe, expect, it } from 'vitest';
import { ChipBank } from '../mechanics/chips/ChipBank';
import { manifestOf } from '../mechanics/chips/topics';
import { writeNpz } from '../mechanics/io/npz';
import type { RecordedEpisode } from '../mechanics/run/episode';
import { buildPackage, type PackageSettings } from '../mechanics/run/package';
import { RunCore } from '../mechanics/run/RunCore';
import { defaultFriction } from '../mechanics/simulate';
import { checkEpisode } from '../training/checkInBrowser';
import { swingUpPendulum } from '../ui/presets';
import { compileProgram, fromBase64, policyDoc, policyProgram, toBase64 } from './ChipProgram';
import { PolicyNetwork } from './PolicyNetwork';
import { PolicyRuntime } from './PolicyRuntime';

const SETTINGS: PackageSettings = { gravity: 9.81, damping: 0, friction: defaultFriction(), integrator: 'rk4', step: 0.001, tolerance: 1e-6 };
const enc = new TextEncoder();

/** A small policy on the swing-up chip: observes the bar's x, y, ω; commands the motor (±1 N·m). */
function policy(squash: 'clip' | 'tanh' = 'clip') {
  const doc = {
    format: 'linkage-lab-policy', version: 1, chip: 0, manifestVersion: 1, package: '', rateHz: 50, algorithm: 'ppo', trainedSteps: 1000, evalReturn: 5,
    observations: ['x', 'y', 'omega'].map((field) => ({ topic: 'bar_1/state', field })),
    actions: [{ topic: 'motor_g1/command', low: -1, high: 1 }],
    network: { hidden: 1, sizes: [2], activation: 'tanh' }, normalisation: { clip: 10, epsilon: 1e-8 }, squash,
  };
  const npz = writeNpz({
    obs_mean: new Float64Array([0, -0.2, 0]), obs_var: new Float64Array([0.04, 0.04, 4]),
    w0: { data: new Float64Array([1, 0, 0.5, 0, 2, -0.3]), shape: [2, 3] }, b0: new Float64Array([0.1, -0.1]),
    w_out: { data: new Float64Array([1.5, -2]), shape: [1, 2] }, b_out: new Float64Array([0.05]),
  });
  return { json: enc.encode(JSON.stringify(doc)), npz };
}

describe('policies', () => {
  it('evaluate their NumPy form: normalise, layers, squash, scale', async () => {
    const { json, npz } = policy();
    const net = await PolicyNetwork.read(json, npz);
    const obs = [0.1, -0.25, 1.5];
    const x = obs.map((v, i) => (v - [0, -0.2, 0][i]) / Math.sqrt([0.04, 0.04, 4][i] + 1e-8));
    const h = [Math.tanh(0.1 + x[0] + 0.5 * x[2]), Math.tanh(-0.1 + 2 * x[1] - 0.3 * x[2])];
    const want = Math.max(-1, Math.min(1, 0.05 + 1.5 * h[0] - 2 * h[1]));
    const out = new Float64Array(1);
    net.act(obs, out);
    expect(out[0]).toBeCloseTo(want, 14);
    const tanhNet = await PolicyNetwork.read(policy('tanh').json, npz);
    tanhNet.act(obs, out);
    expect(out[0]).toBeCloseTo(Math.tanh(0.05 + 1.5 * h[0] - 2 * h[1]), 14);
  });

  it('plug into a chip with the topics they observe and command, and say what a chip lacks', async () => {
    const d = swingUpPendulum();
    const net = await PolicyNetwork.read(policy().json, policy().npz);
    expect(net.bind(manifestOf(d, d.chips![0]))).toEqual({ obs: [[1, 0], [1, 1], [1, 5]], actions: [0] });
    d.wires = d.wires!.filter((w) => w.to.kind !== 'sensor');
    expect(() => net.bind(manifestOf(d, d.chips![0]))).toThrow('reads no bar_1/state x');
  });

  it('are kept on a chip as base64 attachments, and compiled back to bytes', () => {
    const { json, npz } = policy();
    expect(fromBase64(toBase64(npz))).toEqual(npz);
    const p = policyProgram('best', json, npz);
    expect(policyDoc(p)?.evalReturn).toBe(5);
    expect(compileProgram(p)!.attachments.map((a) => a.name)).toEqual(['best.json', 'best.npz']);
    expect(compileProgram({ kind: 'blocks', workspace: {} })).toBeNull(); // (until block programs compile)
  });

  it('drive the chip, and a run checked against its own record parts by nothing', async () => {
    const { json, npz } = policy();
    const design = swingUpPendulum();
    const core = RunCore.derive(design, SETTINGS);
    const bank = new ChipBank(design, core.sim, new PolicyRuntime(), new Map([[0, { source: '', attachments: [{ name: 'p.json', data: json }, { name: 'p.npz', data: npz }] }]]));
    const frames: RecordedEpisode['frames'] = [];
    const tau = core.derivation.params.findIndex((p) => p.sym === 'tau0');
    for (let k = 0; k <= 1000; k++) {
      if (k % 20 === 0) frames.push({ t: core.sim.t, q: core.sim.q.slice(), qd: core.sim.qd.slice(), qdd: new Float64Array(1), loads: { points: [], stops: [] }, e: 0, w: 0, wm: 0, wa: 0, phi: 0 });
      let open = bank.before(core.sim, 0.001);
      while (open !== true) {
        await open; // the policy loading: then ask the gate again, as the session does
        open = bank.before(core.sim, 0.001);
      }
      core.sim.step(0.001);
    }
    expect(bank.status(0)).toBe('running');
    expect(Math.abs(core.sim.sys.params[tau])).toBeGreaterThan(0); // the policy's command, given to the motor
    const ep: RecordedEpisode = { meta: { kind: 'eval', number: 0, step: 0, return: 0, length: 50, why: 'time' }, frames, obs: [], actions: [], rewards: [] };
    const r = await checkEpisode(buildPackage(design, SETTINGS), ep, 0, json, npz);
    expect(r).toEqual({ frames: 51, largest: 0, at: 0, last: 0 });
  });
});
