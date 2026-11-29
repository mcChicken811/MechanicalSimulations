/**
 * Check in browser: run a policy in the app, on its package's design, from a recorded episode's
 * start (its state and varied parameters), and measure how far the two runs part. With the Node
 * engine the physics is the same, so what differs is the policy's arithmetic (trained in float32,
 * run here in float64), magnified as a swinging mechanism amplifies small differences; a C++ engine
 * that differed would show here too.
 *
 * @module
 */
import { ChipBank } from '../mechanics/chips/ChipBank';
import type { RecordedEpisode } from '../mechanics/run/episode';
import type { MechanismPackage } from '../mechanics/run/package';
import { RunCore } from '../mechanics/run/RunCore';
import { PolicyRuntime } from '../programs/PolicyRuntime';

/** How far a run in the app parted from a recorded one. */
export interface CheckResult {
  /** Frames compared. */
  frames: number;
  /** The largest difference of any coordinate at any frame (m or rad), and when (s from the start). */
  largest: number;
  at: number;
  /** The difference at the last frame. */
  last: number;
}

/** Run the policy (its .json and .npz) on the episode's chip from its start; compare at every recorded frame. */
export async function checkEpisode(pkg: MechanismPackage, ep: RecordedEpisode, chip: number, policyJson: Uint8Array, policyNpz: Uint8Array): Promise<CheckResult> {
  const core = RunCore.derive(pkg.design, pkg.settings);
  core.reset(ep.meta.params);
  const sim = core.sim;
  const f0 = ep.frames[0];
  if (f0.q.length !== sim.q.length) throw new Error(`the episode has ${f0.q.length} coordinates, the design ${sim.q.length}`);
  sim.q.set(f0.q);
  sim.qd.set(f0.qd);
  sim.t = f0.t;
  sim.integrator = pkg.settings.integrator;
  sim.tolerance = pkg.settings.tolerance;
  const program = { source: '', attachments: [{ name: 'policy.json', data: policyJson }, { name: 'policy.npz', data: policyNpz }] };
  const bank = new ChipBank(pkg.design, sim, new PolicyRuntime(), new Map([[chip, program]]));
  const h = pkg.settings.step;
  const res: CheckResult = { frames: 0, largest: 0, at: 0, last: 0 };
  for (const f of ep.frames) {
    while (sim.t < f.t - h / 2) {
      const open = bank.before(sim, h);
      if (open !== true) await open; // the policy loading, before its first tick
      else if (!sim.step(h)) throw new Error(`the run in the app could not go on past ${(sim.t - f0.t).toFixed(2)} s`);
    }
    let d = 0;
    for (let k = 0; k < sim.q.length; k++) d = Math.max(d, Math.abs(sim.q[k] - f.q[k]));
    res.frames++;
    res.last = d;
    if (d > res.largest) [res.largest, res.at] = [d, f.t - f0.t];
  }
  return res;
}
