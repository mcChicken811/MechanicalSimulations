/**
 * A run's record in a project file: the frames History keeps, and what is needed to analyse them
 * again: the design the run simulated (with its bars broken, if they were), its settings and its
 * parameters. Nothing a graph shows is saved: it is worked out again from this, as it is looked at.
 *
 * Opened, the design is derived again and the record is taken only if this version of the app puts
 * its joints where they were (other coordinates would give every quantity another meaning).
 *
 * @module
 */
import type { Derivation } from '../mechanics/derive';
import type { Design } from '../mechanics/model';
import type { RecordedFrame } from '../mechanics/run/episode';
import { RunCore } from '../mechanics/run/RunCore';
import type { FrictionSettings, Loads, PointLoad, Simulator } from '../mechanics/simulate';
import { fromBase64, toBase64 } from '../programs/ChipProgram';
import type { History } from './History';

/** What a record is of: the simulator (its equations and parameters), the design it simulated, its friction. */
export interface RunRecord {
  sim: Simulator;
  design: Design;
  friction: FrictionSettings;
}

/** A run's record read from a project. */
export interface SavedRun {
  /** The design simulated; null: the project's own. */
  design: unknown;
  gravity: number;
  damping: number;
  friction: FrictionSettings;
  /** The coordinates and parameters by symbol, and the parameters' values. */
  coords: string[];
  params: Record<string, number>;
  /** The joints' places at the last frame (id, x, y), to check the mechanism derived again against. */
  joints: [number, number, number][];
  frames: RecordedFrame[];
}

/** The most frames read (History keeps 20,000), and how far a joint may be from where it was saved (m). */
const MOST_FRAMES = 25_000;
const JOINT_TOLERANCE = 1e-6;

const bytesOf = (a: Float64Array | Float32Array) => toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
function flat(rows: Float64Array[]): Float64Array {
  const n = rows[0].length;
  const out = new Float64Array(n * rows.length);
  rows.forEach((r, i) => out.set(r, i * n));
  return out;
}
/** Loads to 9 figures (their own error is larger): half the text. */
const short = (_key: string, v: unknown) => (typeof v === 'number' ? Number(v.toPrecision(9)) : v);

/** How many frames there are before a run that went unstable is no longer numbers. */
function soundFrames(h: History): number {
  const good = (i: number) => [h.q[i], h.qd[i], h.qdd[i], [h.e[i], h.w[i], h.wm[i], h.wa[i], h.phi[i]]].every((a) => [...a].every(Number.isFinite));
  let n = h.t.length;
  while (n && !good(n - 1)) n--; // (it stays so once it is)
  return n;
}

/** A run's record as a project file holds it; null with no frames (or none that are numbers). `design`: null if it is the project's own. */
export function packRun(r: RunRecord, h: History, gravity: number, design: Design | null): object | null {
  const n = soundFrames(h);
  if (!n) return null;
  const { derivation, params } = r.sim.sys;
  const f64 = (a: number[]) => bytesOf(Float64Array.from(a.slice(0, n)));
  const f32 = (rows: Float64Array[]) => bytesOf(Float32Array.from(flat(rows.slice(0, n))));
  return {
    design,
    gravity,
    damping: r.sim.damping,
    friction: r.friction,
    coords: derivation.coords.map((c) => c.sym),
    params: Object.fromEntries(derivation.params.map((p, i) => [p.sym, params[i]])),
    joints: jointsAt(r.sim, h.q[n - 1]),
    // (q in full: a propeller's turn runs into thousands; its rates to 7 figures)
    frames: { t: f64(h.t), q: bytesOf(flat(h.q.slice(0, n))), qd: f32(h.qd), qdd: f32(h.qdd), e: f64(h.e), w: f64(h.w), wm: f64(h.wm), wa: f64(h.wa), phi: f64(h.phi), loads: JSON.stringify(h.loads.slice(0, n), short) },
  };
}

/** The joints' places at a state: id, x, y. */
function jointsAt(sim: Simulator, q: ArrayLike<number>): [number, number, number][] {
  return [...sim.jointPositions(q)].map(([id, [x, y]]): [number, number, number] => [id, x, y]);
}

// ---- reading: a project file may hold anything ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nums = (v: unknown, n: number): boolean => Array.isArray(v) && v.length === n && v.every(finite);

/** Numbers from base64, 64 or 32 bits each; null if it is not `n` of them, all finite. */
function read(v: unknown, kind: typeof Float64Array | typeof Float32Array, n?: number): Float64Array | null {
  if (typeof v !== 'string') return null;
  try {
    const b = fromBase64(v);
    const size = kind.BYTES_PER_ELEMENT;
    if (b.length % size || (n !== undefined && b.length !== n * size)) return null;
    const out = Float64Array.from(new kind(b.buffer as ArrayBuffer));
    return out.every(Number.isFinite) ? out : null;
  } catch {
    return null; // (not base64)
  }
}

const ON: Record<string, string[]> = { node: ['id'], link: ['id'], gear: ['id'], seg: ['a', 'b'] };

