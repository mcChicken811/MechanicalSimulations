import { describe, expect, test } from 'vitest';
import { chipArm, swingUpPendulum } from '../ui/presets';
import { defaultSpec, partName, parts, shaped, specProblems } from './TrainingSpec';

describe('a training spec made in the app', () => {
  test('shapes a value into a reward', () => {
    expect(shaped(['obs', 't', 'x'], 'value', 1)).toEqual(['obs', 't', 'x']);
    expect(shaped(2, 'square', 0)).toEqual(['square', 2]);
    expect(shaped(2, 'distance', 1)).toEqual(['abs', ['sub', 2, 1]]);
    expect(shaped(2, 'distance2', 1)).toEqual(['square', ['sub', 2, 1]]);
    expect(shaped(2, 'cos', 3.14)).toEqual(['cos', ['sub', 2, 3.14]]);
  });

  test('starts from everything the chip reads and every motor it drives, rewarding the first reading', () => {
    const d = swingUpPendulum();
    const chip = d.chips![0].id;
    const s = defaultSpec(d, chip);
    expect(s.observations.length).toBeGreaterThan(0);
    expect(s.actions[0].high).toBeGreaterThan(s.actions[0].low);
    expect((s.reward[0] as { expr: unknown[] }).expr[0]).toBe('obs');
    expect(specProblems(s)).toEqual([]);
    expect(defaultSpec(d, 99).observations).toEqual([]); // no such chip
    expect(defaultSpec(chipArm(), chipArm().chips![0].id).actions.length).toBeGreaterThan(0);
  });

  test('says what is wrong, in order', () => {
    const s = defaultSpec(swingUpPendulum(), 0);
    const bad = { ...s, observations: [], actions: [{ topic: 'm', low: 1, high: 1 }], reward: [], episode: { seconds: 0 }, network: { ...s.network, layers: [0] }, envs: 0 };
    expect(specProblems(bad)).toEqual([
      'it observes nothing: tick at least one field',
      'it has no reward: add a term',
      'm: its highest must be above its lowest',
      'episodes must last more than 0 s',
      'the network needs layers of at least 1 unit',
      'steps and environments must be at least 1',
    ]);
    expect(specProblems({ ...s, actions: [] })).toEqual(['it commands nothing: tick at least one command']);
  });

  test('names parts as the trainer does, with what each can be measured by', () => {
    const d = swingUpPendulum();
    expect(partName(d, { kind: 'point', id: 0 })).toBe('joint A');
    const list = parts(d);
    expect(list.some((p) => p.name.startsWith('bar') && p.quantities.includes('omega'))).toBe(true);
  });
});
