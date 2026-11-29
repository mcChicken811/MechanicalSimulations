/**
 * Block programs: the chip's blocks (events, motors, PID controllers, sensors, the chip itself),
 * their Python, the toolbox, and compiling a workspace to Python. They work on whichever Blockly
 * they are given: the page's, loaded by script tag when a block program is edited or run, or the
 * npm package's in Node (the tests). Blocks use the app's display units (°, °/s, rpm); the
 * Python they compile to (calls of `linkage_blocks`, in the stand-in) converts to the topics' SI
 * units. Each statement first says which block it is (`_b(id)`), so an error is shown on its block.
 *
 * @module
 */
import type * as BlocklyNS from 'blockly';
import type { PythonGenerator } from 'blockly/python';
import { type ChipManifest, readTopics } from '../../mechanics/chips/topics';
import { chipLabel, type DChip, type Design, wireName } from '../../mechanics/model';

type Blockly = typeof BlocklyNS;
type Block = BlocklyNS.Block;

/** What compiling and editing a chip's blocks need: its topics, and each PID wire's unit. */
export interface BlockContext {
  manifest: ChipManifest;
  /** Per PID wire, the factor from its controller's quantity in SI to display units (rad → °: 180/π). */
  pidScale: Record<string, number>;
}

/** A block that cannot compile, and why. */
export class BlockError extends Error {
  constructor(
    readonly block: string,
    message: string,
  ) {
    super(message);
  }
}

/** The context for a chip of a design. */
export function blockContext(d: Design, chip: DChip, manifest: ChipManifest): BlockContext {
  const pidScale: Record<string, number> = {};
  for (const w of (d.wires ?? []).filter((x) => x.chip === chip.id && x.to.kind === 'pid')) {
    const g = d.gears.find((x) => x.id === (w.to as { gear: number }).gear);
    const q = g?.motor?.pid?.sensor?.quantity;
    pidScale[wireName(d, w)] = q === 'angle' || q === 'omega' ? 180 / Math.PI : q === 'spin' ? 60 / (2 * Math.PI) : 1;
  }
  return { manifest, pidScale };
}

const EVENT = '#c88330';
const MOTOR = '#4a7fc1';
const PID = '#7b5ce0';
const SENSOR = '#2f9e8f';
const CHIP = '#8a8f98';

/** The event blocks: each a handler. Anything not under one does nothing (Blockly greys it out). */
export const HATS = new Set(['chip_on_start', 'chip_every', 'chip_on_update', 'chip_on_snap', 'chip_on_key']);

