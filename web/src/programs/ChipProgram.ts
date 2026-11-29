/**
 * Chips' programs as the design keeps them (`DProgram`: plain data, files as base64) and as a
 * runtime runs them (`CompiledProgram`: Python source, files as bytes). Policies run in TypeScript
 * (`PolicyRuntime`), Python programs in Pyodide (`PyodideRuntime`); block programs compile to Python.
 *
 * @module
 */
import type { CompiledProgram } from '../mechanics/chips/runtime';
import type { DProgram } from '../mechanics/model';
import { type ChipManifest, readTopics, type Topic, writeTopics } from '../mechanics/chips/topics';
import { type BlockContext, blockParameters, compileBlocks, failingProgram } from './blocks/blocks';
import { loadBlockly } from './blocks/loadBlockly';
import type { PolicyDoc } from './PolicyNetwork';

/** Bytes as base64 (in pieces, so large files don't overflow the call stack). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 as bytes. */
export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A trained policy as a chip's program: its policy.json and .npz, kept as attachments. */
export function policyProgram(name: string, json: Uint8Array, npz: Uint8Array): DProgram {
  return { kind: 'policy', policy: `${name}.json`, attachments: [{ name: `${name}.json`, data: toBase64(json) }, { name: `${name}.npz`, data: toBase64(npz) }] };
}

/** A policy program's policy.json, if it is one (for the inspector). */
export function policyDoc(p: DProgram | null): PolicyDoc | null {
  if (p?.kind !== 'policy') return null;
  const a = p.attachments?.find((x) => x.name === p.policy);
  try {
    return a ? (JSON.parse(new TextDecoder().decode(fromBase64(a.data))) as PolicyDoc) : null;
  } catch {
    return null;
  }
}

/**
 * A program as a runtime runs it: its source, its files as bytes, its parameters. A block program
 * compiles to Python when it is about to run (`prepare`: Blockly loads first), for its chip
 * (`blocks`); null without that.
 */
export function compileProgram(p: DProgram, blocks?: BlockContext): CompiledProgram | null {
  const attachments = (p.attachments ?? []).map((a) => ({ name: a.name, data: fromBase64(a.data) }));
  if (p.kind === 'policy') return { source: '', attachments };
  if (p.kind === 'python') return { source: p.source, attachments, params: { ...p.parameters } };
  if (!blocks) return null;
  const out: CompiledProgram = {
    source: '',
    attachments,
    params: { ...p.parameters },
    async prepare() {
      const { B, py } = await loadBlockly();
      try {
        out.source = compileBlocks(B, py, p.workspace, blocks);
      } catch (e) {
        out.source = failingProgram(e); // (stops on its block when it runs)
      }
    },
  };
  return out;
}

/** Which runtime runs a kind of program: policies in TypeScript, the rest in Python. */
export const runsInPython = (p: DProgram) => p.kind !== 'policy';

/** Whether a program listens to the keyboard: subscribes to `/keyboard` (Python), or has key blocks. */
export function listensToKeyboard(p: DProgram): boolean {
  if (p.kind === 'python') return /['"]\/keyboard['"]/.test(p.source);
  return p.kind === 'blocks' && /"type":"chip_(on_key|key_held)"/.test(JSON.stringify(p.workspace ?? {}));
}

/** The parameters a program declares (in Python, or as parameter blocks), with their defaults. */
export function programParameters(p: DProgram): { name: string; default: string }[] {
  return p.kind === 'python' ? declaredParameters(p.source) : p.kind === 'blocks' ? blockParameters(p.workspace) : [];
}

/** The parameters a Python program declares (`declare_parameter('name', default)`), with their defaults as written. */
export function declaredParameters(source: string): { name: string; default: string }[] {
  const out: { name: string; default: string }[] = [];
  for (const m of source.matchAll(/declare_parameter\(\s*['"]([\w.]+)['"]\s*(?:,\s*([^,)]+))?/g)) if (!out.some((p) => p.name === m[1])) out.push({ name: m[1], default: (m[2] ?? '').trim() });
  return out;
}

/** A new Python program for a chip: a node wired to its topics, ready to fill in. */
export function pythonTemplate(manifest: ChipManifest): string {
  const outs = writeTopics(manifest);
  const ins = readTopics(manifest);
  const cls = (t: Topic) => t.type.split('/')[1];
  const imports = [...new Set([...outs, ...ins].map((t) => t.type))].sort();
  const attr = (t: Topic) => t.name.replace(/\/.*$/, '').replace(/\W/g, '_');
  const lines = [
    `"""Chip ${manifest.namespace.slice(6).toUpperCase()}'s program: a ROS 2 node. It runs at the chip's ticks (${manifest.rateHz} Hz), in simulated time."""`,
    '',
    'import rclpy',
    'from rclpy.node import Node',
    ...imports.map((t) => `from ${t.split('/')[0]}.msg import ${t.split('/')[1]}`),
    '',
    '',
    'class Controller(Node):',
    '    def __init__(self):',
    "        super().__init__('controller')",
    ...outs.map((t) => `        self.${attr(t)} = self.create_publisher(${cls(t)}, '${t.name}', 10)`),
    ...ins.map((t) => `        self.create_subscription(${cls(t)}, '${t.name}', self.on_${attr(t)}, 10)`),
    `        self.create_timer(${(1 / manifest.rateHz).toPrecision(3).replace(/\.?0+$/, '')}, self.tick)`,
    '',
    ...ins.flatMap((t) => [`    def on_${attr(t)}(self, msg: ${cls(t)}):`, `        self.${attr(t)}_state = msg  # ${t.fields.join(', ')}`, '']),
    '    def tick(self):',
    ...(outs.length ? outs.map((t) => `        self.${attr(t)}.publish(Float64(data=0.0))  # ${t.name.endsWith('/command') ? 'torque, N·m' : 'target, SI units'}`) : ['        pass']),
    '',
    '',
    'def main():',
    '    rclpy.init()',
    '    node = Controller()',
    '    rclpy.spin(node)',
    '    node.destroy_node()',
    '    rclpy.shutdown()',
    '',
    '',
    "if __name__ == '__main__':",
    '    main()',
    '',
  ];
  return lines.join('\n');
}
