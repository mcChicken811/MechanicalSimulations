/**
 * The status bar at the bottom: what is drawn while editing, and while it runs the time, the
 * energy figures (each a button for its graph), the pull, contacts, heat and the integrator.
 * Simulation errors show here in red, and once in the message bar.
 *
 * @module
 */
import type { Derivation } from '../mechanics/derive';
import { type Design, gearLabel, linkLabel, pointLabel } from '../mechanics/model';
import { type Heat, Simulator } from '../mechanics/simulate';
import type { Messages } from '../ui/messages';
import type { Vec } from '../render/render';
import type { GraphPanel } from './graphs/GraphPanel';

/** What the status bar reads from the rest of the app. */
export interface StatusBarApp {
  readonly derivation: Derivation | null;
  readonly design: Design;
  readonly friction: import("../mechanics/simulate").FrictionSettings;
  readonly grab: { a: number; b: number; s: number; gear?: { id: number; u: number; v: number } } | null;
  readonly grabPull: Vec;
  readonly graphs: GraphPanel;
  readonly hasInitialRates: () => boolean;
  readonly messages: Messages;
  readonly running: boolean;
  /** The episode being replayed, if one is. */
  readonly replay: { label: string; t: number; duration: number } | null;
  readonly sim: Simulator | null;
  readonly simError: string | null;
  readonly simHeat: Heat;
  readonly statusEl: HTMLDivElement;
  readonly steppingText: () => string;
  /** How far the chips' programs hold the run back ("chips: 0.6× real time"); blank if not. */
  readonly chipsText: () => string;
}

/** The status bar, redrawn every frame. */
export class StatusBar {
  /** The last simulation error put in the message bar. */
  toldError: string | null = null;