function goodPoint(v: unknown): v is PointLoad {
  if (!isObj(v) || !['contact', 'air', 'pull'].includes(v.type as string) || !nums(v.at, 2) || !nums(v.F, 2)) return false;
  return isObj(v.on) && !!ON[v.on.kind as string]?.every((k) => finite((v.on as Obj)[k]));
}

/** A frame's loads as the simulator gives them. */
function goodLoads(v: unknown): v is Loads {
  if (!isObj(v) || !Array.isArray(v.points) || !Array.isArray(v.stops)) return false;
  const pairs = (list: unknown, a: string, b: string) => Array.isArray(list) && list.every((x) => isObj(x) && finite(x[a]) && finite(x[b]));
  return v.points.every(goodPoint) && pairs(v.stops, 'joint', 'along') && (v.motors === undefined || pairs(v.motors, 'id', 'tau'));
}

function readLoads(v: unknown, n: number): Loads[] | null {
  try {
    const list: unknown = JSON.parse(String(v));
    return Array.isArray(list) && list.length === n && list.every(goodLoads) ? list : null;
  } catch {
    return null; // (not JSON)
  }
}

/** The frames' times: at least one, rising. */
function readTimes(v: unknown): Float64Array | null {
  const t = read(v, Float64Array);
  return t?.length && t.length <= MOST_FRAMES && !t.some((x, i) => i > 0 && x <= t[i - 1]) ? t : null;
}

/** Every array read, or null if any could not be. */
const all = <T>(list: (T | null)[]): T[] | null => (list.every((x) => x !== null) ? (list as T[]) : null);

/** The frames, of `n` coordinates each, their times rising; null if any part is missing or of another length. */
function readFrames(v: unknown, n: number): RecordedFrame[] | null {
  const t = isObj(v) ? readTimes(v.t) : null;
  if (!t || !isObj(v)) return null;
  const N = t.length;
  const loads = readLoads(v.loads, N);
  const states = all([read(v.q, Float64Array, n * N), read(v.qd, Float32Array, n * N), read(v.qdd, Float32Array, n * N)]);
  const figures = all(['e', 'w', 'wm', 'wa', 'phi'].map((k) => read(v[k], Float64Array, N)));
  if (!loads || !states || !figures) return null;
  const [e, w, wm, wa, phi] = figures;
  return loads.map((l, i) => {
    const [q, qd, qdd] = states.map((a) => a.slice(i * n, (i + 1) * n));
    return { t: t[i], q, qd, qdd, loads: l, e: e[i], w: w[i], wm: wm[i], wa: wa[i], phi: phi[i] };
  });
}

function readFriction(v: unknown): FrictionSettings | null {
  if (!isObj(v) || typeof v.enabled !== 'boolean') return null;
  const { enabled, pin, rail, mesh, coolingTime, heatCapacity } = v as unknown as FrictionSettings;
  return [pin, rail, mesh, coolingTime, heatCapacity].every(finite) ? { enabled, pin, rail, mesh, coolingTime, heatCapacity } : null;
}

/** What is in a saved run besides its frames and friction: numbers, coordinates by name, parameters, joints. */
function goodHead(v: Obj): boolean {
  if (!finite(v.gravity) || !finite(v.damping) || !isObj(v.params) || !Object.values(v.params).every(finite)) return false;
  const list = (x: unknown, good: (y: unknown) => boolean) => Array.isArray(x) && x.every(good);
  return list(v.coords, (c) => typeof c === 'string') && list(v.joints, (j) => nums(j, 3));
}

/** A run's record in a project file, or null if there is none, or any of it cannot be read. */
export function readRun(v: unknown): SavedRun | null {
  if (!isObj(v) || !goodHead(v)) return null;
  const { gravity, damping, coords, params, joints } = v as unknown as SavedRun;
  const friction = readFriction(v.friction);
  const frames = friction && readFrames(v.frames, coords.length);
  return frames && { design: v.design ?? null, gravity, damping, friction, coords, params, joints, frames };
}

/**
 * The record of a saved run, its design derived again: the simulator as the run left it. Null if
 * this version derives it into other coordinates or parameters, or puts its joints elsewhere.
 */
export function rebuildRun(s: SavedRun, design: Design, derivation: Derivation): RunRecord | null {
  if (derivation.coords.map((c) => c.sym).join() !== s.coords.join() || derivation.params.some((p) => s.params[p.sym] === undefined)) return null;
  const { sim } = new RunCore(design, derivation, { damping: s.damping, friction: s.friction });
  derivation.params.forEach((p, i) => (sim.sys.params[i] = s.params[p.sym]));
  const last = s.frames[s.frames.length - 1];
  sim.q.set(last.q);
  sim.qd.set(last.qd);
  sim.t = last.t;
  sim.dissipated = last.w;
  const now = new Map(jointsAt(sim, last.q).map(([id, x, y]) => [id, [x, y]]));
  const there = s.joints.every(([id, x, y]) => Math.hypot(x - (now.get(id)?.[0] ?? Infinity), y - (now.get(id)?.[1] ?? Infinity)) < JOINT_TOLERANCE);
  return there ? { sim, design, friction: s.friction } : null;
}
