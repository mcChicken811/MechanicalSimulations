/**
 * A simulation run: starting it from the current derivation, playing and pausing, stepping it in
 * real time with the chosen integrator, rebuilding it when a setting changes, bars breaking
 * past the bending threshold (the run carries on with the pieces), and stopping it (Reset).
 * The editing side listens for its events.
 *
 * @module
 */
import { peak } from '../mechanics/beam';
import type { StepGate } from '../mechanics/chips/ChipBank';
import type { RecordedEpisode } from '../mechanics/run/episode';
import { ReplayDriver } from './ReplayDriver';
import { breakBars, breakPoints } from '../mechanics/fracture';
import { RunCore } from '../mechanics/run/RunCore';
import { bodyName, cloneDesign, type Design, gearName, pointLabel } from '../mechanics/model';
import { type FrictionSettings, type Heat, type Integrator, INTEGRATORS, Simulator } from '../mechanics/simulate';
import { $ } from '../ui/dom';
import type { Messages } from '../ui/messages';
import type { Selection, Vec } from '../render/render';
import type { Cue } from '../audio/sound';
import type { BeamAnalysis } from './BeamAnalysis';
import type { Deriver } from './Deriver';
import type { History } from './History';

/** How the equations are stepped: the integrator, its step (s; the adaptive one's largest) and the adaptive one's tolerance (remembered). */
export const INTEGRATOR_KEY = 'linkage-lab:integrator';

/** Whether a simulation's state is all numbers (not blown up). */
export const finiteState = (s: Simulator) => s.q.every(Number.isFinite) && s.qd.every(Number.isFinite);

// ---- bars that break (the side panel's Bars break at |M| ≥) ----
export const BREAK_KEY = 'linkage-lab:breaking';

/** What happens to a run: started, stopped (Reset), Play / Pause pressed, or carried on in a new simulator (a setting changed, bars broke). */
export type SessionEvent = 'started' | 'stopped' | 'toggled' | 'rebuilt';

/** What a run needs from the rest of the app. */
export interface SimulationSessionApp {
  readonly beamAnalysis: BeamAnalysis;
  readonly belowGround: () => boolean;
  readonly deriver: Deriver;
  design: Design;
  readonly friction: FrictionSettings;
  grab: { a: number; b: number; s: number; gear?: { id: number; u: number; v: number } } | null;
  readonly history: History;
  readonly messages: Messages;
  readonly mouseWorld: Vec;
  readonly persistable: () => Design;
  readonly recordState: () => void;
  readonly recordTrail: (s: Simulator) => void;
  readonly refreshControls: () => void;
  readonly renderInspector: () => void;
  readonly resetHistory: () => void;
  selection: Selection | null;
  readonly selectionExists: (s: Selection) => boolean;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
  readonly sfx: (c: Cue) => void;
  readonly trail: { id: number; xs: Float64Array<ArrayBuffer>; ys: Float64Array<ArrayBuffer>; ts: Float64Array<ArrayBuffer>; start: number; n: number; };
}

/** The simulation run, if any, and how it is stepped. */
export class SimulationSession {
  /** The run's setup and its simulator, while there is a run. */
  core: RunCore | null = null;
  /** What may hold the run at a point in simulated time before a step (the chips' ticks); null for nothing. */
  gate: StepGate | null = null;
  /** A recorded episode being replayed in place of simulating, if one is. */
  replay: ReplayDriver | null = null;
  /** The gate's promise the run is waiting on, if any. */
  private waiting: Promise<void> | null = null;
  private readonly listeners: [SessionEvent, () => void][] = [];
  readonly stepping: { integrator: Integrator; h: number; tolerance: number };
  /** Simulated time owed to the clock (s): carried from frame to frame, so any step keeps real time. */
  debt: number = 0;
  positions: Map<number, Vec> = new Map<number, Vec>();
  gearAngles: Map<number, number> = new Map<number, number>();
  motorAngles: Map<number, number> = new Map<number, number>();
  spinAngles: Map<number, number> = new Map<number, number>();
  running: boolean = false;
  error: string | null = null;
  heat: Heat;
  /** Call after every edit of the design. */
  /**
   * Bars broken in this run (see mechanics/fracture.ts): the design as drawn, before the first
   * break, while the running copy has the pieces. Reset brings it back.
   */
  unbroken: Design | null = null;
  readonly breaking: { on: boolean; at: number };
  readonly breakBox: HTMLInputElement;
  readonly breakAt: HTMLInputElement;