  constructor(private readonly app: StatusBarApp) {
    // the status bar is redrawn every frame, so its buttons are caught as they are pressed
    this.app.statusEl.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-q]');
      const sr = b && this.app.graphs.energySeries(b.dataset.q!);
      if (!sr || !this.app.sim) return;
      e.preventDefault();
      if (e.shiftKey) this.app.graphs.addSeries('system', 0, sr.m, sr.at);
      else if (this.app.graphs.current && !this.app.graphs.current.extra.length && this.app.graphs.current.kind === 'system' && this.app.graphs.current.key === sr.m.key) this.app.graphs.close();
      else this.app.graphs.open('system', 0, sr.m, sr.at);
    });
  }

  energyText(s: Simulator): string {
    let hottest = 0;
    let where = '';
    for (const [id, T] of this.app.simHeat.joints) if (T > hottest) [hottest, where] = [T, `joint ${pointLabel(id)}`];
    for (const [id, T] of this.app.simHeat.meshes) {
      const m = this.app.design.meshes.find((x) => x.id === id);
      if (T > hottest && m) [hottest, where] = [T, `gears g${gearLabel(m.a)}–g${gearLabel(m.b)}`];
    }
    for (const [id, T] of this.app.simHeat.racks) {
      const m = this.app.design.rackMeshes.find((x) => x.id === id);
      if (T > hottest && m) [hottest, where] = [T, `gear g${gearLabel(m.gear)} on rack ${linkLabel(m.rack)}`];
    }
    const { T, V } = s.energy();
    const motors = s.sys.derivation.motors.length > 0;
    const air = s.sys.derivation.propellers.length > 0;
    const heat = this.app.friction.enabled || s.dissipated > 0;
    return (
      (heat ? ` · ${this.figure('W', `heat W = <b>${s.dissipated.toFixed(3)} J</b>`)}` : '') +
      (motors ? ` · ${this.figure('Wm', `motor work W<sub>m</sub> = <b>${s.motorWork.toFixed(3)} J</b>`)}` : '') +
      (air ? ` · ${this.figure('Wa', `air work W<sub>a</sub> = <b>${s.airWork.toFixed(3)} J</b>`)}` : '') +
      ` · ${this.figure('budget', `E${heat ? ' + W' : ''}${motors ? ' − W<sub>m</sub>' : ''}${air ? ' − W<sub>a</sub>' : ''} = ${(T + V + s.dissipated - s.motorWork - s.airWork).toFixed(4)} J`)}` +
      (hottest > 0.01 ? ` · hottest: ${where} +${hottest.toFixed(1)} K` : '')
    );
  }

  /** An energy figure on the status bar, a button for its graph (highlighted while graphed). */
  figure(key: string, html: string) {
    return `<button class="st-q${this.app.graphs.isGraphed('system', 0, key) ? ' on' : ''}" data-q="${key}" title="Graph it over time (shift-click: add it to a phase plot)">${html}</button>`;
  }

  /** The HTML shown last: rewritten only when it changes (rewriting it every frame made the page lay itself out again each frame, a frame's delay for typing). */
  private shown = '';

  private show(html: string) {
    if (html === this.shown) return;
    this.shown = html;
    this.app.statusEl.innerHTML = html;
  }

  render() {
    const nBars = this.app.design.links.filter((l) => !l.rack).length;
    const nRacks = this.app.design.links.length - nBars;
    const nSprings = this.app.design.springs.length;
    const nWheels = this.app.design.gears.filter((g) => g.wheel).length;
    const nProps = this.app.design.gears.filter((g) => g.propeller).length;
    const nGears = this.app.design.gears.length - nWheels - nProps;
    if (this.app.simError) {
      this.show(`<span class="err">${this.app.simError}</span>`);
      if (this.app.simError !== this.toldError) this.app.messages.notify(this.app.simError, 'error'); // up top as well, once
      this.toldError = this.app.simError;
      return;
    }
    this.toldError = null;
    if (!this.app.sim) {
      const dof = this.app.derivation ? this.app.derivation.coords.length - this.app.derivation.constraints.length : 0;
      this.show(`Editing · <b>${nBars}</b> bar${nBars === 1 ? '' : 's'}${nRacks ? ` · <b>${nRacks}</b> rack${nRacks === 1 ? '' : 's'}` : ''}${nSprings ? ` · <b>${nSprings}</b> spring${nSprings === 1 ? '' : 's'}` : ''}${nGears ? ` · <b>${nGears}</b> gear${nGears === 1 ? '' : 's'}` : ''}${nWheels ? ` · <b>${nWheels}</b> wheel${nWheels === 1 ? '' : 's'}` : ''}${nProps ? ` · <b>${nProps}</b> propeller${nProps === 1 ? '' : 's'}` : ''} · <b>${dof}</b> degree${dof === 1 ? '' : 's'} of freedom${this.app.hasInitialRates() ? ' · starts moving (initial velocities set)' : ''}`);
      return;
    }
    const { T, V } = this.app.sim.energy();
    const F = Math.hypot(...this.app.grabPull);
    const phi = this.app.sim.constraintError();
    const r = this.app.replay;
    const head = r ? `${this.app.running ? 'Replaying' : 'Paused on'} ${r.label} · t = <b>${r.t.toFixed(2)}</b> of ${r.duration.toFixed(2)} s` : `${this.app.running ? 'Running' : 'Paused'} · t = <b>${this.app.sim.t.toFixed(2)} s</b>`;
    this.show(
      `${head} · ${this.figure('E', `E = T + V = <b>${(T + V).toFixed(4)} J</b>`)}` +
      (this.app.sim.sys.nc ? ` · ${this.figure('phi', `max|Φ| = ${phi.toExponential(1)}`)}` : '') +
      (this.app.grab ? ` · |F| = <b>${F.toFixed(1)} N</b>` : '') +
      (this.app.sim.ground ? ` · ${this.app.sim.contactCount()} touching the ground` : '') +
      (this.app.friction.enabled || this.app.sim.dissipated > 0 || this.app.sim.sys.derivation.motors.length ? this.energyText(this.app.sim) : '') +
      ` · ${this.app.steppingText()}` +
      (this.app.running ? ((c) => (c ? ` · ${c}` : ''))(this.app.chipsText()) : ''),
    );
  }
}
