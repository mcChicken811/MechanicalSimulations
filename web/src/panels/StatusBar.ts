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
import type { GraphPanels } from './graphs/GraphPanels';

/** What the status bar reads from the rest of the app. */
export interface StatusBarApp {
  readonly derivation: Derivation | null;
  readonly design: Design;
  readonly friction: import("../mechanics/simulate").FrictionSettings;
  readonly grab: { a: number; b: number; s: number; gear?: { id: number; u: number; v: number } } | null;
  readonly grabPull: Vec;
  readonly graphs: GraphPanels;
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

/** "n things", or "1 thing". */
const counted = (n: number, word: string) => `<b>${n}</b> ${word}${n === 1 ? '' : 's'}`;

/** What the design has, kind by kind (bars always; the rest when there are any). */
function partCounts(d: Design): string[] {
  const bars = d.links.filter((l) => !l.rack).length;
  const wheels = d.gears.filter((g) => g.wheel).length;
  const props = d.gears.filter((g) => g.propeller).length;
  const kinds: [number, string][] = [[d.links.length - bars, 'rack'], [d.springs.length, 'spring'], [d.gears.length - wheels - props, 'gear'], [wheels, 'wheel'], [props, 'propeller']];
  return [counted(bars, 'bar'), ...kinds.filter(([n]) => n).map(([n, word]) => counted(n, word))];
}

/** The hottest place, from a table of heats (by id) and what each id is: [its temperature rise, its name]. */
type HeatSource = [Map<number, number>, (id: number) => string | undefined];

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
      this.pressed(sr, e.shiftKey);
    });
  }

  /** An energy figure pressed: added to the selected graph's phase plot (shift); the selected graph closed if it shows it alone; else shown (in the selected graph, or a new one). */
  private pressed(sr: NonNullable<ReturnType<GraphPanels['energySeries']>>, shift: boolean) {
    const g = this.app.graphs;
    const p = g.selected;
    const c = p?.current;
    if (shift) g.addSeries('system', 0, sr.m, sr.at);
    else if (p && c && !c.extra.length && c.kind === 'system' && c.key === sr.m.key) g.close(p);
    else g.open('system', 0, sr.m, sr.at);
  }

  /** Where it is hottest: [the temperature rise (K), where]; 0 if nowhere. */
  private hottest(): [number, string] {
    const d = this.app.design;
    const sources: HeatSource[] = [
      [this.app.simHeat.joints, (id) => `joint ${pointLabel(id)}`],
      [this.app.simHeat.meshes, (id) => ((m) => m && `gears g${gearLabel(m.a)}–g${gearLabel(m.b)}`)(d.meshes.find((x) => x.id === id))],
      [this.app.simHeat.racks, (id) => ((m) => m && `gear g${gearLabel(m.gear)} on rack ${linkLabel(m.rack)}`)(d.rackMeshes.find((x) => x.id === id))],
    ];
    let best: [number, string] = [0, ''];
    for (const [heats, name] of sources)
      for (const [id, T] of heats) {
        const where = T > best[0] && name(id);
        if (where) best = [T, where];
      }
    return best;
  }

  energyText(s: Simulator): string {
    const [hottest, where] = this.hottest();
    const { T, V } = s.energy();
    const motors = s.sys.derivation.motors.length > 0;
    const air = s.sys.derivation.propellers.length > 0;
    const heat = this.app.friction.enabled || s.dissipated > 0;
    const terms: [boolean, string, string, string][] = [
      [heat, 'W', `heat W = <b>${s.dissipated.toFixed(3)} J</b>`, ' + W'],
      [motors, 'Wm', `motor work W<sub>m</sub> = <b>${s.motorWork.toFixed(3)} J</b>`, ' − W<sub>m</sub>'],
      [air, 'Wa', `air work W<sub>a</sub> = <b>${s.airWork.toFixed(3)} J</b>`, ' − W<sub>a</sub>'],
    ];
    const shown = terms.filter(([on]) => on);
    const budget = `E${shown.map((x) => x[3]).join('')} = ${(T + V + s.dissipated - s.motorWork - s.airWork).toFixed(4)} J`;
    return shown.map(([, key, html]) => ` · ${this.figure(key, html)}`).join('') + ` · ${this.figure('budget', budget)}` + (hottest > 0.01 ? ` · hottest: ${where} +${hottest.toFixed(1)} K` : '');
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
    const error = this.app.simError;
    if (error) {
      this.show(`<span class="err">${error}</span>`);
      if (error !== this.toldError) this.app.messages.notify(error, 'error'); // up top as well, once
      this.toldError = error;
      return;
    }
    this.toldError = null;
    this.show(this.app.sim ? this.runningText(this.app.sim) : this.editingText());
  }

  /** While editing: what is drawn, its degrees of freedom, and whether it starts moving. */
  private editingText(): string {
    const der = this.app.derivation;
    const dof = der ? der.coords.length - der.constraints.length : 0;
    const moving = this.app.hasInitialRates() ? ' · starts moving (initial velocities set)' : '';
    return `Editing · ${[...partCounts(this.app.design), `<b>${dof}</b> degree${dof === 1 ? '' : 's'} of freedom`].join(' · ')}${moving}`;
  }

  /** Running, paused or replaying: the time, and the figures. */
  private head(sim: Simulator): string {
    const [r, on] = [this.app.replay, this.app.running];
    if (r) return `${on ? 'Replaying' : 'Paused on'} ${r.label} · t = <b>${r.t.toFixed(2)}</b> of ${r.duration.toFixed(2)} s`;
    return `${on ? 'Running' : 'Paused'} · t = <b>${sim.t.toFixed(2)} s</b>`;
  }

  /** While it runs: the time, energy, constraint error, the pull, contacts, work and heat, stepping and the chips. */
  private runningText(sim: Simulator): string {
    const { T, V } = sim.energy();
    const chips = this.app.running ? this.app.chipsText() : '';
    const parts: [unknown, () => string][] = [
      [true, () => this.figure('E', `E = T + V = <b>${(T + V).toFixed(4)} J</b>`)],
      [sim.sys.nc, () => this.figure('phi', `max|Φ| = ${sim.constraintError().toExponential(1)}`)],
      [this.app.grab, () => `|F| = <b>${Math.hypot(...this.app.grabPull).toFixed(1)} N</b>`],
      [sim.ground, () => `${sim.contactCount()} touching the ground`],
    ];
    const worked = this.app.friction.enabled || sim.dissipated > 0 || sim.sys.derivation.motors.length;
    return `${this.head(sim)}${parts.filter(([on]) => on).map(([, text]) => ` · ${text()}`).join('')}${worked ? this.energyText(sim) : ''} · ${this.app.steppingText()}${chips ? ` · ${chips}` : ''}`;
  }
}
