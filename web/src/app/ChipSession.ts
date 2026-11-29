/**
 * The page's side of the chips during a run: when a run with chips starts, it makes their
 * `ChipBank` (with the runtime for their programs: trained policies, so far) and puts it in the run as
 * its step gate; it follows the run into new simulators; and it turns what happens to the chips
 * into messages, sounds and the chips' status lights.
 *
 * @module
 */
import type { Cue } from '../audio/sound';
import { ChipBank, type ChipEvent, type ChipStatus } from '../mechanics/chips/ChipBank';
import type { ChipRuntime, CompiledProgram } from '../mechanics/chips/runtime';
import { compileProgram } from '../programs/ChipProgram';
import { PolicyRuntime } from '../programs/PolicyRuntime';
import { chipLabel, type Design, wireName } from '../mechanics/model';
import type { Messages } from '../ui/messages';
import type { SimulationSession } from './SimulationSession';

/** What the chips' session needs from the rest of the app. */
export interface ChipSessionApp {
  readonly design: Design;
  readonly messages: Messages;
  readonly session: SimulationSession;
  readonly sfx: (c: Cue) => void;
}

/** The chips of the run, for the page. */
export class ChipSession {
  /** The chips of the run in progress; null with no run, or no chips. */
  bank: ChipBank | null = null;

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

  private start() {
    const d = this.app.design;
    const sim = this.app.session.sim;
    if (!sim || !d.chips?.length || this.app.session.replay) return; // (a replay runs no chips: it is a record)
    const programs = this.programs(d);
    const runtime: ChipRuntime | null = programs.size ? new PolicyRuntime() : null;
    this.bank = new ChipBank(d, sim, runtime, programs);
    this.bank.on((e) => this.shown(e));
    this.app.session.gate = this.bank;
  }

  private stop() {
    this.bank?.dispose();
    this.bank = null;
    this.app.session.gate = null;
  }

  /** The chips' programs a runtime can run (policies, so far; a Python program waits for chips phase C3). */
  private programs(d: Design): Map<number, CompiledProgram> {
    const out = new Map<number, CompiledProgram>();
    for (const c of d.chips ?? []) {
      const p = c.program && compileProgram(c.program);
      if (p) out.set(c.id, p);
      else if (c.program) this.app.messages.notify(`Chip ${chipLabel(c.id)}'s ${c.program.kind} program cannot run in this version (only trained policies can, so far).`);
    }
    return out;
  }

  /** What happened to the chips, shown on the page. */
  private shown(e: ChipEvent) {
    const d = this.app.design;
    if (e.kind === 'wire-snapped') {
      const names = e.wires.flatMap((id) => {
        const w = d.wires?.find((x) => x.id === id);
        return w ? [`${wireName(d, w)} of chip ${chipLabel(w.chip)}`] : [];
      });
      const one = e.wires.length === 1;
      this.app.messages.notify(`Wire ${names.join(' and ')} snapped: stretched past ${one ? 'its' : 'their'} length. Nothing passes along ${one ? 'it' : 'them'} until Reset.`);
      this.app.sfx('snap');
    } else if (e.kind === 'error') {
      this.app.messages.notify(`Chip ${chipLabel(e.error.chip)}'s program stopped${e.error.line ? ` at line ${e.error.line}` : ''}: ${e.error.message}. What it drives is cut off.`);
      this.app.sfx('error');
    }
  }
}
