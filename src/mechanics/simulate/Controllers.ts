/**
 * PID controllers: each step, u = s (Kp e + Ki ∫e dt − Kd dy/dt) on a motor's torque, the
 * derivative taken on the measurement, the integral paused at the limit; s found at the start
 * from how the motor moves the quantity (or set Forward / Reverse).
 *
 * @module
 */
import { type Controller, type Simulator } from '../simulate';
import { QUANTITY_IS_RATE, QUANTITY_SCALE } from '../model';

/** Running the PID controllers. */
export class Controllers {
  /** Check which way the motor moves the quantity now, and set the sign the controller pushes with. */
  applyDirection(c: Controller) {
    c.detected = 0;
    const k = this.sim.sys.derivation.motors.findIndex((m) => m.id === c.motor);
    const row = this.measure(c, this.sim.q, this.sim.qd).row;
    if (k >= 0 && row) {
      const g = new Float64Array(this.sim.n);
      for (const t of this.sim.motors.motorParams[k].terms) g[t.coord] += t.k;
      const r = this.sim.response(this.sim.q, g, row);
      c.detected = Math.abs(r) > 1e-9 ? Math.sign(r) : 0;
    }
    c.sign = c.direction === 'forward' ? 1 : c.direction === 'reverse' ? -1 : c.detected;
  }

  /**
   * A sensor reading (SI units): the value, its rate where that is known exactly (positions and
   * angles), and ∂(the underlying position or angle)/∂q.
   */
  private measure(c: Controller, q: Float64Array, qd: Float64Array): { value: number; rate: number | null; row: Float64Array | null } {
    const { n, sys, pos, jac } = this.sim;
    const s = c.sensor;
    sys.positions(q, pos);
    sys.jacobians(q, jac);
    const row = new Float64Array(n);
    const dot = (r: Float64Array) => r.reduce((acc, v, m) => acc + v * qd[m], 0);
    const pointRow = (pid: number | undefined, axis: 0 | 1, w = 1) => {
      const i = pid === undefined ? undefined : sys.pointIndex.get(pid);
      if (i === undefined) return 0;
      for (let m = 0; m < n; m++) row[m] += w * jac[i * 2 * n + axis * n + m];
      return w * pos[2 * i + axis];
    };
    const qn = s.quantity;
    const axis: 0 | 1 = qn === 'x' || qn === 'vx' ? 0 : 1;
    let value: number;
    if (qn === 'spin') {
      const pr = sys.derivation.propellers.find((x) => x.id === s.gear);
      if (!pr || pr.spin < 0) return { value: 0, rate: null, row: null };
      row[pr.spin] = 1;
      return { value: qd[pr.spin], rate: null, row };
    }
    if (qn === 'angle' || qn === 'omega') {
      if (s.a !== undefined && s.b !== undefined) {
        // a bar's direction θ = atan2(dy, dx), unwrapped: ∂θ = (dx ∂dy − dy ∂dx) / L²
        const [ia, ib] = [sys.pointIndex.get(s.a), sys.pointIndex.get(s.b)];
        if (ia === undefined || ib === undefined) return { value: 0, rate: null, row: null };
        const [dx, dy] = [pos[2 * ib] - pos[2 * ia], pos[2 * ib + 1] - pos[2 * ia + 1]];
        const L2 = dx * dx + dy * dy || 1e-12;
        for (let m = 0; m < n; m++) {
          const ddx = jac[ib * 2 * n + m] - jac[ia * 2 * n + m];
          const ddy = jac[ib * 2 * n + n + m] - jac[ia * 2 * n + n + m];
          row[m] = (dx * ddy - dy * ddx) / L2;
        }
        const raw = Math.atan2(dy, dx);
        const prev = c.lastAngle;
        value = prev === null ? raw : prev + Math.atan2(Math.sin(raw - prev), Math.cos(raw - prev));
        c.lastAngle = value;
      } else {
        // a gear's turn (a propeller's hub yaw), from its coordinate
        const gi = sys.gearIds.indexOf(s.gear ?? -1);
        const buf = new Float64Array(sys.gearIds.length);
        sys.gearAngles(q, buf);
        const k = sys.gearCoord.get(s.gear ?? -1) ?? -1;
        if (k >= 0) row[k] = 1;
        value = (s.angle0 ?? 0) + (gi >= 0 ? buf[gi] : 0);
      }
    } else if (s.a !== undefined && s.b !== undefined) value = pointRow(s.a, axis, 0.5) + pointRow(s.b, axis, 0.5); // a bar's centre
    else value = pointRow(s.point ?? s.center, axis);
    const rate = dot(row);
    return QUANTITY_IS_RATE[qn] ? { value: rate, rate: null, row } : { value, rate, row };
  }

  /**
   * One control step (h = 0 only measures): e = target − y, u = s (K_p e + K_i ∫e − K_d ẏ),
   * clamped to ±max, the integral held while the output is saturated the way the error pushes.
   * ẏ is exact for positions and angles; for rates it is the measurement's change, smoothed
   * over 20 ms.
   */
  runControllers(h: number) {
    for (const c of this.sim.controllers) {
      const { value, rate } = this.measure(c, this.sim.q, this.sim.qd);
      const k = QUANTITY_SCALE[c.sensor.quantity];
      const y = value * k;
      let dy: number;
      if (rate !== null) dy = rate * k;
      else {
        const raw = c.prevY === null || h <= 0 ? 0 : (y - c.prevY) / h;
        c.dFilt += h > 0 ? (raw - c.dFilt) * (h / (0.02 + h)) : 0;
        dy = c.dFilt;
      }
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

  constructor(private readonly sim: Simulator) {}
}
