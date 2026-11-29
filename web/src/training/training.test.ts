import { describe, expect, it } from 'vitest';
import { writeNpz, writeZip } from '../mechanics/io/npz';
import { readEpisode, stateAt } from '../mechanics/run/episode';
import { ZipRun } from './FileSource';

const enc = new TextEncoder();

/** A two-frame episode: q from 0 to 1 over 0.02 s. */
function episodeBytes() {
  const frame = (t: number, q: number) => ({ t, q });
  const f = [frame(5, 0), frame(5.02, 1)];
  return writeNpz(
    {
      t: Float64Array.from(f, (x) => x.t),
      q: { data: Float64Array.from(f, (x) => x.q), shape: [2, 1] },
      qd: { data: new Float64Array([10, 20]), shape: [2, 1] },
      qdd: { data: new Float64Array(2), shape: [2, 1] },
      e: new Float64Array(2), w: new Float64Array(2), wm: new Float64Array(2), wa: new Float64Array(2), phi: new Float64Array(2),
      obs: { data: new Float64Array(2), shape: [2, 1] },
      actions: { data: new Float64Array([0.5, NaN]), shape: [2, 1] },
      rewards: new Float64Array([1, NaN]),
    },
    { loads: [{ points: [], stops: [] }, { points: [], stops: [] }], meta: { kind: 'train', number: 3, step: 100, return: 1, length: 1, why: 'time' } },
  );
}

describe('recorded episodes', () => {
  it('read back, and give the state between frames for drawing', async () => {
    const ep = await readEpisode(episodeBytes());
    expect(ep.meta).toMatchObject({ kind: 'train', number: 3 });
    expect(ep.frames.map((f) => f.t)).toEqual([5, 5.02]);
    const [q, qd] = [new Float64Array(1), new Float64Array(1)];
    expect(stateAt(ep, 0.005, q, qd)).toBe(0);
    expect(q[0]).toBeCloseTo(0.25, 12);
    expect(qd[0]).toBeCloseTo(12.5, 12);
    expect(stateAt(ep, 1, q, qd)).toBe(1); // past the end: the last frame
    expect(q[0]).toBe(1);
    expect(ep.actions[0][0]).toBe(0.5);
    await expect(readEpisode(writeNpz({}, { other: 1 }))).rejects.toThrow('not a recorded episode');
  });
});

describe('runs from a zip', () => {
  it('find their files below the run’s folder, skip a metrics line still being written, list checkpoints', async () => {
    const zip = writeZip([
      { name: 'r1/run.json', data: enc.encode(JSON.stringify({ format: 'linkage-lab-run', status: 'running' })) },
      { name: 'r1/metrics.jsonl', data: enc.encode('{"step":1,"time":0}\n{"step":2,"ti') },
      { name: 'r1/checkpoints/000001000.json', data: enc.encode('{}') },
      { name: 'r1/checkpoints/best.json', data: enc.encode('{}') },
      { name: 'r1/episodes/x.npz', data: episodeBytes() },
    ]);
    const run = await ZipRun.read('r1.zip', zip);
    expect(run.name).toBe('r1');
    expect((await run.run()).status).toBe('running');
    expect(await run.metrics()).toEqual([{ step: 1, time: 0 }]);
    expect(await run.checkpoints()).toEqual(['best', '000001000']);
    expect(await run.episodes()).toEqual([]);
    expect((await run.episode('x.npz')).frames).toHaveLength(2);
    await expect(run.packageBytes()).rejects.toThrow('the run has no package.llpkg');
  });
});