/** The keys a key block can name: as the program sees them (`KeyEvent.key`). */
const KEYS: [string, string][] = [['space', 'space'], ['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['←', 'ArrowLeft'], ['→', 'ArrowRight'], ['any key', 'any'], ...[...'abcdefghijklmnopqrstuvwxyz0123456789'].map((c): [string, string] => [c, c])];

/** The context dropdowns are filled from, and wires named in the workspace being loaded (kept even if gone). */
let current: BlockContext = { manifest: { version: 1, chip: 0, namespace: '/chip_c1', rateHz: 100, topics: [] }, pidScale: {} };
let named = new Set<string>();

/** Wires of a kind in the current chip's manifest. */
function wires(kind: 'motor' | 'pid' | 'part' | 'any'): string[] {
  const type = { motor: 'sensor_msgs/JointState', pid: 'linkage_msgs/PidState', part: 'linkage_msgs/BodyState', any: null }[kind];
  return [...new Set(readTopics(current.manifest).filter((t) => !type || t.type === type).map((t) => t.name.replace(/\/state$/, '')))];
}

/** A dropdown of the chip's wires of a kind (and any wire the workspace names that has gone). */
function wireMenu(B: Blockly, kind: 'motor' | 'pid' | 'part' | 'any') {
  return new B.FieldDropdown(() => {
    const have = wires(kind);
    const gone = [...named].filter((n) => !have.includes(n) && !wires('any').includes(n));
    const opts: [string, string][] = [...have.map((n) => [n, n] as [string, string]), ...gone.map((n) => [`${n} (gone)`, n] as [string, string])];
    return opts.length ? opts : [['(no wire)', '']];
  });
}

/** Wire names a workspace's blocks use. */
function wiresNamed(json: unknown): Set<string> {
  const out = new Set<string>();
  JSON.stringify(json ?? {}, (k, v) => {
    if (k === 'WIRE' && typeof v === 'string') out.add(v);
    return v;
  });
  return out;
}

/** Set the chip whose blocks are loaded, edited or compiled next. */
export function useContext(ctx: BlockContext, workspace: unknown) {
  current = ctx;
  named = wiresNamed(workspace);
}

/** Define the chip's blocks and their Python on a Blockly (once). */
export function defineChipBlocks(B: Blockly, py: PythonGenerator) {
  if (B.Blocks['chip_on_start']) return;
  const O = { CALL: 2, ATOMIC: 0 }; // (Python's Order.FUNCTION_CALL and Order.ATOMIC)
  py.addReservedWords('p,_b,rclpy,Program,linkage_blocks');
  py.STATEMENT_PREFIX = '_b(%1)\n';

  const define = (type: string, colour: string, tooltip: string, build: (b: Block) => void, shape: 'hat' | 'statement' | 'number' | 'boolean') => {
    B.Blocks[type] = {
      init(this: Block) {
        build(this);
        this.setColour(colour);
        this.setTooltip(tooltip);
        if (shape === 'statement') {
          this.setPreviousStatement(true);
          this.setNextStatement(true);
        } else if (shape === 'number') this.setOutput(true, 'Number');
        else if (shape === 'boolean') this.setOutput(true, 'Boolean');
        this.setInputsInline(true);
      },
    };
  };
  const field = (b: Block, name: string) => String(b.getFieldValue(name) ?? '');
  const quote = (s: string) => py.quote_(s);

  // ---- events: each compiles to a handler, registered with the program ----
  const hat = (type: string, label: (b: Block) => void, tooltip: string) =>
    define(type, EVENT, tooltip, (b) => {
      label(b);
      b.appendStatementInput('DO');
      (b as unknown as { hat?: string }).hat = 'cap';
    }, 'hat');
  hat('chip_on_start', (b) => b.appendDummyInput().appendField('when the program starts'), 'Runs once, at the chip’s first tick, with its first readings.');
  hat('chip_every', (b) => b.appendDummyInput().appendField('every').appendField(new B.FieldNumber(100, 1, 60000, 1), 'MS').appendField('ms'), 'Runs this often, rounded to whole ticks of the chip.');
  hat('chip_on_update', (b) => b.appendDummyInput().appendField('when').appendField(wireMenu(B, 'any'), 'WIRE').appendField('updates'), 'Runs at each tick the wire brings a reading.');
  hat('chip_on_snap', (b) => b.appendDummyInput().appendField('when').appendField(wireMenu(B, 'any'), 'WIRE').appendField('snaps'), 'Runs once, when the wire snaps.');
  hat('chip_on_key', (b) => b.appendDummyInput().appendField('when key').appendField(new B.FieldDropdown(KEYS), 'KEY').appendField('pressed'), 'Runs at the chip’s next tick after the key is pressed on the page while the run goes (the app’s shortcuts then take Option / Alt).');
  const handler = (b: Block, register: (fn: string) => string) => {
    const fn = py.nameDB_!.getDistinctName(`on_${b.type.replace(/^chip_(on_)?/, '')}`, B.Names.NameType.PROCEDURE);
    const vars = B.Variables.allUsedVarModels(b.workspace).map((v) => py.getVariableName(v.getId()));
    const body = py.statementToCode(b, 'DO') || py.PASS;
    const defs = (py as unknown as { definitions_: Record<string, string> }).definitions_; // (Blockly's generators add theirs so too)
    defs['import_linkage'] = 'from linkage_blocks import Program, _b\nimport rclpy';
    defs['linkage_program'] = 'p = Program()';
    return `def ${fn}():\n${vars.length ? `${py.INDENT}global ${vars.join(', ')}\n` : ''}${body}\n${register(fn)}\n`;
  };
  py.forBlock['chip_on_start'] = (b) => handler(b, (fn) => `p.on_start(${fn})`);
  py.forBlock['chip_every'] = (b) => handler(b, (fn) => `p.every(${Number(field(b, 'MS')) / 1000}, ${fn})`);
  py.forBlock['chip_on_update'] = (b) => handler(b, (fn) => `p.on_update(${quote(field(b, 'WIRE'))}, ${fn})`);
  py.forBlock['chip_on_snap'] = (b) => handler(b, (fn) => `p.on_snap(${quote(field(b, 'WIRE'))}, ${fn})`);
  py.forBlock['chip_on_key'] = (b) => handler(b, (fn) => `p.on_key(${quote(field(b, 'KEY'))}, ${fn})`);

  // ---- motors, PID controllers, parts ----
  const value = (b: Block, name: string) => py.valueToCode(b, name, 99) || '0';
  define('chip_motor_set', MOTOR, 'Sets the torque the motor pushes with (N·m), held until changed; its speed falls off as with a lever.', (b) => {
    b.appendDummyInput().appendField('set motor').appendField(wireMenu(B, 'motor'), 'WIRE').appendField('torque to');
    b.appendValueInput('VALUE').setCheck('Number');
    b.appendDummyInput().appendField('N·m');
  }, 'statement');
  py.forBlock['chip_motor_set'] = (b) => `p.set_motor(${quote(field(b, 'WIRE'))}, ${value(b, 'VALUE')})\n`;
  define('chip_motor_get', MOTOR, 'The motor’s turn in its housing (°), its speed (°/s), or the torque it gives (N·m).', (b) => {
    b.appendDummyInput().appendField('motor').appendField(wireMenu(B, 'motor'), 'WIRE').appendField('’s').appendField(new B.FieldDropdown([['turn (°)', 'position'], ['speed (°/s)', 'velocity'], ['torque (N·m)', 'effort']]), 'FIELD');
  }, 'number');
  py.forBlock['chip_motor_get'] = (b) => [`p.motor(${quote(field(b, 'WIRE'))}, ${quote(field(b, 'FIELD'))})`, O.CALL];
  const scale = (b: Block) => current.pidScale[field(b, 'WIRE')] ?? 1;
  define('chip_pid_set', PID, 'Sets the PID controller’s target, in its quantity’s units (° for an angle, °/s for a turn rate, m, m/s, rpm).', (b) => {
    b.appendDummyInput().appendField('set PID').appendField(wireMenu(B, 'pid'), 'WIRE').appendField('target to');
    b.appendValueInput('VALUE').setCheck('Number');
  }, 'statement');
  py.forBlock['chip_pid_set'] = (b) => `p.set_pid(${quote(field(b, 'WIRE'))}, ${value(b, 'VALUE')}, ${scale(b)})\n`;
  define('chip_pid_get', PID, 'What the PID controller measures, its target and error (its quantity’s units), and the torque it gives (N·m).', (b) => {
    b.appendDummyInput().appendField('PID').appendField(wireMenu(B, 'pid'), 'WIRE').appendField('’s').appendField(new B.FieldDropdown([['measurement', 'measurement'], ['target', 'target'], ['error', 'error'], ['output (N·m)', 'output']]), 'FIELD');
  }, 'number');
  py.forBlock['chip_pid_get'] = (b) => [`p.pid(${quote(field(b, 'WIRE'))}, ${quote(field(b, 'FIELD'))}, ${scale(b)})`, O.CALL];
  define('chip_part_get', SENSOR, 'A sensed part’s position (m), angle (°), velocity (m/s), turn rate (°/s) or a propeller’s spin (rpm).', (b) => {
    b.appendDummyInput().appendField(wireMenu(B, 'part'), 'WIRE').appendField('’s').appendField(new B.FieldDropdown([['x (m)', 'x'], ['y (m)', 'y'], ['angle (°)', 'theta'], ['ẋ (m/s)', 'vx'], ['ẏ (m/s)', 'vy'], ['ω (°/s)', 'omega'], ['spin (rpm)', 'spin']]), 'FIELD');
  }, 'number');
  py.forBlock['chip_part_get'] = (b) => [`p.part(${quote(field(b, 'WIRE'))}, ${quote(field(b, 'FIELD'))})`, O.CALL];

  // ---- the chip ----
  define('chip_key_held', CHIP, 'Whether the key is held down on the page, as of the chip’s last tick.', (b) => b.appendDummyInput().appendField('key').appendField(new B.FieldDropdown(KEYS), 'KEY').appendField('held?'), 'boolean');
  py.forBlock['chip_key_held'] = (b) => [`p.key_held(${quote(field(b, 'KEY'))})`, O.CALL];
  define('chip_time', CHIP, 'Simulated time since Play (s).', (b) => b.appendDummyInput().appendField('time (s)'), 'number');
  py.forBlock['chip_time'] = () => ['p.time()', O.CALL];
  define('chip_connected', CHIP, 'Whether the wire is still whole.', (b) => b.appendDummyInput().appendField(wireMenu(B, 'any'), 'WIRE').appendField('connected?'), 'boolean');
  py.forBlock['chip_connected'] = (b) => [`p.connected(${quote(field(b, 'WIRE'))})`, O.CALL];
  define('chip_say', CHIP, 'Writes a line in the chip’s console.', (b) => {
    b.appendDummyInput().appendField('say');
    b.appendValueInput('VALUE');
    b.appendDummyInput().appendField('to the console');
  }, 'statement');
  py.forBlock['chip_say'] = (b) => `p.say(${value(b, 'VALUE')})\n`;
  define('chip_param', CHIP, 'A parameter, set in the chip’s inspector: its default until it is.', (b) => {
    b.appendDummyInput().appendField('parameter').appendField(new B.FieldTextInput('gain', (v) => (/^[A-Za-z]\w*$/.test(v) ? v : null)), 'NAME').appendField('default').appendField(new B.FieldNumber(1), 'DEFAULT');
  }, 'number');
  py.forBlock['chip_param'] = (b) => [`p.param(${quote(field(b, 'NAME'))}, ${Number(field(b, 'DEFAULT'))})`, O.CALL];
}

/** The toolbox: the chip's blocks first, then Blockly's own. */
export const TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    { kind: 'category', name: 'Events', colour: EVENT, contents: ['chip_on_start', 'chip_every', 'chip_on_update', 'chip_on_snap', 'chip_on_key'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Motors', colour: MOTOR, contents: [{ kind: 'block', type: 'chip_motor_set', inputs: { VALUE: { shadow: { type: 'math_number', fields: { NUM: 0 } } } } }, { kind: 'block', type: 'chip_motor_get' }] },
    { kind: 'category', name: 'PID', colour: PID, contents: [{ kind: 'block', type: 'chip_pid_set', inputs: { VALUE: { shadow: { type: 'math_number', fields: { NUM: 0 } } } } }, { kind: 'block', type: 'chip_pid_get' }] },
    { kind: 'category', name: 'Sensors', colour: SENSOR, contents: [{ kind: 'block', type: 'chip_part_get' }] },
    { kind: 'category', name: 'Chip', colour: CHIP, contents: [{ kind: 'block', type: 'chip_time' }, { kind: 'block', type: 'chip_connected' }, { kind: 'block', type: 'chip_key_held' }, { kind: 'block', type: 'chip_say', inputs: { VALUE: { shadow: { type: 'text', fields: { TEXT: 'hello' } } } } }, { kind: 'block', type: 'chip_param' }] },
    { kind: 'sep' },
    { kind: 'category', name: 'Logic', categorystyle: 'logic_category', contents: ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean', 'logic_ternary'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Loops', categorystyle: 'loop_category', contents: ['controls_repeat_ext', 'controls_whileUntil', 'controls_for', 'controls_forEach', 'controls_flow_statements'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Math', categorystyle: 'math_category', contents: ['math_number', 'math_arithmetic', 'math_single', 'math_trig', 'math_constant', 'math_round', 'math_modulo', 'math_constrain', 'math_random_float', 'math_atan2'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Text', categorystyle: 'text_category', contents: ['text', 'text_join', 'text_length'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Lists', categorystyle: 'list_category', contents: ['lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_length'].map((type) => ({ kind: 'block', type })) },
    { kind: 'category', name: 'Variables', categorystyle: 'variable_category', custom: 'VARIABLE' },
    { kind: 'category', name: 'Functions', categorystyle: 'procedure_category', custom: 'PROCEDURE' },
  ],
};

/**
 * A block program's Python. Blocks outside an event block do nothing (disabled); a block naming a
 * wire the chip no longer has stops the compile with a `BlockError` on it.
 */
export function compileBlocks(B: Blockly, py: PythonGenerator, workspace: unknown, ctx: BlockContext): string {
  defineChipBlocks(B, py);
  useContext(ctx, workspace);
  const ws = new B.Workspace();
  try {
    B.serialization.workspaces.load((workspace ?? {}) as Parameters<typeof B.serialization.workspaces.load>[0], ws);
    const have = wires('any');
    for (const b of ws.getAllBlocks(false)) {
      const w = b.getField('WIRE')?.getValue();
      if (typeof w === 'string' && !have.includes(w)) throw new BlockError(b.id, w ? `it uses wire ${w}, which chip ${chipLabel(ctx.manifest.chip)} no longer has` : `it needs a wire, and chip ${chipLabel(ctx.manifest.chip)} has none of its kind`);
    }
    for (const b of ws.getTopBlocks(false)) if (!HATS.has(b.type)) b.setDisabledReason(true, 'orphan');
    const code = py.workspaceToCode(ws).trimEnd();
    const head = code.includes('p = Program()') ? '' : 'from linkage_blocks import Program\nimport rclpy\n\np = Program()\n'; // (no event blocks yet)
    return `${head}${code}\n\nrclpy.spin(p)\n`;
  } finally {
    ws.dispose();
  }
}

/** A program that stops at once on a block, with why (for a workspace that does not compile). */
export function failingProgram(e: unknown): string {
  const block = e instanceof BlockError ? e.block : null;
  const why = e instanceof Error ? e.message : String(e);
  return `from linkage_blocks import _b\n${block ? `_b(${JSON.stringify(block)})\n` : ''}raise RuntimeError(${JSON.stringify(`This block cannot run: ${why}`)})\n`;
}

/** A new block program for a chip: every tick, its first motor's torque or controller's target set to 0. */
export function blocksTemplate(manifest: ChipManifest): unknown {
  useContext({ manifest, pidScale: {} }, null);
  const motor = wires('motor')[0];
  const pid = wires('pid')[0];
  const action = motor
    ? { type: 'chip_motor_set', fields: { WIRE: motor }, inputs: { VALUE: { shadow: { type: 'math_number', fields: { NUM: 0 } } } } }
    : pid
      ? { type: 'chip_pid_set', fields: { WIRE: pid }, inputs: { VALUE: { shadow: { type: 'math_number', fields: { NUM: 0 } } } } }
      : { type: 'chip_say', inputs: { VALUE: { shadow: { type: 'text', fields: { TEXT: 'hello' } } } } };
  return { blocks: { languageVersion: 0, blocks: [{ type: 'chip_every', x: 30, y: 30, fields: { MS: Math.round(1000 / manifest.rateHz) }, inputs: { DO: { block: action } } }] } };
}

/** The parameters a block program's blocks name, with their defaults. */
export function blockParameters(workspace: unknown): { name: string; default: string }[] {
  const out: { name: string; default: string }[] = [];
  JSON.stringify(workspace ?? {}, (_k, v) => {
    if (v && typeof v === 'object' && (v as { type?: string }).type === 'chip_param') {
      const f = (v as { fields?: { NAME?: string; DEFAULT?: number } }).fields ?? {};
      if (f.NAME && !out.some((p) => p.name === f.NAME)) out.push({ name: f.NAME, default: String(f.DEFAULT ?? 1) });
    }
    return v;
  });
  return out;
}