  constructor(private readonly app: SimulationSessionApp) {
    this.stepping = (() => {
      const out = { integrator: 'rk4' as Integrator, h: 1e-3, tolerance: 1e-6 };
      try {
        const v = JSON.parse(localStorage.getItem(INTEGRATOR_KEY) ?? '');
        if (v.integrator in INTEGRATORS) out.integrator = v.integrator;
        if (Number.isFinite(v.h) && v.h >= 1e-5 && v.h <= 0.05) out.h = v.h;
        if (Number.isFinite(v.tolerance) && v.tolerance > 0) out.tolerance = v.tolerance;
      } catch {
        /* the defaults */
      }
      return out;
    })();
    this.heat = { joints: new Map(), meshes: new Map(), racks: new Map() };
    this.breaking = (() => {
      try {
        const v = JSON.parse(localStorage.getItem(BREAK_KEY) ?? '');
        if (typeof v.on === 'boolean' && Number.isFinite(v.at) && v.at > 0) return v;
      } catch {
        /* the default */
      }
      return { on: false, at: 2 };
    })();
    this.breakBox = $<HTMLInputElement>('#breakable');
    this.breakAt = $<HTMLInputElement>('#break-at');
    this.breakBox.checked = this.breaking.on;
    this.breakAt.value = String(this.breaking.at);
    this.breakBox.addEventListener('change', () => {
      this.breaking.on = this.breakBox.checked;
      this.saveBreaking();
    });
    this.breakAt.addEventListener('change', () => {
      const v = parseFloat(this.breakAt.value);
      if (Number.isFinite(v) && v > 0) this.breaking.at = v;
      this.saveBreaking();
    });
  }

  /** The run's simulator, while there is a run. */
  get sim(): Simulator | null {
    return this.core?.sim ?? null;
  }

  start() {
    this.app.deriver.now();
    if (!this.app.deriver.derivation || this.app.deriver.derivation.coords.length === 0) {
      this.error = 'Nothing can move yet: draw a bar attached to something that is not fully pinned.';
      return;
    }
    this.core = new RunCore(this.app.design, this.app.deriver.derivation, { damping: this.app.settings.damping, friction: this.app.friction });
    const sim = this.core.sim;
    this.debt = 0;
    this.waiting = null;
    this.app.resetHistory();
    this.app.recordState();
    for (const c of sim.controllers)
      if (c.sign === 0) this.app.messages.notify(`${gearName(this.app.design, c.motor)}'s motor cannot move what its PID controller measures here, so the controller does nothing. Set its pushing direction to Forward or Reverse to drive it anyway.`);
    if (sim.ground && this.app.belowGround()) this.app.messages.notify('Some joints start below the ground, so it pushes them up.');
    this.positions = sim.jointPositions();
    this.heat = sim.heat();
    this.gearAngles = sim.gearAngles();
    this.motorAngles = sim.motorAngles();
    this.spinAngles = sim.spinAngles();
    this.error = null;
    this.running = true;
    this.emit('started');
  }

  stop() {
    this.core = null;
    this.replay = null;
    this.waiting = null;
    if (this.unbroken) {
      // the bars as drawn again (keeping what was edited while it ran)
      this.app.design = this.app.persistable();
      this.unbroken = null;
      if (this.app.selection && !this.app.selectionExists(this.app.selection)) this.app.selection = null;
      this.app.deriver.schedule();
      this.app.renderInspector();
    }
    this.app.resetHistory();
    this.running = false;
    this.error = null;
    this.emit('stopped');
  }

  /**
   * Replay a recorded episode on a run of its design (set up with the settings it was trained
   * with): Play, Pause, Step and Reset work it as a run; measurements and graphs show its record.
   */
  startReplay(core: RunCore, episode: RecordedEpisode, label: string) {
    if (this.sim) this.stop();
    this.core = core;
    this.replay = new ReplayDriver(episode, label, (f) => this.app.history.recordFrame(f), () => this.app.resetHistory());
    this.debt = 0;
    this.waiting = null;
    this.app.resetHistory();
    this.replay.show(core.sim);
    this.showState(core.sim.q);
    this.error = null;
    this.running = true;
    this.emit('started');
  }

  /** Whether the run is held at a gate (a chip's tick not yet answered). */
  get held(): boolean {
    return this.waiting !== null;
  }

