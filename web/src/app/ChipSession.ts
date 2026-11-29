/**
 * The page's side of the chips during a run: when a run with chips starts, it makes their
 * `ChipBank` (with the runtime for their programs, once there is one) and puts it in the run as
 * its step gate; it follows the run into new simulators; and it turns what happens to the chips
 * into messages, sounds and the chips' status lights.
 *
 * @module
 */
import type { Cue } from '../audio/sound';
import { ChipBank, type ChipEvent, type ChipStatus } from '../mechanics/chips/ChipBank';
import type { ChipRuntime, CompiledProgram } from '../mechanics/chips/runtime';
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
  /** What runs the chips' programs; null until there is one (programs then don't run). */
  runtime: ChipRuntime | null = null;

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
    this.bank = new ChipBank(d, sim, this.runtime, this.programs(d));
    this.bank.on((e) => this.shown(e));
    this.app.session.gate = this.bank;
  }

  private stop() {
    this.bank?.dispose();
    this.bank = null;
    this.app.session.gate = null;
  }

  /** The chips' programs, ready to run: none until there is a runtime for them. */
  private programs(_d: Design): Map<number, CompiledProgram> {
    return new Map();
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
