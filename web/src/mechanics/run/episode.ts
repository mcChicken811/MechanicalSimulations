/**
 * Recorded episodes from training runs (`episodes/*.npz`, written by python/linkage_lab/recorder.py):
 * the app's own record of each frame (as History keeps it: t, q, q̇, q̈, loads, energies, the
 * constraint error) and what the agent saw, did and earned at each.
 *
 * @module
 */
import { readNpz } from '../io/npz';
import type { Loads } from '../simulate';

/** What an episode was. */
export interface EpisodeMeta {
  kind: 'train' | 'eval';
  number: number;
  /** The training step it was recorded at. */
  step: number;
  return: number;
  length: number;
  why: 'time' | 'ended' | 'failed' | string;
  /** The parameters it was varied to, and its initial rates, by symbol (absent in runs before they were recorded). */
  params?: Record<string, number>;
  rates?: Record<string, number>;
}

/** One recorded frame, as History records it. */
export interface RecordedFrame {
  t: number;
  q: Float64Array;
  qd: Float64Array;
  qdd: Float64Array;
  loads: Loads;
  e: number;
  w: number;
  wm: number;
  wa: number;
  phi: number;
}

/** A recorded episode. */
export interface RecordedEpisode {
  meta: EpisodeMeta;
  frames: RecordedFrame[];
  /** Per frame: the chip's readings, the command given at its tick (NaN at the last), the reward to the next frame (NaN at the last). */
  obs: Float64Array[];
  actions: Float64Array[];
  rewards: number[];
}

/** An episode from its `.npz` bytes. */
export async function readEpisode(bytes: Uint8Array): Promise<RecordedEpisode> {
  const { arrays, json } = await readNpz(bytes);
  const meta = json.get('meta') as EpisodeMeta | undefined;
  const loads = json.get('loads') as Loads[] | undefined;
  if (!meta || !loads) throw new Error('not a recorded episode');
  const get = (k: string) => {
    const a = arrays.get(k);
    if (!a) throw new Error(`recorded episode: ${k} is missing`);
    return a;
  };
  const rows = (k: string): Float64Array[] => {
    const a = get(k);
    const [n, m] = [a.shape[0], a.shape[1] ?? 1];
    return Array.from({ length: n }, (_, i) => Float64Array.from(a.data.subarray(i * m, (i + 1) * m)));
  };
  const flat = (k: string) => Array.from(get(k).data);
  const [t, q, qd, qdd, e, w, wm, wa, phi] = [flat('t'), rows('q'), rows('qd'), rows('qdd'), flat('e'), flat('w'), flat('wm'), flat('wa'), flat('phi')];
  const frames = t.map((ti, i): RecordedFrame => ({ t: ti, q: q[i], qd: qd[i], qdd: qdd[i], loads: loads[i], e: e[i], w: w[i], wm: wm[i], wa: wa[i], phi: phi[i] }));
  return { meta, frames, obs: rows('obs'), actions: rows('actions'), rewards: flat('rewards') };
}

/**
 * The state at time t into an episode (from its first frame), into q and qd: linear between the
 * recorded frames (for drawing between ticks); the frame index at or before t.
 */
export function stateAt(ep: RecordedEpisode, t: number, q: Float64Array, qd: Float64Array): number {
  const f = ep.frames;
  const t0 = f[0].t;
  const at = t0 + t;
  let i = 0;
  while (i + 1 < f.length && f[i + 1].t <= at) i++;
  const a = f[i];
  const b = f[Math.min(i + 1, f.length - 1)];
  const u = b.t > a.t ? Math.min(1, Math.max(0, (at - a.t) / (b.t - a.t))) : 0;
  for (let k = 0; k < q.length; k++) {
    q[k] = a.q[k] + u * (b.q[k] - a.q[k]);
    qd[k] = a.qd[k] + u * (b.qd[k] - a.qd[k]);
  }
  return i;
}
