import { readFileSync } from 'node:fs';
import { loadPyodide } from 'pyodide';
import { beforeAll, describe, expect, it } from 'vitest';
import { ChipBank, type ChipEvent } from '../mechanics/chips/ChipBank';
import type { TickInputs } from '../mechanics/chips/runtime';
import { type ChipManifest, manifestOf } from '../mechanics/chips/topics';
import { RunCore } from '../mechanics/run/RunCore';
import { defaultFriction } from '../mechanics/simulate';
import { chipArm, chipArmBlocks, chipCar, swingUpPendulum } from '../ui/presets';
import type { Design, DProgram } from '../mechanics/model';
import { blockContext, compileBlocks, failingProgram } from './blocks/blocks';
import { compileProgram, listensToKeyboard, pythonTemplate } from './ChipProgram';
import { FakeRuntime } from './FakeRuntime';
import { type ChipLoad, PythonHost, PythonHostRuntime } from './PythonHost';

let host: PythonHost;
const design = swingUpPendulum();
const manifest: ChipManifest = manifestOf(design, design.chips![0]); // motor_g1/command; motor_g1/state, bar_1/state (50 Hz)

beforeAll(async () => {
  host = new PythonHost(await loadPyodide());
}, 60_000);

const chip = (source: string, more: Partial<ChipLoad> = {}): ChipLoad => ({ manifest, source, filename: 'chip_c1.py', params: {}, attachments: [], ...more });

/** Readings at a tick: the motor turned `a`, the bar at angle `theta`. */
const reading = (t: number, theta = 0.2, snapped: string[] = []): TickInputs => ({ t, read: [Float64Array.of(0.1, 0.2, 0.3), Float64Array.of(0, -0.3, theta, 0, 0, 0)], snapped });

/** Run ticks 0, 1, … (20 ms apart); each one's command and the console. */
function run(source: string, ticks: number, more: Partial<ChipLoad> = {}, read = (k: number) => reading(k * 0.02)) {
  const logs = host.load([chip(source, more)], 7);
  const out: { write: number[]; errors: string[]; lines: (number | undefined)[] }[] = [];
  for (let k = 0; k < ticks; k++) {
    const r = host.tick(new Map([[0, read(k)]]));
    logs.push(...r.logs);
    out.push({ write: Array.from(r.outputs.get(0)!.write), errors: r.errors.map((e) => e.message), lines: r.errors.map((e) => e.line) });
  }
  host.reset();
  return { out, logs: logs.map((l) => l.text) };
}

const HOLDER = `
import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState

class Holder(Node):
    def __init__(self):
        super().__init__('holder')
        self.cmd = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_subscription(BodyState, 'bar_1/state', self.on_arm, 10)
        self.create_timer(0.02, self.tick)
        self.theta = 0.0

    def on_arm(self, msg):
        self.theta = msg.theta

    def tick(self):
        self.cmd.publish(Float64(data=-3.0 * (self.theta - 0.5)))

def main():
    rclpy.init()
    node = Holder()
    try:
        rclpy.spin(node)
    except Exception:
        pass  # (spin must get past this)
    finally:
        node.destroy_node()
        rclpy.shutdown()

if __name__ == '__main__':
    main()
`;

