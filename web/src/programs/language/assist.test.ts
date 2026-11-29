import { loadPyodide, type PyodideAPI } from 'pyodide';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type AssistCompletion, type AssistDoc, PythonAssistHost, type AssistSignature } from './PythonAssistHost';

// Jedi comes from Pyodide's CDN the first time (then from node_modules/pyodide): offline, these skip.
let py: PyodideAPI;
let host: PythonAssistHost | null = null;

beforeAll(async () => {
  py = await loadPyodide();
  try {
    await py.loadPackage('jedi', { messageCallback: () => {} });
    host = new PythonAssistHost(py);
  } catch (e) {
    console.warn('Jedi did not load: the Python help tests skip', e);
    host = null;
  }
}, 120_000);

const PROGRAM = `import math
import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState
from sensor_msgs.msg import JointState


def clamp(x, lo, hi):
    """Keep x between lo and hi."""
    return max(lo, min(hi, x))


# The torque that holds the arm up (N·m).
def hold(theta):
    return 0.4 * math.cos(theta)


class Arm(Node):
    def __init__(self):
        super().__init__('arm')
        self.gain = 3.0  # N·m per rad
        self.cmd = self.create_publisher(Float64, 'motor_g1/command', 10)

    def on_arm(self, msg: BodyState):
        a = msg.theta

    def on_motor(self, msg: JointState):
        b = msg.velocity[0]
`;

/** Where `needle` is in the program, `after` characters into it: line (from 1), column (from 0). */
function at(code: string, needle: string, after = 0): { line: number; col: number } {
  const i = code.indexOf(needle);
  if (i < 0) throw new Error(`no ${needle}`);
  const before = code.slice(0, i + after).split('\n');
  return { line: before.length, col: before[before.length - 1].length };
}

const ask = (code: string) => code.replace('¦', '');
const signature = (code: string) => host!.answer({ kind: 'signature', code: ask(code), ...at(code, '¦') }) as AssistSignature | null;
const hover = (needle: string, after = 1) => host!.answer({ kind: 'hover', code: PROGRAM, ...at(PROGRAM, needle, after) }) as AssistDoc | null;
const complete = (code: string) => host!.answer({ kind: 'complete', code: ask(code), ...at(code, '¦') }) as AssistCompletion[];

describe('the code editor’s Python help (Jedi)', () => {
  beforeEach((ctx) => {
    if (!host) ctx.skip();
  });

  it('gives the signature of the call being typed, its docstring, and which parameter is next', () => {
    const s = signature(`${PROGRAM}\nclamp(1, ¦`)!;
    expect(s).toMatchObject({ label: 'clamp(x, lo, hi)', params: ['x', 'lo', 'hi'], index: 1, doc: 'Keep x between lo and hi.' });
  });

  it('describes the parameter being typed, from the docstring’s Args', () => {
    const first = signature(`${PROGRAM}        self.create_timer(¦`)!;
    expect(first.label).toMatch(/^create_timer\(timer_period_sec, callback/);
    expect(first.paramDoc).toMatch(/^the period \(s\)/);
    const second = signature(`${PROGRAM}        self.create_timer(0.02, ¦`)!;
    expect([second.index, second.paramDoc]).toEqual([1, 'called with no arguments.']);
  });

  it('gives a message’s fields as its signature (from the stubs)', () => {
    const s = signature(`${PROGRAM}        Float64(¦`)!;
    expect(s.label).toBe('Float64(*, data: float=0.0)');
    expect(s.doc).toMatch(/torque command \(N·m\)/);
  });

  it('describes what is under the mouse: a field, a variable, a function, a module', () => {
    expect(hover('msg.theta', 5)).toEqual({ header: 'theta: float', doc: 'Angle (rad), anticlockwise; NaN for a joint.' });
    expect(hover('a = msg')).toMatchObject({ header: 'a: float' });
    expect(hover('msg.velocity', 5)).toEqual({ header: 'velocity: list[float]', doc: 'Its rate (rad/s): `[rate]`.' });
    expect(hover('create_publisher', 3)).toMatchObject({ header: expect.stringMatching(/^def create_publisher\(msg_type, topic/), doc: expect.stringMatching(/^A publisher on one of the chip's topics/) });
    expect(hover('math.cos', 6)).toMatchObject({ header: expect.stringMatching(/^def cos\(/), doc: expect.stringMatching(/cosine/) });
    expect(hover('import math', 8)).toMatchObject({ header: 'module math' });
    expect(hover('class Arm', 1)).toBeNull(); // (a keyword)
  });

  it('takes a doc comment where there is no docstring: the lines above a def, the end of an assignment', () => {
    expect(hover('def hold', 5)).toEqual({ header: 'def hold(theta)', doc: 'The torque that holds the arm up (N·m).' });
    expect(hover('self.gain', 6)).toEqual({ header: 'gain: float', doc: 'N·m per rad' });
  });

  it('completes members with their docs, hiding private names unless one is typed', () => {
    const cs = complete(`${PROGRAM}        self.create_t¦`);
    expect(cs.map((c) => c.label)).toEqual(['create_timer']);
    expect(host!.answer({ kind: 'info', index: 0 })).toMatchObject({ header: expect.stringMatching(/^def create_timer\(/), doc: expect.stringMatching(/^Call `callback\(\)` every period/) });
    expect(complete(`${PROGRAM}        self.¦`).some((c) => c.label.startsWith('_'))).toBe(false);
    expect(complete(`${PROGRAM}        self._c¦`).map((c) => c.label)).toContain('_chip');
    expect(complete(`${PROGRAM}        msg.vel¦`)).toEqual([{ label: 'velocity', type: 'statement' }]); // (the message type from its annotation)
  });

  it('has nothing to say outside a call', () => {
    expect(signature(`${PROGRAM}\nx = 1¦`)).toBeNull();
  });

  it('has stubs that list each message’s fields, in order, as its module defines them', () => {
    const out = py.runPython(`
import ast, importlib, json
bad = []
for pkg in ("std_msgs", "sensor_msgs", "linkage_msgs", "builtin_interfaces"):
    mod = importlib.import_module(pkg + ".msg")
    tree = ast.parse(open(mod.__file__[:-3] + ".pyi").read())
    for c in (n for n in tree.body if isinstance(n, ast.ClassDef)):
        fields = [s.target.id for s in c.body if isinstance(s, ast.AnnAssign)]
        init = next(f for f in c.body if isinstance(f, ast.FunctionDef) and f.name == "__init__")
        if fields != list(getattr(mod, c.name)._defaults) or [a.arg for a in init.args.kwonlyargs] != fields:
            bad.append(pkg + "." + c.name)
json.dumps(bad)`) as string;
    expect(JSON.parse(out)).toEqual([]);
  });
});
