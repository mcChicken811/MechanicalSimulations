/**
 * The page's side of the chips during a run: when a run with chips starts, it makes their
 * `ChipBank`, with each chip's program on the runtime for its kind (trained policies in
 * TypeScript, Python in the chips' worker), and puts it in the run as its step gate; it follows the
 * run into new simulators; it keeps each chip's console; and it turns what happens to the chips
 * into messages, sounds and the chips' status lights. It asks before running programs that came
 * in a design file, and pauses the run if a program stops answering.
 *
 * @module
 */
import type { Cue } from '../audio/sound';
import { ChipBank, type ChipEvent, type ChipStatus } from '../mechanics/chips/ChipBank';
import type { ChipError, ChipGraph, ChipRuntime, CompiledProgram, KeyEvent } from '../mechanics/chips/runtime';
import { chipLabel, type DChip, type Design, wireName } from '../mechanics/model';
import { compileProgram, listensToKeyboard, policyDoc, runsInPython } from '../programs/ChipProgram';
import { blockContext } from '../programs/blocks/blocks';
import { manifestOf } from '../mechanics/chips/topics';
import { PolicyRuntime } from '../programs/PolicyRuntime';
import { ProgramTrust } from '../programs/ProgramTrust';
import { PyodideRuntime } from '../programs/PyodideRuntime';
import { RoutingRuntime } from '../programs/RoutingRuntime';
import type { Messages } from '../ui/messages';
import type { SimulationSession } from './SimulationSession';

/** What the chips' session needs from the rest of the app. */
export interface ChipSessionApp {
  readonly design: Design;
  /** The run waits for the chips' Python to load ('Loading Python script…'), or no longer (null): the cursor says so. */
  readonly loading: (text: string | null) => void;
  readonly messages: Messages;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
  /** The run's speed (1: real time). */
  readonly speed: number;
  /** Ask whether to run programs that came in a design file (the chips named); true to run them. */
  readonly askToRun: (chips: string[]) => Promise<boolean>;
  /** A chip's console changed (its inspector shows it). */
  readonly consoleChanged: (chip: number) => void;
  /** A chip's program stopped with an error (the program panel shows where). */
  readonly programStopped: (e: ChipError) => void;
  /** A chip's ROS graph changed, or one of its wires snapped (its inspector shows the graph while it runs). */
  readonly graphChanged: (chip: number) => void;
}

/** A line in a chip's console. */
export interface ConsoleLine {
  level: 'info' | 'warn' | 'error';
  text: string;
}

/** Lines kept per chip. */
const CONSOLE_LINES = 500;

/** The chips of the run, for the page. */
export class ChipSession {
  /** The chips of the run in progress; null with no run, or no chips. */
  bank: ChipBank | null = null;
  /** Whether the user is being asked whether to run a file's programs. */
  private asking = false;
  /** What `loading` was last told. */
  private loadingTold: string | null = null;
  /** Whether a program in the run in progress listens to the keyboard (`/keyboard`). */
  listening = false;
  /** The programs trusted in this browser. */
  readonly trust = new ProgramTrust();
  private python: PyodideRuntime | null = null;
  private runtime: ChipRuntime | null = null;
  private readonly consoles = new Map<number, ConsoleLine[]>();
  /** Each chip's ROS graph in the run in progress, as its program last reported it. */
  private readonly graphs = new Map<number, ChipGraph>();
  /** Real time and simulated time, sampled each frame, and whether the run was held at a tick. */
  private samples: { wall: number; t: number; held: boolean }[] = [];

  constructor(private readonly app: ChipSessionApp) {
    app.session.on('started', () => this.start());
    app.session.on('rebuilt', () => this.bank?.rebind(this.app.design, this.app.session.sim!));
    app.session.on('stopped', () => this.stop());
  }

  /** A chip's status light. */
  status(chip: number): ChipStatus {
    return this.bank?.status(chip) ?? 'idle';
  }

  /** A wire's stretch while running (Infinity once snapped); NaN while editing. */
  wireStretch(wire: number): number {
    return this.bank?.wires.stretch(wire) ?? NaN;
  }

  /** A chip's ROS graph in the run in progress: null with no run, or before its program has made its nodes. */
  graph(chip: number): ChipGraph | null {
    return this.graphs.get(chip) ?? null;
  }

  /** Whether a wire has snapped in the run in progress. */
  snapped(wire: number): boolean {
    return this.bank?.wires.snapped.has(wire) ?? false;
  }

