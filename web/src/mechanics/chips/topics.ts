/**
 * A chip's manifest: its topics, from its wires, in a fixed order with fixed fields, under its
 * namespace. It is the contract between the simulation and whatever drives the chip (a program,
 * or an agent in training): readings and commands are passed as numbers in this order. Versioned;
 * it changes only with a new version.
 *
 * @module
 */
import { chipLabel, type DChip, type Design, type DWire, wireName } from '../model';

/** The manifest format's version. */
export const MANIFEST_VERSION = 1;

/** The message types on a chip's topics. */
export type MessageType = 'std_msgs/Float64' | 'sensor_msgs/JointState' | 'linkage_msgs/PidState' | 'linkage_msgs/BodyState';

/** Every field of each message type, in order (SI units: m, rad, m/s, rad/s, N·m). */
export const MESSAGE_FIELDS: Record<MessageType, readonly string[]> = {
  'std_msgs/Float64': ['data'],
  'sensor_msgs/JointState': ['position', 'velocity', 'effort'],
  'linkage_msgs/PidState': ['measurement', 'target', 'error', 'output'],
  'linkage_msgs/BodyState': ['x', 'y', 'theta', 'vx', 'vy', 'omega', 'spin'],
};

/**
 * A topic: its name under the chip's namespace, its type, whether the chip reads it ('in') or
 * publishes it ('out'), its wire, and the fields it carries, in order (a part's state carries only
 * what applies: a joint has no angle; only a propeller spins).
 */
export interface Topic {
  name: string;
  type: MessageType;
  dir: 'in' | 'out';
  wire: number;
  fields: string[];
}

/** What drives a chip can use: its topics, in order. */
export interface ChipManifest {
  version: typeof MANIFEST_VERSION;
  chip: number;
  /** `/chip_c1`. */
  namespace: string;
  /** How often its program runs (Hz). */
  rateHz: number;
  topics: Topic[];
}

/** The fields of a sensed part's state: a joint's position and velocity; a body's angle and turn rate too; a propeller's spin too. */
export function bodyFields(d: Design, body: { kind: 'point' | 'link' | 'gear'; id: number }): string[] {
  if (body.kind === 'point') return ['x', 'y', 'vx', 'vy'];
  const spins = body.kind === 'gear' && !!d.gears.find((g) => g.id === body.id)?.propeller;
  return spins ? ['x', 'y', 'theta', 'vx', 'vy', 'omega', 'spin'] : ['x', 'y', 'theta', 'vx', 'vy', 'omega'];
}

/** A wire's topics: a motor's command and state, a controller's target and state, or a part's state. */
function wireTopics(d: Design, w: DWire): Topic[] {
  const name = wireName(d, w);
  const t = w.to;
  if (t.kind === 'motor')
    return [
      { name: `${name}/command`, type: 'std_msgs/Float64', dir: 'out', wire: w.id, fields: ['data'] },
      { name: `${name}/state`, type: 'sensor_msgs/JointState', dir: 'in', wire: w.id, fields: ['position', 'velocity', 'effort'] },
    ];
  if (t.kind === 'pid')
    return [
      { name: `${name}/target`, type: 'std_msgs/Float64', dir: 'out', wire: w.id, fields: ['data'] },
      { name: `${name}/state`, type: 'linkage_msgs/PidState', dir: 'in', wire: w.id, fields: ['measurement', 'target', 'error', 'output'] },
    ];
  return [{ name: `${name}/state`, type: 'linkage_msgs/BodyState', dir: 'in', wire: w.id, fields: bodyFields(d, t.body) }];
}

/** A chip's manifest: its wires' topics, in the order of the wires' ids. */
export function manifestOf(d: Design, chip: DChip): ChipManifest {
  const wires = (d.wires ?? []).filter((w) => w.chip === chip.id).sort((a, b) => a.id - b.id);
  return { version: MANIFEST_VERSION, chip: chip.id, namespace: `/chip_${chipLabel(chip.id).toLowerCase()}`, rateHz: chip.rateHz, topics: wires.flatMap((w) => wireTopics(d, w)) };
}

/** The topics a chip reads, in order: the order of `TickInputs.read`. */
export const readTopics = (m: ChipManifest) => m.topics.filter((t) => t.dir === 'in');

/** The topics a chip publishes, in order: the order of `TickOutputs.write`. */
export const writeTopics = (m: ChipManifest) => m.topics.filter((t) => t.dir === 'out');