  /** Pause the run, as the Pause button does. */
  pause() {
    if (!this.running) return;
    this.running = false;
    this.app.refreshControls();
    this.emit('toggled');
  }

  /** Play (starting a run if there is none) or pause; a replay at its end starts again. */
  togglePlay() {
    if (!this.sim) this.start();
    else if (this.replay?.ended && !this.running) {
      this.replay.restart(this.sim);
      this.running = true;
    } else this.running = !this.running;
    this.app.sfx(this.running ? 'play' : 'pause');
    this.emit('toggled');
  }

  /** Call f when a run starts, when it stops (Reset: back to editing), or when Play / Pause is pressed. */
  on(event: SessionEvent, f: () => void) {
    this.listeners.push([event, f]);
  }

  private emit(event: SessionEvent) {
    for (const [e, f] of this.listeners) if (e === event) f();
  }

  /** Re-derive with new settings while keeping the current state (coordinates are unchanged). */
  rebuild() {
    this.app.deriver.now();
    if (!this.core || !this.app.deriver.derivation) return;
    if (this.app.deriver.derivation.coords.length !== this.core.sim.q.length) this.app.resetHistory(); // a different mechanism: its history no longer applies
    this.core.design = this.app.design;
    this.core.setSettings({ damping: this.app.settings.damping, friction: this.app.friction });
    this.core.rebuild(this.app.deriver.derivation);
    this.emit('rebuilt');
  }

  /**
   * Hold the run until a gate opens, then step on through the time owed, within this frame (a
   * worker answers in well under a frame); a reply for a run since stopped does nothing.
   */
  private wait(gate: Promise<void>) {
    this.waiting = gate;
    void gate.then(() => {
      if (this.waiting !== gate) return;
      this.waiting = null;
      if (this.running) this.advance(0);
    });
  }

  /** The solver could not take a step: stop, and say why. */
  private stepFailed() {
    this.running = false;
    this.error = 'The solver hit a singular configuration (for example a fully stretched loop). Press Reset to edit.';
    this.app.sfx('error');
    this.app.refreshControls();
  }

  advance(seconds: number) {
    if (!this.sim) return;
    if (this.replay) {
      // a recorded episode: nothing is simulated
      const more = this.replay.advance(this.sim, seconds);
      this.showState(this.sim.q);
      if (!more) {
        this.running = false;
        this.app.refreshControls();
      }
      return;
    }
    const h = this.stepping.h;
    if (this.waiting) {
      // held at a gate (a chip's tick): the time is owed, and stepping resumes when it opens
      this.debt = Math.min(this.debt + seconds, 0.1);
      return;
    }
    this.sim.integrator = this.stepping.integrator;
    this.sim.tolerance = this.stepping.tolerance;
    // whole steps of h for the time this frame stands for (and what was left over), at most 0.1 s of them
    this.debt += seconds;
    let steps = Math.floor(this.debt / h + 1e-9);
    this.debt -= steps * h;
    const most = Math.min(4000, Math.ceil(0.1 / h));
    if (steps > most) [steps, this.debt] = [most, 0]; // falling behind: let it go rather than catch up
    this.sim.damping = this.app.settings.damping;
    this.sim.grab = this.app.grab ? { ...this.app.grab, target: this.app.mouseWorld, stiffness: this.app.settings.stiffness } : null;
    for (let i = 0; i < steps; i++) {
      if (this.gate) {
        const open = this.gate.before(this.sim, h);
        if (open !== true) {
          this.debt += (steps - i) * h;
          this.wait(open);
          break;
        }
      }
      if (this.app.trail.id >= 0) this.app.recordTrail(this.sim);
      if (!this.sim.step(h)) {
        this.stepFailed();
        break;
      }
    }
    if (this.app.trail.id >= 0) this.app.recordTrail(this.sim);
    if (!this.sim) return;
    if (!finiteState(this.sim)) {
      // blown up: stop rather than carry NaN into the drawing, the forces and the sound
      this.running = false;
      this.error = 'The simulation became unstable (its state is no longer finite). Press Reset to edit.';
      this.app.sfx('error');
      this.app.refreshControls();
      return;
    }
    if (!this.app.grab) this.sim.appliedForce = [0, 0];
    // drawn at the frame's own time: the run is `debt` (under a step) behind the clock
    this.showState(this.sim.drawnState(this.debt));
  }

