/**
 * A run's setup, without the page: a simulator built from a design and its derivation with the
 * run's settings, its initial rates and PID controllers; resetting it to the start; and carrying
 * its state into a new simulator when a setting changes or bars break. The app's session and the
 * training engines both run through it, so a mechanism starts the same way in each.
 *
 * @module
 */
import { deriveEquations, type Derivation } from '../derive';
import { type Cut, type Piece, transferState } from '../fracture';
import type { Design } from '../model';
import { type FrictionSettings, type GroundSettings, NumericSystem, Simulator } from '../simulate';
import { controllerSpecs } from './controllerSpecs';

/** What a run needs besides the design, as plain data. */
export interface RunSettings {
  /** Gravity (m/s²; 0 turns it off), for deriving (RunCore.derive); a given derivation already has its own. */
  gravity?: number;
  /** Air drag, proportional to mass (1/s). */
  damping: number;
  friction: FrictionSettings;
}

/** The ground's contact settings from the design, or null with no ground. */
export function groundSettingsOf(d: Design): GroundSettings | null {
  const g = d.ground;
  return g ? { points: g.points.map((p) => [p[0], p[1]] as [number, number]), restitution: g.restitution, friction: g.friction } : null;
}

/** The design's initial rates for a derivation's coordinates, or null when all are zero. */
export function initialRatesOf(d: Design, der: Derivation): number[] | null {
  if (!Object.values(d.initialRates ?? {}).some((v) => Math.abs(v) > 1e-12)) return null;
  return der.coords.map((c) => d.initialRates?.[c.sym] ?? 0);
}

/** A run of a design: its simulator, and how it starts again or carries on in a new one. */
export class RunCore {
  sim: Simulator;
  /** The compiled equations, kept so a reset compiles nothing. */
  private sys: NumericSystem;
  /** The parameters as derived: commands (a motor's torque) change them while running; a reset puts them back. */
  private params0: Float64Array;

  constructor(
    public design: Design,
    public derivation: Derivation,
    private settings: RunSettings,
  ) {
    this.sys = new NumericSystem(derivation);
    this.params0 = Float64Array.from(this.sys.params);
    this.sim = this.fresh();
  }

  /** A run of a design, derived with the settings' gravity. */
  static derive(design: Design, settings: RunSettings & { gravity: number }): RunCore {
    return new RunCore(design, deriveEquations(design, { gravity: settings.gravity }), settings);
  }

  /** Change the settings a run can change while it goes (air drag, friction). */
  setSettings(s: Partial<RunSettings>) {
    Object.assign(this.settings, s);
    this.sim.damping = this.settings.damping;
    this.sim.friction = this.settings.friction;
  }

  /**
   * Back to the start: the drawing, at rest or at its initial rates, controllers new. `params`
   * sets parameters by symbol for this run (a mechanism varied for training), the rest as derived.
   */
  reset(params?: Readonly<Record<string, number>>) {
    this.sys.params.set(this.params0);
    if (params)
      this.derivation.params.forEach((p, i) => {
        if (params[p.sym] !== undefined) this.sys.params[i] = params[p.sym];
      });
    this.sim = this.fresh();
  }

  /** A simulator at the start of the run. */
  private fresh(): Simulator {
    const sim = new Simulator(this.sys);
    sim.damping = this.settings.damping;
    sim.friction = this.settings.friction;
    sim.ground = groundSettingsOf(this.design);
    const rates = initialRatesOf(this.design, this.derivation);
    if (rates) {
      rates.forEach((v, i) => (sim.qd[i] = v));
      sim.project();
    }
    sim.setControllers(controllerSpecs(this.design));
    return sim;
  }

  /**
   * Carry on in a new simulator for a re-derived mechanism with the same coordinates (a setting
   * changed): the state, the energy budget, the controllers, and the heat where the topology is the same.
   */
  rebuild(derivation: Derivation) {
    const old = this.sim;
    this.derivation = derivation;
    this.sys = new NumericSystem(derivation);
    this.params0 = Float64Array.from(this.sys.params);
    const next = new Simulator(this.sys);
    next.q.set(old.q);
    next.qd.set(old.qd);
    next.t = old.t;
    next.damping = this.settings.damping;
    next.friction = this.settings.friction;
    next.ground = groundSettingsOf(this.design);
    next.motorWork = old.motorWork; // the energy budget carries on across a parameter change
    next.airWork = old.airWork;
    next.setControllers(controllerSpecs(this.design), old.controllers);
    // same topology (only parameters changed), so the heat carries over
    if (next.jointHeat.length === old.jointHeat.length && next.meshHeat.length === old.meshHeat.length) {
      next.jointHeat.set(old.jointHeat);
      next.meshHeat.set(old.meshHeat);
      next.dissipated = old.dissipated;
    }
    this.sim = next;
  }

  /**
   * Carry on with bars broken: the cut design's derivation, the state carried over to the pieces
   * (each continues the motion it had), the energy kept continuous. Null (and nothing changed)
   * if the state cannot be carried over; otherwise the new simulator.
   */
  breakTo(design: Design, derivation: Derivation, cuts: Cut[], pieces: Piece[]): Simulator | null {
    const old = this.sim;
    const sys = new NumericSystem(derivation);
    const next = new Simulator(sys);
    const st = transferState(old.sys, old.q, old.qd, sys, cuts, pieces);
    next.q.set(st.q);
    next.qd.set(st.qd);
    next.project();
    if (!(next.q.every(Number.isFinite) && next.qd.every(Number.isFinite))) return null;
    next.energyOffset = old.energy().V - next.energy().V; // V's zero moves with the mechanism: E carries on
    next.t = old.t;
    next.damping = this.settings.damping;
    next.friction = this.settings.friction;
    next.ground = groundSettingsOf(design);
    next.motorWork = old.motorWork;
    next.airWork = old.airWork;
    next.dissipated = old.dissipated;
    next.setControllers(controllerSpecs(design), old.controllers);
    // heat stays with its joints and meshes
    const heatOf = new Map(old.sys.derivation.joints.map((j, i) => [j.id, old.jointHeat[i]]));
    next.sys.derivation.joints.forEach((j, i) => (next.jointHeat[i] = heatOf.get(j.id) ?? 0));
    if (next.meshHeat.length === old.meshHeat.length) next.meshHeat.set(old.meshHeat);
    [this.design, this.derivation, this.sys, this.sim] = [design, derivation, sys, next];
    this.params0 = Float64Array.from(sys.params);
    return next;
  }
}
