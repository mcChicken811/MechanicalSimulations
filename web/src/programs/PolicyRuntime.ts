/**
 * Chips whose programs are trained policies: at each tick, the policy's observations are taken
 * from the chip's readings and its commands given, synchronously. (Policies run here, in
 * TypeScript, rather than in Python as the plan first had it: the NumPy form is a few dense layers,
 * and evaluating them here needs no interpreter, no download and no waiting.)
 *
 * @module
 */
import type { ChipRuntime, CompiledProgram, TickInputs, TickResult } from '../mechanics/chips/runtime';
import type { ChipManifest } from '../mechanics/chips/topics';
import { PolicyNetwork } from './PolicyNetwork';

/** A policy plugged into a chip. */
interface Plugged {
  net: PolicyNetwork;
  obsAt: [number, number][];
  writeAt: number[];
  writeSize: number;
  obs: Float64Array;
  act: Float64Array;
}

/** The policy and NumPy files of a compiled policy program. */
export function policyFiles(p: CompiledProgram): { json: Uint8Array; npz: Uint8Array } {
  const json = p.attachments.find((a) => a.name.endsWith('.json'));
  const npz = p.attachments.find((a) => a.name.endsWith('.npz'));
  if (!json || !npz) throw new Error('a policy program needs its policy.json and its .npz');
  return { json: json.data, npz: npz.data };
}

/** Runs chips' policies. */
export class PolicyRuntime implements ChipRuntime {
  private plugged = new Map<number, Plugged>();

  async load(chips: readonly { manifest: ChipManifest; program: CompiledProgram }[]) {
    this.plugged.clear();
    for (const { manifest, program } of chips) {
      const { json, npz } = policyFiles(program);
      const net = await PolicyNetwork.read(json, npz);
      const { obs, actions } = net.bind(manifest);
      this.plugged.set(manifest.chip, { net, obsAt: obs, writeAt: actions, writeSize: manifest.topics.filter((t) => t.dir === 'out').length, obs: new Float64Array(obs.length), act: new Float64Array(actions.length) });
    }
  }

  tick(inputs: ReadonlyMap<number, TickInputs>): TickResult {
    const res: TickResult = { outputs: new Map(), logs: [], errors: [] };
    for (const [chip, input] of inputs) {
      const p = this.plugged.get(chip);
      if (!p) continue;
      for (let i = 0; i < p.obsAt.length; i++) {
        const v = input.read[p.obsAt[i][0]][p.obsAt[i][1]];
        p.obs[i] = Number.isNaN(v) ? 0 : v; // a snapped sensor wire reads 0, as in training
      }
      p.net.act(p.obs, p.act);
      const write = new Float64Array(p.writeSize).fill(NaN);
      for (let i = 0; i < p.writeAt.length; i++) write[p.writeAt[i]] = p.act[i];
      res.outputs.set(chip, { write });
    }
    return res;
  }

  reset() {}

  dispose() {
    this.plugged.clear();
  }
}