  /** What is drawn: the parts at state q. */
  private showState(q: ArrayLike<number>) {
    const sim = this.sim!;
    this.positions = sim.jointPositions(q);
    this.gearAngles = sim.gearAngles(q);
    this.motorAngles = sim.motorAngles(q);
    this.spinAngles = sim.spinAngles(q);
    this.heat = sim.heat();
  }

  saveBreaking() {
    return localStorage.setItem(BREAK_KEY, JSON.stringify(this.breaking));
  }

  /**
   * Break the bars whose bending moment has reached the threshold (every frame while it runs, at
   * the recorded state): each where its |M| is largest in every stretch over the threshold.
   */
  checkBreaks() {
    if (!this.sim || this.replay || !this.breaking.on || !this.app.history.t.length) return;
    const found: { link: number; u: number[]; xs: number[]; M: number }[] = [];
    for (const l of this.app.design.links) {
      if (l.rack) continue; // a rack does not break
      const d = this.app.beamAnalysis.now(l.id);
      if (!d) continue;
      const xs = breakPoints(d, this.breaking.at);
      if (xs.length) found.push({ link: l.id, u: xs.map((x) => x / d.L), xs, M: peak(d.M).v });
    }
    if (found.length) this.breakNow(found);
  }

  /** Cut the bars and carry on: derive the cut mechanism, and start it from the state it was in. */
  breakNow(found: { link: number; u: number[]; xs: number[]; M: number }[]) {
    const before = this.app.design;
    const names = found.map((f) => `${bodyName(this.app.design, { kind: 'link', id: f.link })} (|M| = ${Math.abs(f.M).toFixed(2)} N·m, at ${f.xs.map((x) => `${x.toFixed(2)} m`).join(' and ')} from ${pointLabel(this.app.design.links.find((l) => l.id === f.link)!.a)})`);
    const res = breakBars(this.app.design, found);
    this.app.design = res.design;
    this.app.deriver.now();
    if (!this.app.deriver.derivation || this.app.deriver.derivation.coords.length === 0) {
      // could not carry on with the pieces: leave it whole and stop breaking
      this.app.design = before;
      this.app.deriver.now();
      this.breaking.on = this.breakBox.checked = false;
      this.saveBreaking();
      this.app.messages.notify(`${names.join('; ')} would break, but the pieces could not be simulated (${this.app.deriver.error ?? 'no coordinates'}), so breaking is turned off.`);
      return;
    }
    this.unbroken ??= cloneDesign(before);
    this.core!.setSettings({ damping: this.app.settings.damping, friction: this.app.friction });
    const next = this.core!.breakTo(this.app.design, this.app.deriver.derivation, res.cuts, res.pieces);
    if (!next) {
      // the state could not be carried over: leave it whole and stop breaking
      this.app.design = before;
      this.app.deriver.now();
      this.breaking.on = this.breakBox.checked = false;
      this.saveBreaking();
      this.app.messages.notify(`${names.join('; ')} would break, but the motion could not be carried over to the pieces, so breaking is turned off.`);
      return;
    }
    // a pull on a broken bar holds the piece it was on
    if (this.app.grab && !this.app.grab.gear) {
      const g = this.app.grab;
      const from = res.cuts.find((c) => (c.a === g.a && c.b === g.b) || (c.a === g.b && c.b === g.a));
      if (from) {
        const u = from.a === g.a ? g.s : 1 - g.s;
        const pc = res.pieces.find((p) => p.from === from.link && u >= p.u0 - 1e-9 && u <= p.u1 + 1e-9)!;
        const l = this.app.design.links.find((x) => x.id === pc.id)!;
        this.app.grab = { a: l.a, b: l.b, s: (u - pc.u0) / (pc.u1 - pc.u0) };
      }
    }
    this.app.resetHistory();
    this.app.recordState();
    this.positions = next.jointPositions();
    this.gearAngles = next.gearAngles();
    this.motorAngles = next.motorAngles();
    this.spinAngles = next.spinAngles();
    this.heat = next.heat();
    if (this.app.selection && !this.app.selectionExists(this.app.selection)) this.app.selection = null;
    this.emit('rebuilt');
    this.app.renderInspector();
    this.app.messages.notify(`Broke: ${names.join('; ')}. Reset puts the bars back.`);
    this.app.sfx('snap');
  }
}
