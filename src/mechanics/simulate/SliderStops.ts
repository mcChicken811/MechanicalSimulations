/**
 * Slider end stops: past an end of its rail a joint hits a stop, a spring-damper scaled by the
 * effective mass along the rail (the same contact model as the ground), applied as a generalized
 * force along ∂s/∂q; on a body's rail the stop pushes the body back too.
 *
 * @module
 */
import { CONTACT_OMEGA, dampingRatio, type Simulator } from '../simulate';

/** The slider end stops of a running simulation. */
export class SliderStops {
  /** Slider end stops: travel and gradient per stop, and the effective mass when touching (per end). */
  readonly stopBuf: Float64Array;

  readonly stopMass: (number | null)[];

  readonly stopFresh: boolean[];

  readonly stopGrad: Float64Array;

  /**
   * How far each slider joint is past its stops: for stop k, end 0 (min) and end 1 (max), the
   * depth δ ≥ 0 and the sign of the push along ∂s/∂q (+1 pushes s up, off the min stop).
   */
  stopDepths(k: number): [number, number][] {
    const st = this.sim.sys.derivation.sliderStops[k];
    const s = this.stopBuf[k * (this.sim.n + 1)];
    return [
      [st.min !== null ? st.min - s : -Infinity, 1],
      [st.max !== null ? s - st.max : -Infinity, -1],
    ];
  }

  /**
   * Slider end stops, treated like the ground: past an end by δ, the joint is pushed back along
   * its rail by F = max(0, k δ + c δ̇), k = m ω², c = 2ζmω, m the effective mass along ∂s/∂q, as
   * the generalized force Q = ±F ∂s/∂q (on a body's rail this pushes the body back as well).
   */
  applyStops(q: Float64Array, qd: Float64Array, f: Float64Array, stage: number) {
    const stops = this.sim.sys.derivation.sliderStops;
    if (!stops.length) return;
    const { n, sys } = this.sim, { stopBuf, stopMass, stopGrad: g } = this;
    sys.stops(q, stopBuf);
    let power = 0;
    stops.forEach((st, k) => {
      const o = k * (n + 1);
      for (let m = 0; m < n; m++) g[m] = stopBuf[o + 1 + m];
      let sd = 0;
      for (let m = 0; m < n; m++) sd += g[m] * qd[m];
      this.stopDepths(k).forEach(([delta, push], end) => {
        if (delta <= 0) return;
        const key = 2 * k + end;
        let mass = stopMass[key];
        if (mass === null) {
          const w = this.sim.mobility(q, g);
          if (w < 1e-12) return;
          mass = stopMass[key] = 1 / w;
          this.stopFresh[key] = true;
        }
        const w0 = CONTACT_OMEGA;
        const kk = mass * w0 * w0;
        const ddelta = -push * sd; // δ̇
        let F = kk * delta + 2 * dampingRatio(st.restitution) * mass * w0 * ddelta;
        if (F < 0) F = 0;
        for (let m = 0; m < n; m++) f[m] += push * F * g[m];
        this.sim.capture?.stops.push({ joint: st.joint, along: push * F });
        power += ddelta * (F - kk * delta); // what the damper takes
      });
    });
    if (stage >= 0) this.sim.stageContactPower[stage] += power;
  }

  /** Forget stops the joints have left; true if any joint is at, or within reach of, a stop. */
  updateStops(h: number): boolean {
    const stops = this.sim.sys.derivation.sliderStops;
    if (!stops.length) return false;
    const { n, sys, q, qd } = this.sim, { stopBuf, stopMass } = this;
    sys.stops(q, stopBuf);
    let near = false;
    stops.forEach((_, k) => {
      const o = k * (n + 1);
      let sd = 0;
      for (let m = 0; m < n; m++) sd += stopBuf[o + 1 + m] * qd[m];
      this.stopDepths(k).forEach(([delta], end) => {
        const key = 2 * k + end;
        if (delta <= 0) stopMass[key] = null;
        else if (this.stopFresh[key] && stopMass[key] !== null) {
          this.stopFresh[key] = false;
          this.sim.event('stop', Math.abs(sd), stopMass[key]!);
        }
        if (delta > -(2 * h * Math.abs(sd) + 1e-4)) near = true;
      });
    });
    return near;
  }

  constructor(private readonly sim: Simulator) {
    const { n } = sim.sys;
    const d = sim.sys.derivation;
    this.stopBuf = new Float64Array(d.sliderStops.length * (n + 1));
    this.stopMass = d.sliderStops.flatMap(() => [null, null]);
    this.stopFresh = d.sliderStops.flatMap(() => [false, false]);
    this.stopGrad = new Float64Array(n);
  }
}
