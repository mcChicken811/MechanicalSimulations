/**
 * A trained policy's NumPy form (python/linkage_lab/policy.py), evaluated: observations normalised,
 * dense layers, the output squashed (clipped for PPO, tanh for SAC) and scaled to each command's
 * range. It reads its `policy.json` and `.npz`, and checks them against the chip it is put on: the
 * same topics and fields, in the chip's manifest.
 *
 * @module
 */
import type { ChipManifest } from '../mechanics/chips/topics';
import { readNpz } from '../mechanics/io/npz';

/** policy.json: what a policy observes and commands, and how it computes. */
export interface PolicyDoc {
  format: 'linkage-lab-policy';
  version: number;
  chip: number;
  manifestVersion: number;
  package: string;
  rateHz: number;
  observations: { topic: string; field: string }[];
  actions: { topic: string; low: number; high: number }[];
  algorithm: string;
  trainedSteps?: number;
  evalReturn?: number;
  network: { hidden: number; sizes: number[]; activation: 'tanh' | 'relu' };
  normalisation: { clip: number; epsilon: number };
  squash: 'clip' | 'tanh';
}

/** A dense layer: W (out × in, row-major) and b. */
interface Layer {
  w: Float64Array;
  b: Float64Array;
  inputs: number;
  outputs: number;
}

/** A policy, ready to evaluate. */
export class PolicyNetwork {
  private constructor(
    readonly doc: PolicyDoc,
    private readonly mean: Float64Array,
    private readonly scale: Float64Array,
    private readonly hidden: Layer[],
    private readonly out: Layer,
    private readonly buffers: [Float64Array, Float64Array],
  ) {}

  /** A policy from its policy.json and .npz bytes; throws saying what is wrong. */
  static async read(json: Uint8Array, npz: Uint8Array): Promise<PolicyNetwork> {
    const doc = JSON.parse(new TextDecoder().decode(json)) as PolicyDoc;
    if (doc.format !== 'linkage-lab-policy') throw new Error('not a Linkage Lab policy (its .json)');
    if (doc.version !== 1) throw new Error(`policy version ${doc.version}; this reads version 1`);
    const { arrays } = await readNpz(npz);
    const get = (k: string) => {
      const a = arrays.get(k);
      if (!a) throw new Error(`the policy's .npz has no ${k}`);
      return a;
    };
    const layer = (w: string, b: string): Layer => {
      const W = get(w);
      return { w: Float64Array.from(W.data), b: Float64Array.from(get(b).data), outputs: W.shape[0], inputs: W.shape[1] };
    };
    const hidden = Array.from({ length: doc.network.hidden }, (_, i) => layer(`w${i}`, `b${i}`));
    const out = layer('w_out', 'b_out');
    const mean = Float64Array.from(get('obs_mean').data);
    const v = get('obs_var').data;
    const scale = Float64Array.from(v, (x) => 1 / Math.sqrt(x + doc.normalisation.epsilon));
    if (mean.length !== doc.observations.length || (hidden[0]?.inputs ?? out.inputs) !== mean.length || out.outputs !== doc.actions.length) throw new Error('the policy’s arrays do not fit what it says it observes and commands');
    const widest = Math.max(mean.length, out.outputs, ...hidden.map((l) => l.outputs));
    return new PolicyNetwork(doc, mean, scale, hidden, out, [new Float64Array(widest), new Float64Array(widest)]);
  }

  /** Commands (in their units) for observations (the policy's fields, in order), into `out`. */
  act(obs: ArrayLike<number>, out: Float64Array) {
    let [x, y] = this.buffers;
    const { clip } = this.doc.normalisation;
    for (let i = 0; i < this.mean.length; i++) x[i] = Math.max(-clip, Math.min(clip, (obs[i] - this.mean[i]) * this.scale[i]));
    const relu = this.doc.network.activation === 'relu';
    for (const l of this.hidden) {
      for (let o = 0; o < l.outputs; o++) {
        let s = l.b[o];
        for (let i = 0; i < l.inputs; i++) s += l.w[o * l.inputs + i] * x[i];
        y[o] = relu ? Math.max(0, s) : Math.tanh(s);
      }
      [x, y] = [y, x];
    }
    const l = this.out;
    for (let o = 0; o < l.outputs; o++) {
      let s = l.b[o];
      for (let i = 0; i < l.inputs; i++) s += l.w[o * l.inputs + i] * x[i];
      const a = this.doc.squash === 'tanh' ? Math.tanh(s) : Math.max(-1, Math.min(1, s));
      const { low, high } = this.doc.actions[o];
      out[o] = low + (a + 1) * 0.5 * (high - low);
    }
  }

  /**
   * How it plugs into a chip: per observation, the chip's read topic and field index; per action,
   * the chip's write topic index. Throws saying what the chip lacks.
   */
  bind(m: ChipManifest): { obs: [number, number][]; actions: number[] } {
    const reads = m.topics.filter((t) => t.dir === 'in');
    const writes = m.topics.filter((t) => t.dir === 'out');
    const obs = this.doc.observations.map((o): [number, number] => {
      const k = reads.findIndex((t) => t.name === o.topic);
      const f = k >= 0 ? reads[k].fields.indexOf(o.field) : -1;
      if (f < 0) throw new Error(`chip C${m.chip + 1} reads no ${o.topic} ${o.field}, which this policy observes`);
      return [k, f];
    });
    const actions = this.doc.actions.map((a) => {
      const k = writes.findIndex((t) => t.name === a.topic);
      if (k < 0) throw new Error(`chip C${m.chip + 1} publishes no ${a.topic}, which this policy commands`);
      return k;
    });
    return { obs, actions };
  }
}
