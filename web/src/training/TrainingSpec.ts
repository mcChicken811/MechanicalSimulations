/**
 * The training spec as the app writes it (python/linkage_lab/spec.py reads it): what a policy
 * observes and commands on a chip, the reward and endings as expression trees, the episodes, the
 * variation, the algorithm and network. Plus the templates the spec editor builds reward terms and
 * endings from, and a sensible spec to start from for a chip.
 *
 * @module
 */
import { readTopics, writeTopics, manifestOf } from '../mechanics/chips/topics';
import { type Design, type DSensor, gearLabel, linkLabel, pointLabel } from '../mechanics/model';

/** An expression: a number, or [operator, operands…] (see python/linkage_lab/reward.py). */
export type Expr = number | [string, ...unknown[]];

/** The spec, as JSON. */
export interface TrainingSpecJson {
  version: 1;
  chip: number;
  observations: { topic: string; fields: string[] }[];
  actions: { topic: string; low: number; high: number }[];
  reward: ({ weight: number; expr: Expr } | { weight: number; on: 'wire-snapped' | 'failed' })[];
  termination: ({ when: Expr } | { on: 'wire-snapped' | 'failed' })[];
  episode: { seconds: number; start?: { rates?: Record<string, [number, number]> } };
  randomise?: Record<string, [number, number]>;
  algorithm: { name: 'ppo' | 'sac'; steps: number; settings?: Record<string, number> };
  network: { layers: number[]; activation: 'tanh' | 'relu' };
  envs: number;
  seed: number;
  /** What simulates: the app's own TypeScript in Node (the default), or the C++ engine. */
  engine?: 'node' | 'cpp';
  record?: { episodes?: { every: number }; frameStride?: number; precision?: 'float32' | 'float64' };
  evaluation?: { every: number; episodes: number };
}

/** A part's name as the trainer reads it: "joint B", "bar 2", "rack 1", "gear g1", "wheel w1", "propeller P1". */
export function partName(d: Design, body: DSensor['body']): string {
  if (body.kind === 'point') return `joint ${pointLabel(body.id)}`;
  if (body.kind === 'link') return `${d.links.find((l) => l.id === body.id)?.rack ? 'rack' : 'bar'} ${linkLabel(body.id)}`;
  const g = d.gears.find((x) => x.id === body.id);
  return g?.propeller ? `propeller P${gearLabel(body.id)}` : g?.wheel ? `wheel w${gearLabel(body.id)}` : `gear g${gearLabel(body.id)}`;
}

/** Every part a reward can be about, with what can be measured on it. */
export function parts(d: Design): { name: string; quantities: string[] }[] {
  const out: { name: string; quantities: string[] }[] = [];
  for (const p of d.points) out.push({ name: partName(d, { kind: 'point', id: p.id }), quantities: ['x', 'y', 'vx', 'vy'] });
  for (const l of d.links) out.push({ name: partName(d, { kind: 'link', id: l.id }), quantities: ['x', 'y', 'angle', 'vx', 'vy', 'omega'] });
  for (const g of d.gears) out.push({ name: partName(d, { kind: 'gear', id: g.id }), quantities: g.propeller ? ['x', 'y', 'angle', 'vx', 'vy', 'omega', 'spin'] : ['x', 'y', 'angle', 'vx', 'vy', 'omega'] });
  return out;
}

/** How a value is shaped into a reward: as it is, squared, its distance from a target (or squared), or the cosine of its difference (for an angle). */
export type Shape = 'value' | 'square' | 'distance' | 'distance2' | 'cos';

/** A value shaped. */
export function shaped(v: Expr, shape: Shape, target: number): Expr {
  switch (shape) {
    case 'value':
      return v;
    case 'square':
      return ['square', v];
    case 'distance':
      return ['abs', ['sub', v, target]];
    case 'distance2':
      return ['square', ['sub', v, target]];
    case 'cos':
      return ['cos', ['sub', v, target]];
  }
}

/**
 * A spec to start from for a chip: it observes everything the chip reads, commands each of its
 * motors (to the motor's torque either way) and controllers, rewards the first reading it observes,
 * and trains PPO for 200,000 steps of 5 s episodes.
 */
export function defaultSpec(d: Design, chip: number): TrainingSpecJson {
  const c = d.chips?.find((x) => x.id === chip);
  const m = c ? manifestOf(d, c) : null;
  const reads = m ? readTopics(m) : [];
  const writes = m ? writeTopics(m) : [];
  // a motor's command: up to its torque either way; a controller's target: ±1 to start
  const range = (wire: number): [number, number] => {
    const to = d.wires?.find((x) => x.id === wire)?.to;
    if (to?.kind !== 'motor') return [-1, 1];
    const torque = Math.abs(d.gears.find((g) => g.id === to.gear)?.motor?.torque ?? 1);
    return [-torque, torque];
  };
  const first = reads[0];
  return {
    version: 1,
    chip,
    observations: reads.map((t) => ({ topic: t.name, fields: [...t.fields] })),
    actions: writes.map((t) => {
      const [low, high] = range(t.wire);
      return { topic: t.name, low, high };
    }),
    reward: first ? [{ weight: 1, expr: ['obs', first.name, first.fields[0]] }] : [],
    termination: [],
    episode: { seconds: 5 },
    algorithm: { name: 'ppo', steps: 200_000, settings: { learning_rate: 0.0003, gamma: 0.99, n_steps: 512, batch_size: 256 } },
    network: { layers: [64, 64], activation: 'tanh' },
    envs: 8,
    seed: 0,
    record: { episodes: { every: 0 }, frameStride: 1, precision: 'float32' },
    evaluation: { every: 20_000, episodes: 2 },
  };
}

/** What is wrong with a spec before it is sent (the trainer checks the rest); empty when nothing. */
export function specProblems(s: TrainingSpecJson): string[] {
  const out: string[] = [];
  if (!s.observations.some((o) => o.fields.length)) out.push('it observes nothing: tick at least one field');
  if (!s.actions.length) out.push('it commands nothing: tick at least one command');
  if (!s.reward.length) out.push('it has no reward: add a term');
  for (const a of s.actions) if (!(a.high > a.low)) out.push(`${a.topic}: its highest must be above its lowest`);
  if (!(s.episode.seconds > 0)) out.push('episodes must last more than 0 s');
  if (!s.network.layers.length || s.network.layers.some((n) => !(n >= 1))) out.push('the network needs layers of at least 1 unit');
  if (!(s.algorithm.steps >= 1) || !(s.envs >= 1)) out.push('steps and environments must be at least 1');
  return out;
}
