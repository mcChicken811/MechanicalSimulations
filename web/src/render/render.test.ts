// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { fakeCanvases, recordingContext } from '../testing/canvas';
import { testScenes } from '../testing/scenes';
import { drawScene } from './render';

fakeCanvases();

test('every example draws in every style, still and running, with every selection and overlay', () => {
  let scenes = 0;
  for (const { name, scene, view } of testScenes()) {
    const r = recordingContext(800, 600);
    expect(() => drawScene(r.ctx, 800, 600, view, scene), name).not.toThrow();
    expect(r.calls.length, name).toBeGreaterThan(10);
    expect(r.calls.some((c) => c.args.some((a) => typeof a === 'number' && !Number.isFinite(a) && !Number.isNaN(a))), `${name}: an infinite coordinate`).toBe(false);
    scenes++;
  }
  expect(scenes).toBeGreaterThan(500);
}, 30_000); // (every example in every style: about 2 s alone, over 10 s under coverage with other tests in parallel)