  /** A chip's console: what its program printed and logged, and its errors, this run and the last. */
  console(chip: number): readonly ConsoleLine[] {
    return this.consoles.get(chip) ?? [];
  }

  clearConsole(chip: number) {
    this.consoles.delete(chip);
    this.app.consoleChanged(chip);
  }

  /**
   * What the run is waiting on while the chips' Python programs load (Python itself the first time):
   * 'Loading Python script…'; null when it is not (or is waiting on the user, asked whether to run a
   * file's programs).
   */
  private loadingText(): string | null {
    const s = this.app.session;
    if (!this.bank || !s.sim || s.replay || this.asking) return null;
    const bank = this.bank;
    return (this.app.design.chips ?? []).some((c) => c.program && runsInPython(c.program) && bank.status(c.id) === 'loading') ? 'Loading Python script…' : null;
  }

  /** "chips: 0.6× real time" when the programs hold the run back; blank otherwise. */
  realTimeText(): string {
    const s = this.app.session;
    if (!this.timing()) {
      this.samples.length = 0;
      return '';
    }
    const now = performance.now() / 1000;
    this.samples.push({ wall: now, t: s.sim!.t, held: s.held });
    while (this.samples.length > 2 && now - this.samples[1].wall > 2) this.samples.shift();
    const first = this.samples[0];
    if (now - first.wall < 1 || !this.samples.some((x) => x.held)) return '';
    const f = (s.sim!.t - first.t) / ((now - first.wall) * this.app.speed);
    return f < 0.95 ? `chips: <b>${f.toFixed(f < 0.1 ? 2 : 1)}×</b> real time` : '';
  }

  /** Whether the run's pace is being measured: Python chips running, none still loading. */
  private timing(): boolean {
    const s = this.app.session;
    if (!this.bank || !this.python || !s.running || !s.sim) return false;
    return !(this.app.design.chips ?? []).some((c) => this.bank!.status(c.id) === 'loading');
  }

  private start() {
    const d = this.app.design;
    const sim = this.app.session.sim;
    if (!sim || !d.chips?.length || this.app.session.replay) return; // (a replay runs no chips: it is a record)
    const programs = this.programs(d);
    this.runtime = programs.size ? this.runtimeFor(d, programs) : null;
    for (const id of programs.keys()) this.consoles.delete(id);
    this.listening = (d.chips ?? []).some((c) => programs.has(c.id) && !!c.program && listensToKeyboard(c.program));
    this.bank = new ChipBank(d, sim, this.runtime, programs);
    this.bank.on((e) => this.shown(e));
    this.graphs.clear();
    for (const ch of d.chips ?? []) this.policyGraph(ch, programs);
    this.app.session.gate = this.bank;
    this.loadingChanged();
  }

  /** A policy's ROS graph, known before it runs: one node, what it observes in, what it commands out, at every tick. */
  private policyGraph(ch: DChip, programs: Map<number, unknown>) {
    const doc = ch.program?.kind === 'policy' && programs.has(ch.id) ? policyDoc(ch.program) : null;
    if (doc) this.setGraph({ chip: ch.id, nodes: [{ name: 'policy', subscribes: [...new Set(doc.observations.map((o) => o.topic))], publishes: doc.actions.map((a) => a.topic), timers: [] }] });
  }

  /** Tell the cursor when the run starts or stops waiting for the chips' Python to load. */
  private loadingChanged() {
    const text = this.loadingText();
    if (text === this.loadingTold) return;
    this.loadingTold = text;
    this.app.loading(text);
  }

  /** A key pressed or released on the page: the run's chips have it at their next ticks. */
  key(e: KeyEvent) {
    this.bank?.key(e);
  }

  private setGraph(g: ChipGraph) {
    this.graphs.set(g.chip, g);
    this.app.graphChanged(g.chip);
  }

  private stop() {
    this.listening = false;
    const had = [...this.graphs.keys()];
    this.graphs.clear();
    for (const chip of had) this.app.graphChanged(chip);
    this.bank?.dispose();
    this.bank = null;
    void this.runtime?.reset(); // (the programs end; Python stays loaded for the next Play)
    this.runtime = null;
    this.app.session.gate = null;
    this.loadingChanged();
  }

