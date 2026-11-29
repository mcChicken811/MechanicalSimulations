/**
 * PID controllers: each step, u = s (Kp e + Ki ∫e dt − Kd dy/dt) on a motor's torque, the
 * derivative taken on the measurement, the integral paused at the limit; s found at the start
 * from how the motor moves the quantity (or set Forward / Reverse). What each measures is read
 * through `Sensors`.
 *
 * @module
 */
import { type Controller, type Simulator } from '../simulate';
import { QUANTITY_SCALE } from '../model';
import { Sensors } from './Sensors';

/** Running the PID controllers. */
export class Controllers {
  /** Reads what each controller measures (shared with the chips' sensors). */
  readonly sensors: Sensors;

  /** Check which way the motor moves the quantity now, and set the sign the controller pushes with. */
  applyDirection(c: Controller) {
    c.detected = 0;
    const k = this.sim.sys.derivation.motors.findIndex((m) => m.id === c.motor);
    this.sensors.prepare(this.sim.q);
    const row = this.sensors.read(c.sensor, this.sim.qd, c).row;
    if (k >= 0 && row) {
      const g = new Float64Array(this.sim.n);
      for (const t of this.sim.motors.motorParams[k].terms) g[t.coord] += t.k;
      const r = this.sim.response(this.sim.q, g, row);
      c.detected = Math.abs(r) > 1e-9 ? Math.sign(r) : 0;
    }
    c.sign = c.direction === 'forward' ? 1 : c.direction === 'reverse' ? -1 : c.detected;
  }

  /**
   * One control step (h = 0 only measures): e = target − y, u = s (K_p e + K_i ∫e − K_d ẏ),
   * clamped to ±max, the integral held while the output is saturated the way the error pushes.
   * ẏ is exact for positions and angles; for rates it is the measurement's change, smoothed
   * over 20 ms.
   */
  runControllers(h: number) {
    if (this.sim.controllers.length) this.sensors.prepare(this.sim.q);
    for (const c of this.sim.controllers) {
      const { value, rate } = this.sensors.read(c.sensor, this.sim.qd, c);
      const k = QUANTITY_SCALE[c.sensor.quantity];
      const y = value * k;
      const dy = rate !== null ? rate * k : this.filteredRate(c, y, h);
      c.prevY = y;
      const e = c.target - y;
      const max = Math.abs(c.max);
      const raw = (u: number) => c.sign * (c.kp * e + c.ki * u - c.kd * dy);
      const free = raw(c.integral + e * h);
      // integrate unless that would push a saturated output further
      if (h > 0 && !(Math.abs(free) > max && Math.sign(free) === Math.sign(c.sign * e))) c.integral += e * h;
      const u = Math.max(-max, Math.min(max, raw(c.integral)));
      [c.y, c.e, c.u] = [y, e, c.sign === 0 ? 0 : u];
      this.sim.setMotorTorque(c.motor, c.u);
    }
  }

  /** A rate measured as the change of y over h, smoothed over 20 ms (0 when only measuring). */
  private filteredRate(c: Controller, y: number, h: number): number {
    const raw = c.prevY === null || h <= 0 ? 0 : (y - c.prevY) / h;
    c.dFilt += h > 0 ? (raw - c.dFilt) * (h / (0.02 + h)) : 0;
    return c.dFilt;
  }

  constructor(private readonly sim: Simulator) {
    this.sensors = new Sensors(sim);
  }
}
