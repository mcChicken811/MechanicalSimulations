/**
 * The PID controllers of a design, as the simulator runs them: each controller's motor, sensor,
 * gains, limit and target. A pure function of the design, so a run without the page (training)
 * builds them as the app does.
 *
 * @module
 */
import { type Design, type DSensor, pidTarget, type Quantity } from '../model';
import type { ControllerSpec, SensorSpec } from '../simulate';

/** How the simulator reads a quantity on a part (see Sensors), or null if the part is gone. */
export function sensorSpecOf(d: Design, body: DSensor['body'], quantity: Quantity): SensorSpec | null {
  if (body.kind === 'point') return { quantity, point: body.id };
  if (body.kind === 'link') {
    const l = d.links.find((x) => x.id === body.id);
    return l ? { quantity, a: l.a, b: l.b } : null;
  }
  const g = d.gears.find((x) => x.id === body.id);
  return g ? { quantity, gear: g.id, center: g.center, angle0: g.propeller?.angle ?? 0 } : null;
}

/** The PID controllers with a sensor, as the simulator takes them. */
export function controllerSpecs(d: Design): ControllerSpec[] {
  return d.gears.flatMap((g): ControllerSpec[] => {
    const pc = g.motor?.pid;
    if (!pc?.sensor) return [];
    const sensor = sensorSpecOf(d, pc.sensor.body, pc.sensor.quantity);
    if (!sensor) return [];
    return [{ motor: g.id, sensor, kp: pc.kp, ki: pc.ki, kd: pc.kd, max: Math.abs(g.motor!.torque), target: pidTarget(pc), direction: pc.direction ?? 'auto' }];
  });
}