  /** The runtime for each chip's program: policies in TypeScript, Python programs in the worker. */
  private runtimeFor(d: Design, programs: ReadonlyMap<number, CompiledProgram>): ChipRuntime {
    const route = new Map<number, ChipRuntime>();
    let policies: PolicyRuntime | null = null;
    for (const id of programs.keys()) {
      const p = d.chips!.find((c) => c.id === id)!.program!;
      route.set(id, runsInPython(p) ? this.pythonRuntime() : (policies ??= new PolicyRuntime()));
    }
    return new RoutingRuntime(route);
  }

  /** The chips' Python, made the first time a run needs it. */
  private pythonRuntime(): PyodideRuntime {
    return (this.python ??= new PyodideRuntime({
      ask: () => this.askUntrusted(),
      stage: (s) => {
        if (s === 'python') this.app.messages.notify('Loading Python for the chips’ programs (the first time: about 13 MB, then kept)…');
      },
    }));
  }

  /** Ask about programs not trusted in this browser (from a design file) before they first run. */
  private async askUntrusted(): Promise<boolean> {
    const chips = (this.app.design.chips ?? []).filter((c) => c.program && runsInPython(c.program) && !this.trust.trusted(c.program));
    if (!chips.length) return true;
    this.asking = true;
    this.loadingChanged(); // (waiting on the user now, not on loading)
    try {
      const ok = await this.app.askToRun(chips.map((c) => chipLabel(c.id)));
      if (ok) this.trust.trust(...chips.map((c) => c.program));
      return ok;
    } finally {
      this.asking = false;
      this.loadingChanged();
    }
  }

  /** The chips' programs, as their runtimes run them (a block program compiles as it loads). */
  private programs(d: Design): Map<number, CompiledProgram> {
    const out = new Map<number, CompiledProgram>();
    for (const c of d.chips ?? []) {
      const p = c.program && compileProgram(c.program, c.program.kind === 'blocks' ? blockContext(d, c, manifestOf(d, c)) : undefined);
      if (p) out.set(c.id, p);
      else if (c.program) this.app.messages.notify(`Chip ${chipLabel(c.id)}'s ${c.program.kind} program cannot run in this version.`);
    }
    return out;
  }

  private say(chip: number, ...lines: ConsoleLine[]) {
    const list = this.consoles.get(chip) ?? [];
    list.push(...lines);
    if (list.length > CONSOLE_LINES) list.splice(0, list.length - CONSOLE_LINES);
    this.consoles.set(chip, list);
    this.app.consoleChanged(chip);
  }

  /** What happened to the chips, shown on the page. */
  private shown(e: ChipEvent) {
    if (e.kind === 'status') this.loadingChanged();
    else if (e.kind === 'wire-snapped') this.wiresSnapped(e.wires);
    else if (e.kind === 'graph') this.setGraph(e.graph);
    else if (e.kind === 'log') this.say(e.log.chip, { level: e.log.level, text: e.log.text });
    else if (e.kind === 'error') this.crashed(e.error);
  }

  /** Wires snapped: said, heard, and their chips' graphs redrawn. */
  private wiresSnapped(wires: readonly number[]) {
    const d = this.app.design;
    const wire = (id: number) => d.wires?.find((x) => x.id === id);
    const names = wires.flatMap((id) => (wire(id) ? [`${wireName(d, wire(id)!)} of chip ${chipLabel(wire(id)!.chip)}`] : []));
    const one = wires.length === 1;
    this.app.messages.notify(`Wire ${names.join(' and ')} snapped: stretched past ${one ? 'its' : 'their'} length. Nothing passes along ${one ? 'it' : 'them'} until Reset.`);
    this.app.sfx('snap');
    for (const chip of new Set(wires.flatMap((id) => wire(id)?.chip ?? []))) this.app.graphChanged(chip);
  }

  /** A chip's program stopped: its traceback in its console, and said; a stuck one pauses the run. */
  private crashed(err: ChipError) {
    this.say(err.chip, ...(err.traceback || err.message).trimEnd().split('\n').map((text) => ({ level: 'error' as const, text })));
    this.app.programStopped(err);
    const where = err.line ? ` at line ${err.line}` : err.block ? ' in a block (marked in Edit blocks…)' : '';
    if (err.stuck) {
      this.app.session.pause();
      this.app.messages.notify(`Chip ${chipLabel(err.chip)}'s program stopped: ${err.message}. The run is paused; Reset, then Play, starts the programs again.`, 'error');
    } else this.app.messages.notify(`Chip ${chipLabel(err.chip)}'s program stopped${where}: ${err.message}. What it drives is cut off.`);
    this.app.sfx('error');
  }
}
