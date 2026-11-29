/**
 * The side panel's Simulation block: the integrator, its step and tolerance (remembered), air
 * drag, pull stiffness and speed, friction and heating, and gravity.
 *
 * @module
 */
import type { Deriver } from '../../app/Deriver';
import { INTEGRATOR_KEY, type SimulationSession } from '../../app/SimulationSession';
import { type FrictionSettings, type Integrator, INTEGRATORS } from '../../mechanics/simulate';
import { $ } from '../../ui/dom';
import type { Command } from '../../ui/palette';
import { usable } from '../CommandPalette';

/** What the Simulation block changes in the rest of the app. */
export interface SimulationBlockApp {
  readonly deriver: Deriver;
  readonly friction: FrictionSettings;
  readonly session: SimulationSession;
  readonly settings: { gravity: boolean; labels: boolean; follow: boolean; damping: number; stiffness: number; speed: number; };
}

/** The Simulation block's controls. */
export class SimulationBlock {
  readonly integratorSel: HTMLSelectElement;
  readonly stepSel: HTMLSelectElement;
  readonly toleranceSel: HTMLSelectElement;
  // friction: the simulator reads this object directly, so changes apply while running
  readonly frictionBox: HTMLInputElement;
  readonly frictionPanel: HTMLDivElement;

  constructor(private readonly app: SimulationBlockApp) {
    this.integratorSel = $<HTMLSelectElement>('#integrator');
    this.stepSel = $<HTMLSelectElement>('#step-size');
    this.toleranceSel = $<HTMLSelectElement>('#tolerance');
    for (const [key, it] of Object.entries(INTEGRATORS)) this.integratorSel.append(new Option(`${it.name}`, key));
    for (const sel of [this.integratorSel, this.stepSel, this.toleranceSel])
      sel.addEventListener('change', () => {
        this.app.session.stepping.integrator = this.integratorSel.value as Integrator;
        this.app.session.stepping.h = Number(this.stepSel.value);
        this.app.session.stepping.tolerance = Number(this.toleranceSel.value);
        localStorage.setItem(INTEGRATOR_KEY, JSON.stringify(this.app.session.stepping));
        this.showStepping();
        this.app.session.debt = 0;
      });
    this.showStepping();
    this.bindSlider('damping', (v) => `${v.toFixed(2)} s⁻¹`);
    this.bindSlider('stiffness', (v) => `${v} N/m`);
    this.bindSlider('speed', (v) => `${v.toFixed(1)}×`);
    this.frictionBox = $<HTMLInputElement>('#friction');
    this.frictionPanel = $<HTMLDivElement>('#friction-settings');
    this.frictionBox.addEventListener('change', () => {
      this.app.friction.enabled = this.frictionBox.checked;
      this.frictionPanel.hidden = !this.app.friction.enabled;
      this.app.deriver.retypeset();
    });
    this.bindFriction('fpin', 'pin', (v) => `${v.toFixed(3)} N·m·s`);
    this.bindFriction('fmesh', 'mesh', (v) => `${v.toFixed(1)} N·s/m`);
    this.bindFriction('frail', 'rail', (v) => `${v.toFixed(1)} N·s/m`);
    this.bindFriction('fcool', 'coolingTime', (v) => `${v.toFixed(1)} s`);
    $<HTMLInputElement>('#gravity').addEventListener('change', (e) => {
      this.app.settings.gravity = (e.target as HTMLInputElement).checked;
      if (this.app.session.sim) this.app.session.rebuild();
      else this.app.deriver.now();
    });
  }

  /** A step in words: 1 ms, 0.5 ms. */
  stepText(h: number) {
    return `${+(h * 1000).toPrecision(3)} ms`;
  }

  /** The integrator and step for the status bar: "RK4, h = 1 ms", or the adaptive one's sub-steps. */
  steppingText(): string {
    const short = { euler: 'Euler', 'symplectic-euler': 'symplectic Euler', midpoint: 'midpoint', heun: 'Heun', verlet: 'Verlet', rk3: 'RK3', rk4: 'RK4', rk45: 'RK45' }[this.app.session.stepping.integrator];
    if (this.app.session.stepping.integrator === 'rk45') return `${short}, h ≤ ${this.stepText(this.app.session.stepping.h)} (${this.app.session.sim?.adaptiveSteps ?? 1} per step), tol ${this.app.session.stepping.tolerance.toExponential(0)}`;
    return `${short}, h = ${this.stepText(this.app.session.stepping.h)}`;
  }

  showStepping() {
    this.integratorSel.value = this.app.session.stepping.integrator;
    // a step not in the list (from a file): add it
    if (![...this.stepSel.options].some((o) => Number(o.value) === this.app.session.stepping.h)) this.stepSel.append(new Option(this.stepText(this.app.session.stepping.h), String(this.app.session.stepping.h)));
    this.stepSel.value = [...this.stepSel.options].find((o) => Number(o.value) === this.app.session.stepping.h)!.value;
    if (![...this.toleranceSel.options].some((o) => Number(o.value) === this.app.session.stepping.tolerance)) this.toleranceSel.append(new Option(this.app.session.stepping.tolerance.toExponential(0), String(this.app.session.stepping.tolerance)));
    this.toleranceSel.value = [...this.toleranceSel.options].find((o) => Number(o.value) === this.app.session.stepping.tolerance)!.value;
    const adaptive = this.app.session.stepping.integrator === 'rk45';
    $<HTMLElement>('#tolerance-row').hidden = !adaptive;
    $<HTMLElement>('#step-label').textContent = adaptive ? 'Largest step' : 'Step';
    const it = INTEGRATORS[this.app.session.stepping.integrator];
    $<HTMLElement>('#integrator-note').textContent = `Order ${it.order}, ${it.evaluations} evaluation${it.evaluations === 1 ? '' : 's'} a step: ${it.note}.`;
  }

  bindSlider(id: 'damping' | 'stiffness' | 'speed', fmt: (v: number) => string) {
    const input = $<HTMLInputElement>(`#${id}`);
    const out = $<HTMLOutputElement>(`#${id}-out`);
    const update = () => {
      this.app.settings[id] = Number(input.value);
      out.textContent = fmt(this.app.settings[id]);
    };
    input.addEventListener('input', update);
    update();
  }

  bindFriction(id: string, key: 'pin' | 'mesh' | 'rail' | 'coolingTime', fmt: (v: number) => string) {
    const input = $<HTMLInputElement>(`#${id}`);
    const out = $<HTMLOutputElement>(`#${id}-out`);
    const update = () => {
      this.app.friction[key] = Number(input.value);
      out.textContent = fmt(this.app.friction[key]);
    };
    input.addEventListener('input', update);
    update();
  }

  /** The right-click list's entries for the integrator, its step and tolerance. */
  commands(): Command[] {
    const out: Command[] = [];
      // the integrator and step: each choice an entry (a toggle, like a switch's option)
      for (const [sel, name] of [[this.integratorSel, 'Integrator'], [this.stepSel, this.app.session.stepping.integrator === 'rk45' ? 'Largest step' : 'Step'], [this.toleranceSel, 'Tolerance']] as const) {
        if (!usable(sel)) continue;
        for (const o of sel.options)
          out.push({ label: `${name}: ${o.textContent}`, group: 'Simulation', keywords: sel === this.integratorSel ? 'integrator solver method' : sel === this.stepSel ? 'time step size' : 'adaptive error tolerance', on: sel.value === o.value, toggle: true, run: () => {
            sel.value = o.value;
            sel.dispatchEvent(new Event('change'));
          } });
      }
    return out;
  }
}
