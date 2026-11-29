/**
 * The Node engine's side of training: environments of one mechanism package, driven by requests
 * from Python over a byte stream (the process's standard input and output).
 *
 * **Frames.** A request is a little-endian u32 length (of what follows), a u8 operation and its
 * payload; a reply is the same with a u8 status (0 done, 1 error, its payload the message).
 *
 * | Op | Request payload | Reply payload |
 * |---|---|---|
 * | 1 OPEN | JSON: `{ package: path, chip, envs, seed, probes, params, rates }` | JSON: sizes, manifest, the fields read and topics written, parameters, coordinates, step and period |
 * | 2 RESET | u32 count, then per environment: u32 index, f64 × params, f64 × rates (NaN: as designed) | a block per environment reset, in order |
 * | 3 STEP | f64 × (environments × writeSize): every environment's commands | a block per environment |
 * | 4 STATE | u32 index | JSON: the environment's frame (t, q, q̇, q̈, loads, energies), as `History` records it |
 * | 5 CLOSE | — | — |
 *
 * A block is f64 × (2 + readSize + probeSize): the time, the flags (1 the solver failed, 2 a wire
 * snapped), the observation, the probes.
 *
 * @module
 */
import { deriveEquations } from '../mechanics/derive';
import { buildPackage, type MechanismPackage, unpackPackage } from '../mechanics/run/package';
import { readTopics, writeTopics } from '../mechanics/chips/topics';
import { HeadlessEnv } from './HeadlessEnv';
import type { Probe } from './probes';

export const OP = { OPEN: 1, RESET: 2, STEP: 3, STATE: 4, CLOSE: 5 } as const;

/** What OPEN asks for. */
export interface OpenRequest {
  /** The package, as bytes or a file to read them from. */
  package: Uint8Array | string;
  chip: number;
  envs: number;
  seed?: number;
  probes?: Probe[];
  /** Parameter symbols RESET may set (in this order). */
  params?: string[];
  /** Coordinate symbols whose initial rates RESET may set (in this order). */
  rates?: string[];
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A package file's bytes: given, or read from disk (Node only). */
async function packageBytes(p: Uint8Array | string): Promise<Uint8Array> {
  if (typeof p !== 'string') return p;
  const fs = await import('node:fs/promises');
  return new Uint8Array(await fs.readFile(p));
}

/** Environments of one package, answering engine requests. */
export class EngineServer {
  private envs: HeadlessEnv[] = [];
  private params: string[] = [];
  private rates: string[] = [];
  private pkg: MechanismPackage | null = null;

  /** Answer one request: its reply payload; throws with what went wrong. */
  async handle(op: number, payload: Uint8Array): Promise<Uint8Array> {
    switch (op) {
      case OP.OPEN:
        return enc.encode(JSON.stringify(await this.open(JSON.parse(dec.decode(payload)) as OpenRequest)));
      case OP.RESET:
        return this.reset(payload);
      case OP.STEP:
        return this.step(payload);
      case OP.STATE:
        return enc.encode(JSON.stringify(this.state(new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true))));
      case OP.CLOSE:
        this.envs = [];
        return new Uint8Array(0);
      default:
        throw new Error(`unknown engine operation ${op}`);
    }
  }

  /**
   * Open environments of a package. The design is derived again here and packaged again: the
   * fingerprint must match, so the engine runs exactly the physics the package was made with.
   */
  async open(req: OpenRequest) {
    const pkg = await unpackPackage(await packageBytes(req.package));
    const der = deriveEquations(pkg.design, { gravity: pkg.settings.gravity });
    const again = buildPackage(pkg.design, pkg.settings, der);
    if (again.fingerprint !== pkg.fingerprint) throw new Error('this package was made by a different version of the physics than this engine runs: export it again from this version of the app');
    const n = Math.max(1, Math.floor(req.envs));
    this.pkg = pkg;
    this.params = req.params ?? [];
    this.rates = req.rates ?? [];
    for (const s of this.params) if (!der.params.some((p) => p.sym === s)) throw new Error(`the mechanism has no parameter ${s}`);
    for (const s of this.rates) if (!der.coords.some((c) => c.sym === s)) throw new Error(`the mechanism has no coordinate ${s}`);
    // each environment compiles its own equations: its parameters (commands, variations) are its own
    this.envs = Array.from({ length: n }, (_, i) => new HeadlessEnv(pkg.design, der, pkg.settings, { chip: req.chip, probes: req.probes ?? [], seed: (req.seed ?? 0) + i }));
    const e = this.envs[0];
    const m = e.bank.manifest(req.chip)!;
    const chip = pkg.design.chips!.find((c) => c.id === req.chip)!;
    const period = Math.max(1, Math.round(1 / (chip.rateHz * pkg.settings.step))) * pkg.settings.step;
    return {
      fingerprint: pkg.fingerprint,
      manifest: m,
      readSize: e.readSize,
      writeSize: e.writeSize,
      probeSize: e.probe.length,
      reads: readTopics(m).flatMap((t) => t.fields.map((f) => ({ topic: t.name, field: f }))),
      writes: writeTopics(m).map((t) => t.name),
      params: der.params.map((p) => ({ sym: p.sym, value: p.value, unit: p.unit })),
      coords: der.coords.map((c) => c.sym),
      step: pkg.settings.step,
      period,
    };
  }