describe('the rclpy stand-in', () => {
  it('runs the usual node template unchanged: subscriptions, then the timers due, give the commands', () => {
    const { out, logs } = run(HOLDER, 3);
    expect(logs).toEqual([]);
    expect(out[0].write).toEqual([NaN]); // a timer first runs one period after it is made
    expect(out[1].write[0]).toBeCloseTo(-3 * (0.2 - 0.5), 12);
    expect(out[2].write[0]).toBeCloseTo(0.9, 12);
  });

  it('rounds timers to whole ticks, and gives simulated time on every clock', () => {
    const { out, logs } = run(
      `
import time, rclpy
from rclpy.node import Node
class N(Node):
    def __init__(self):
        super().__init__('n')
        self.create_timer(0.05, self.tick)  # 2.5 ticks: every 2 (20 ms ticks)
    def tick(self):
        print(f"{self.get_clock().now().nanoseconds} {time.time():.2f}")
rclpy.init(); rclpy.spin(N())
`,
      6,
    );
    expect(out.every((o) => o.errors.length === 0)).toBe(true);
    expect(logs).toEqual(['40000000 0.04', '80000000 0.08']);
  });

  it('stops a program that waits, saying why, and gives the line of an error', () => {
    const sleepy = run(`import time, rclpy\nfrom rclpy.node import Node\nclass N(Node):\n    def __init__(self):\n        super().__init__('n')\n        self.create_timer(0.02, self.tick)\n    def tick(self):\n        time.sleep(0.1)\nrclpy.init(); rclpy.spin(N())\n`, 2);
    expect(sleepy.out[1].errors[0]).toMatch(/time\.sleep: a chip's callbacks must return/);
    expect(sleepy.out[1].lines[0]).toBe(8);
    const broken = run('import rclpy\nx = 1 +\n', 1);
    expect(broken.out[0].errors[0]).toMatch(/SyntaxError/);
    expect(broken.out[0].lines[0]).toBe(2);
    expect(run('from geometry_msgs.msg import Twist\n', 1).out[0].errors[0]).toMatch(/No module named 'geometry_msgs' \(a chip has std_msgs, sensor_msgs and linkage_msgs\)/);
  });

  it('names what a chip does not support, and refuses a wrong message type', () => {
    expect(run(`import rclpy\nfrom rclpy.node import Node\nrclpy.init()\nNode('n').create_service(None, 'x', None)\n`, 1).out[0].errors[0]).toMatch(/create_service: a chip has topics, timers and parameters, but no services/);
    expect(run(`import rclpy\nfrom rclpy.node import Node\nfrom std_msgs.msg import Float64\nrclpy.init()\nNode('n').create_subscription(Float64, 'bar_1/state', print, 10)\n`, 1).out[0].errors[0]).toMatch(/bar_1\/state carries linkage_msgs\/BodyState, not std_msgs\/Float64/);
    expect(run(`import rclpy\nfrom rclpy.node import Node\nfrom std_msgs.msg import Float64\nrclpy.init()\nNode('n').create_publisher(Float64, 'motor_g1/state', 10)\n`, 1).out[0].errors[0]).toMatch(/motor_g1\/state is what the chip reads/);
  });

  it('tells the program which wires are connected, and stops a snapped wire’s readings', () => {
    const { logs } = run(
      `
import rclpy
from rclpy.node import Node
from linkage_msgs.msg import BodyState, WireStatus
class N(Node):
    def __init__(self):
        super().__init__('n')
        self.create_subscription(WireStatus, 'wire_status', lambda m: print('status', m.connected, m.snapped), 10)
        self.create_subscription(BodyState, '/chip_c1/bar_1/state', lambda m: print('bar', round(m.theta, 2)), 10)
rclpy.init(); rclpy.spin(N())
`,
      3,
      {},
      (k) => (k < 2 ? reading(k * 0.02, 0.1 * k) : { t: 0.04, read: [Float64Array.of(0.1, 0.2, 0.3), new Float64Array(6).fill(NaN)], snapped: ['bar_1'] }),
    );
    expect(logs).toEqual(['bar 0.0', 'status [True, True] []', 'bar 0.1', 'status [True, False] [\'bar_1\']']);
  });

  it('reads parameters set in the inspector in their defaults’ types, and attached files by name', () => {
    const { logs } = run(
      `
import rclpy, linkage
from rclpy.node import Node
rclpy.init()
n = Node('n')
gain = n.declare_parameter('gain', 2.0).value
mode = n.declare_parameter('mode', 'hold').value
on = n.declare_parameter('on', False).get_parameter_value().bool_value
print(gain * 2, mode, on, linkage.attachment('table.txt').decode(), open('table.txt').read())
`,
      1,
      { params: { gain: '1.5', on: 'true' }, attachments: [{ name: 'table.txt', data: new TextEncoder().encode('1,2') }] },
    );
    expect(logs).toEqual(['3.0 hold True 1,2 1,2']);
  });

  it('gives the keyboard (/keyboard): each press and release in order, the keys held, a key named as it went down', () => {
    const src = `import rclpy
from rclpy.node import Node
from linkage_msgs.msg import KeyEvent
class N(Node):
    def __init__(self):
        super().__init__('n')
        self.create_subscription(KeyEvent, '/keyboard', self.on_key, 10)
    def on_key(self, msg):
        print(msg.key, msg.code, msg.down, ','.join(msg.pressed))
rclpy.init(); rclpy.spin(N())
`;
    const keys = [[], [{ key: 'w', code: 'KeyW', down: true }, { key: 'space', code: 'Space', down: true }], [], [{ key: 'W', code: 'KeyW', down: false }]];
    const { logs, out } = run(src, 4, {}, (k) => ({ ...reading(k * 0.02), keys: keys[k] }));
    expect(out.flatMap((o) => o.errors)).toEqual([]);
    expect(logs).toEqual(['w KeyW True w', 'space Space True w,space', 'w KeyW False space']);
  });

  it('warns of a keyboard topic under the chip, and refuses another message type on /keyboard', () => {
    expect(run(`import rclpy\nfrom rclpy.node import Node\nfrom linkage_msgs.msg import KeyEvent\nrclpy.init()\nNode('n').create_subscription(KeyEvent, 'keyboard', print, 10)\n`, 1).logs.join('\n')).toMatch(/the keyboard is \/keyboard, one topic for every chip/);
    expect(run(`import rclpy\nfrom rclpy.node import Node\nfrom std_msgs.msg import Float64\nrclpy.init()\nNode('n').create_subscription(Float64, '/keyboard', print, 10)\n`, 1).out[0].errors[0]).toMatch(/\/keyboard carries linkage_msgs\/KeyEvent, not std_msgs\/Float64/);
  });

  it('reports the chip’s ROS graph at its first tick, and again only when it changes', () => {
    const src = `import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState
class Sense(Node):
    def __init__(self):
        super().__init__('sense')
        self.create_subscription(BodyState, 'bar_1/state', self.on_arm, 10)
        self.out = self.create_publisher(Float64, 'angle', 10)
        self.added = False
    def on_arm(self, msg):
        self.out.publish(Float64(data=msg.theta))
        if not self.added and msg.header.stamp.nanosec >= 40000000:
            self.added = True
            self.create_timer(0.1, lambda: None)
class Drive(Node):
    def __init__(self):
        super().__init__('drive')
        self.create_subscription(Float64, 'angle', lambda m: None, 10)
        self.cmd = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_timer(0.02, lambda: None)
rclpy.init(); Sense(); rclpy.spin(Drive())
`;
    host.load([chip(src)], 1);
    const graphs = [0, 1, 2, 3].map((k) => host.tick(new Map([[0, reading(k * 0.02)]])).graphs);
    host.reset();
    expect(graphs[0]).toEqual([
      {
        chip: 0,
        nodes: [
          { name: 'sense', publishes: ['angle'], subscribes: ['bar_1/state'], timers: [] },
          { name: 'drive', publishes: ['motor_g1/command'], subscribes: ['angle'], timers: [0.02] },
        ],
      },
    ]);
    expect(graphs[1]).toBeUndefined();
    expect(graphs[2]?.[0].nodes[0].timers).toEqual([0.1]); // (a timer made in a callback, at 40 ms)
    expect(graphs[3]).toBeUndefined();
  });

  it('gives the same random numbers for the same seed', () => {
    const src = 'import random\nprint(random.random())\n';
    expect(run(src, 0).logs).toEqual(run(src, 0).logs);
  });
});

describe('the programs in docs/chip-programs-guide.md', () => {
  const guide = readFileSync(new URL('../../../docs/chip-programs-guide.md', import.meta.url).pathname, 'utf8');
  const programs = [...guide.matchAll(/```python\n([\s\S]*?)```/g)].map((m) => m[1]);

  it('has the two examples, and the first holds the arm with the motor (the pendulum’s wires)', () => {
    expect(programs).toHaveLength(2);
    const { out } = run(programs[0], 3);
    expect(out.flatMap((o) => o.errors)).toEqual([]);
    expect(out[2].write.every(Number.isFinite)).toBe(true);
  });

  it('the second drives the car from the keyboard: ↑ forward (clockwise), released: coast', () => {
    const car = chipCar();
    const m = manifestOf(car, car.chips![0]);
    const keys = [[], [{ key: 'ArrowUp', code: 'ArrowUp', down: true }], [{ key: 'ArrowUp', code: 'ArrowUp', down: false }]];
    const { out } = run(programs[1], 3, { manifest: m }, (k) => ({ t: k * 0.02, read: [Float64Array.of(0, 0, 0)], snapped: [], keys: keys[k] }));
    expect(out.flatMap((o) => o.errors)).toEqual([]);
    expect(out.map((o) => o.write[0])).toEqual([NaN, -2, 0]); // (NaN: nothing published at the first tick)
  });
});

describe('a Python program on a chip in a run', () => {
  it('drives the motor as the same controller written in TypeScript does, bit for bit', () => {
    const PD = `
import rclpy
from rclpy.node import Node
from std_msgs.msg import Float64
from linkage_msgs.msg import BodyState
class PD(Node):
    def __init__(self):
        super().__init__('pd')
        self.out = self.create_publisher(Float64, 'motor_g1/command', 10)
        self.create_subscription(BodyState, 'bar_1/state', self.on_bar, 10)
    def on_bar(self, m):
        self.out.publish(Float64(data=-2.0 * (m.theta + 1.2) - 0.3 * m.omega))
rclpy.init(); rclpy.spin(PD())
`;
    const runWith = (runtime: ConstructorParameters<typeof ChipBank>[2], program: ConstructorParameters<typeof ChipBank>[3]) => {
      const core = RunCore.derive(swingUpPendulum(), { gravity: 9.81, damping: 0, friction: defaultFriction() });
      const bank = new ChipBank(core.design, core.sim, runtime, program);
      for (let i = 0; i < 1500; i++) {
        expect(bank.before(core.sim, 0.001)).toBe(true);
        core.sim.step(0.001);
      }
      return Array.from(core.sim.q);
    };
    const py = runWith(new PythonHostRuntime(host), new Map([[0, { source: PD, attachments: [] }]]));
    const ts = runWith(
      new FakeRuntime(new Map([[0, (inp) => [-2.0 * (inp.read[1][2] + 1.2) - 0.3 * inp.read[1][5]]]])),
      new Map([[0, FakeRuntime.program()]]),
    );
    expect(py).toEqual(ts);
    expect(Math.abs(py[0] + 1.2)).toBeLessThan(0.3); // (held near −1.2 rad against gravity)
  });
});

/** Run a design for `seconds` with its chips' Python programs; the core, the bank's events, the console, the errors. */
function runDesign(d: Design, seconds: number) {
  const core = RunCore.derive(d, { gravity: 9.81, damping: 0, friction: defaultFriction() });
  const programs = new Map(d.chips!.map((c) => [c.id, compileProgram(c.program!)!]));
  const bank = new ChipBank(core.design, core.sim, new PythonHostRuntime(host), programs);
  const events: ChipEvent[] = [];
  bank.on((e) => events.push(e));
  const h = 0.001;
  const track: [number, number][] = [];
  for (let i = 0; i < seconds / h; i++) {
    expect(bank.before(core.sim, h)).toBe(true);
    core.sim.step(h);
    if (i % 100 === 0) track.push([core.sim.t, core.sim.q[0]]);
  }
  host.reset();
  const errs = events.flatMap((e) => (e.kind === 'error' ? [e.error] : []));
  return { core, events, track, logs: events.flatMap((e) => (e.kind === 'log' ? [e.log.text] : [])), errors: errs.map((e) => e.message), blockErrors: errs.map((e) => ({ block: e.block, message: e.message })) };
}

describe('the examples’ programs, and a new program', () => {
  it('the arm follows the sine its program sets as its PID target', () => {
    const { errors, logs, core, track } = runDesign(chipArm(), 4);
    expect(errors).toEqual([]);
    expect(logs[0]).toMatch(/^\[INFO\] \[sweep\]: t = 1 s: [+-]\d+\.\d° from the target$/);
    const i = core.derivation.coords.findIndex((c) => c.sym.startsWith('th'));
    expect(i).toBeGreaterThanOrEqual(0);
    const swing = Math.max(...track.map(([, q]) => q)) - Math.min(...track.map(([, q]) => q));
    expect(swing).toBeGreaterThan(0.5); // (0.6 rad either way, lagging a little)
  });

  it('the car drives off until its wire snaps, and its program is told', () => {
    const { errors, logs, events } = runDesign(chipCar(), 6);
    expect(errors).toEqual([]);
    expect(events.some((e) => e.kind === 'wire-snapped')).toBe(true);
    expect(logs).toContain('[WARN] [driver]: wire motor_g1 snapped: the car coasts from here');
  });

  it('a new program, made for a chip’s topics, runs as it comes', () => {
    const { out, logs } = run(pythonTemplate(manifest), 3);
    expect(out.flatMap((o) => o.errors)).toEqual([]);
    expect(logs).toEqual([]);
    expect(out[1].write).toEqual([0]);
  });
});

describe('block programs', () => {
  /** A design's block program compiled with Blockly (in Node), and run. */
  async function runBlocks(d: Design, seconds: number) {
    const B = await import('blockly');
    const { pythonGenerator } = await import('blockly/python');
    const c = d.chips![0];
    const program = c.program as Extract<DProgram, { kind: 'blocks' }>;
    let source: string;
    try {
      source = compileBlocks(B, pythonGenerator, program.workspace, blockContext(d, c, manifestOf(d, c)));
    } catch (e) {
      source = failingProgram(e);
    }
    c.program = { kind: 'python', source };
    return { source, ...runDesign(d, seconds) };
  }

  /** The arm with these blocks (and variables) on its chip. */
  const withBlocks = (blocks: unknown[], variables: { name: string; id: string }[] = []): Design => {
    const d = chipArm();
    d.chips![0].program = { kind: 'blocks', workspace: { blocks: { languageVersion: 0, blocks }, variables } };
    return d;
  };
  const num = (NUM: number) => ({ block: { type: 'math_number', fields: { NUM } } });
  const say = (block: unknown, id?: string) => ({ type: 'chip_say', ...(id ? { id } : {}), inputs: { VALUE: { block } } });

  it('sweep the arm as the same program in Python does, in degrees', async () => {
    const { errors, logs, track, source } = await runBlocks(chipArmBlocks(), 3);
    expect(errors).toEqual([]);
    expect(source).toContain("p.set_pid('pid_g1', ");
    expect(logs[0]).toMatch(/^error \(°\): -?\d+$/);
    expect(Math.max(...track.map(([, q]) => q)) - Math.min(...track.map(([, q]) => q))).toBeGreaterThan(0.5);
  });

  it('share variables between events, run only blocks under an event, and start with the first readings', async () => {
    const { logs, errors } = await runBlocks(
      withBlocks(
        [
          { type: 'chip_on_start', x: 0, y: 0, inputs: { DO: { block: { type: 'variables_set', fields: { VAR: { id: 'n' } }, inputs: { VALUE: num(10) }, next: { block: say({ type: 'chip_pid_get', fields: { WIRE: 'pid_g1', FIELD: 'measurement' } }) } } } } },
          { type: 'chip_every', x: 0, y: 200, fields: { MS: 40 }, inputs: { DO: { block: { type: 'math_change', fields: { VAR: { id: 'n' } }, inputs: { DELTA: num(1) }, next: { block: say({ type: 'variables_get', fields: { VAR: { id: 'n' } } }) } } } } },
          { ...say({ type: 'text', fields: { TEXT: 'loose: never said' } }), x: 300, y: 0 },
        ],
        [{ name: 'n', id: 'n' }],
      ),
      0.1,
    );
    expect(errors).toEqual([]);
    expect(logs[0]).toMatch(/^-?\d+(\.\d+)?$/); // (the arm's angle at the start, in degrees)
    expect(logs.slice(1, 3)).toEqual(['11', '12']);
    expect(logs).not.toContain('loose: never said');
  });

  it('run on a key pressed, and know which keys are held', async () => {
    const B = await import('blockly');
    const { pythonGenerator } = await import('blockly/python');
    const d = withBlocks([
      { type: 'chip_on_key', x: 0, y: 0, fields: { KEY: 'space' }, inputs: { DO: { block: say({ type: 'text', fields: { TEXT: 'jump' } }) } } },
      { type: 'chip_every', x: 0, y: 200, fields: { MS: 20 }, inputs: { DO: { block: say({ type: 'chip_key_held', fields: { KEY: 'ArrowUp' } }) } } },
    ]);
    const c = d.chips![0];
    expect(listensToKeyboard(c.program!)).toBe(true);
    const source = compileBlocks(B, pythonGenerator, (c.program as Extract<DProgram, { kind: 'blocks' }>).workspace, blockContext(d, c, manifestOf(d, c)));
    const keys = [[], [{ key: 'space', code: 'Space', down: true }, { key: 'ArrowUp', code: 'ArrowUp', down: true }], [{ key: 'ArrowUp', code: 'ArrowUp', down: false }], []];
    const { logs, out } = run(source, 4, {}, (k) => ({ ...reading(k * 0.02), keys: keys[k] }));
    expect(out.flatMap((o) => o.errors)).toEqual([]);
    expect(logs).toEqual(['jump', 'True', 'False', 'False']); // (key events before the timers, at each tick)
  });

  it('stop on the block that failed, and on a block whose wire has gone', async () => {
    const divide = { type: 'math_arithmetic', fields: { OP: 'DIVIDE' }, inputs: { A: num(1), B: num(0) } };
    const zero = await runBlocks(withBlocks([{ type: 'chip_every', x: 0, y: 0, fields: { MS: 20 }, inputs: { DO: { block: say(divide, 'divide') } } }]), 0.1);
    expect(zero.blockErrors).toEqual([{ block: 'divide', message: 'ZeroDivisionError: division by zero' }]);
    const gone = await runBlocks(withBlocks([{ type: 'chip_every', x: 0, y: 0, fields: { MS: 20 }, inputs: { DO: { block: { type: 'chip_motor_set', id: 'motor', fields: { WIRE: 'motor_g7' }, inputs: { VALUE: num(1) } } } } }]), 0.1);
    expect(gone.blockErrors[0].block).toBe('motor');
    expect(gone.blockErrors[0].message).toMatch(/uses wire motor_g7, which chip C1 no longer has/);
  });
});
