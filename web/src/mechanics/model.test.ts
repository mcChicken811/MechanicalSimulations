import { describe, expect, test } from 'vitest';
import { presets } from '../ui/presets';
import { chipDriving, chipSettingPid, measurable, quantityName, waypointWeight, type Design } from './model';

const example = (name: string) => presets.find((p) => p.name.startsWith(name))!.build();

describe('what a chip is wired to', () => {
  test('the chip driving a motor, or setting a PID controller’s target', () => {
    const d = example('Robot-arm joint swept by a chip');
    const motor = d.wires!.find((w) => w.to.kind === 'motor' || w.to.kind === 'pid')!;
    const gear = (motor.to as { gear: number }).gear;
    const [driving, setting] = [chipDriving(d, gear), chipSettingPid(d, gear)];
    expect((motor.to.kind === 'motor' ? driving : setting)?.id).toBe(motor.chip);
    expect(motor.to.kind === 'motor' ? setting : driving).toBeNull();
    expect(chipDriving(d, 999)).toBeNull();
    expect(chipDriving({ ...d, wires: undefined } as Design, gear)).toBeNull();
  });
});

describe('sensors', () => {
  const d = example('Twin-rotor');
  const prop = d.gears.find((g) => g.propeller)!;
  test('what a sensor measures on a joint, a bar, a gear and a propeller', () => {
    expect(measurable(d, { kind: 'point', id: 0 })).toEqual(['x', 'y', 'vx', 'vy']);
    expect(measurable(d, { kind: 'link', id: 0 })).toContain('omega');
    expect(measurable(d, { kind: 'gear', id: prop.id })).toContain('spin');
    expect(measurable(d, { kind: 'gear', id: 999 })).not.toContain('spin');
  });
  test('quantities named by the body', () => {
    expect(quantityName('angle', { kind: 'link', id: 0 }, d)).toBe('angle θ');
    expect(quantityName('omega', { kind: 'gear', id: prop.id }, d)).toBe('yaw rate θ̇');
    expect(quantityName('omega', { kind: 'gear', id: 999 }, d)).toBe('turn rate φ̇');
    expect(quantityName('x', { kind: 'point', id: 0 }, d)).toBe('x position');
  });
});

test('a waypoint’s share of the ground’s height: level beyond the ends, linear between', () => {
  const pts: [number, number][] = [[0, 0], [1, 1], [3, 0]];
  expect(waypointWeight(pts, 0, -5)).toBe(1);
  expect(waypointWeight(pts, 2, 9)).toBe(1);
  expect(waypointWeight(pts, 1, 0.25)).toBe(0.25); // rising to it
  expect(waypointWeight(pts, 1, 2)).toBe(0.5); // falling from it
  expect(waypointWeight(pts, 0, 0.25)).toBe(0.75);
  expect(waypointWeight(pts, 0, 2)).toBe(0); // beyond its neighbours
  expect(waypointWeight(pts, 1, 5)).toBe(0);
});