  private block(e: HeadlessEnv, out: Float64Array, k: number) {
    out[k] = e.t;
    out[k + 1] = e.flags;
    out.set(e.obs, k + 2);
    out.set(e.probe, k + 2 + e.readSize);
  }

  private get blockSize(): number {
    const e = this.envs[0];
    return 2 + e.readSize + e.probe.length;
  }

  private async reset(payload: Uint8Array): Promise<Uint8Array> {
    const b = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const count = b.getUint32(0, true);
    const out = new Float64Array(count * this.blockSize);
    let p = 4;
    for (let r = 0; r < count; r++) {
      const i = b.getUint32(p, true);
      p += 4;
      const read = (names: string[]) => {
        const o: Record<string, number> = {};
        for (const name of names) {
          const v = b.getFloat64(p, true);
          p += 8;
          if (!Number.isNaN(v)) o[name] = v;
        }
        return o;
      };
      const params = read(this.params);
      const rates = read(this.rates);
      const e = this.env(i);
      await e.reset(params, rates);
      this.block(e, out, r * this.blockSize);
    }
    return new Uint8Array(out.buffer);
  }

  private async step(payload: Uint8Array): Promise<Uint8Array> {
    const w = this.envs[0].writeSize;
    if (payload.byteLength !== this.envs.length * w * 8) throw new Error(`STEP wants ${this.envs.length * w} commands, got ${payload.byteLength / 8}`);
    const all = new Float64Array(payload.slice().buffer);
    const out = new Float64Array(this.envs.length * this.blockSize);
    for (let i = 0; i < this.envs.length; i++) {
      const e = this.envs[i];
      await e.step(all.subarray(i * w, (i + 1) * w).slice());
      this.block(e, out, i * this.blockSize);
    }
    return new Uint8Array(out.buffer);
  }

  /** An environment's state as `History` records a frame (for recording episodes). */
  state(i: number) {
    const sim = this.env(i).core.sim;
    const snap = sim.snapshot();
    const { T, V } = sim.energy();
    return { t: sim.t, q: [...sim.q], qd: [...sim.qd], qdd: [...snap.qdd], loads: snap.loads, e: T + V, w: sim.dissipated, wm: sim.motorWork, wa: sim.airWork, phi: sim.constraintError() };
  }

  private env(i: number): HeadlessEnv {
    const e = this.envs[i];
    if (!e) throw new Error(`no environment ${i} (open ${this.envs.length})`);
    return e;
  }

  /** The package opened, if any. */
  get opened(): MechanismPackage | null {
    return this.pkg;
  }
}

/**
 * Serve requests from a stream of frames until CLOSE or the stream ends; write replies with
 * `write`. One request at a time, in order.
 */
export async function serveFrames(chunks: AsyncIterable<Uint8Array>, write: (b: Uint8Array) => void, server = new EngineServer()) {
  let buf = new Uint8Array(0);
  const reply = (status: number, payload: Uint8Array) => {
    const out = new Uint8Array(5 + payload.length);
    new DataView(out.buffer).setUint32(0, 1 + payload.length, true);
    out[4] = status;
    out.set(payload, 5);
    write(out);
  };
  for await (const chunk of chunks) {
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf);
    next.set(chunk, buf.length);
    buf = next;
    while (buf.length >= 4) {
      const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true);
      if (buf.length < 4 + len) break;
      const op = buf[4];
      const payload = buf.slice(5, 4 + len);
      buf = buf.slice(4 + len);
      try {
        reply(0, await server.handle(op, payload));
      } catch (e) {
        reply(1, enc.encode(e instanceof Error ? e.message : String(e)));
      }
      if (op === OP.CLOSE) return;
    }
  }
}
