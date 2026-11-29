import { describe, expect, test } from 'vitest';
import type { FromWorker } from './protocol';
import { type ChipHost, ChipWorkerCore, NETWORK, NetworkGuard } from './ChipWorkerCore';

const FILES = { core: '/py/', packages: '/pkg/' };

describe('the chips’ worker', () => {
  test('the network goes while programs run, from the scope and what it inherits, and comes back', () => {
    const proto = { fetch: () => 1, WebSocket: class {} };
    const scope = Object.create(proto) as Record<string, unknown>;
    Object.defineProperty(scope, 'XMLHttpRequest', { value: 1, configurable: true });
    Object.defineProperty(scope, 'caches', { value: 2, configurable: false }); // cannot be taken: left
    const guard = new NetworkGuard(scope);
    guard.take();
    expect(['fetch', 'WebSocket', 'XMLHttpRequest'].map((n) => n in scope)).toEqual([false, false, false]);
    expect(scope.caches).toBe(2);
    guard.giveBack();
    expect(typeof scope.fetch).toBe('function');
    expect(scope.XMLHttpRequest).toBe(1);
    expect(NETWORK).toContain('fetch');
  });

  /** A worker with a host that records what it is asked, and whose Python fails to start `failures` times. */
  const worker = (failures = 0) => {
    const posted: FromWorker[] = [];
    const calls: string[] = [];
    const scope = { fetch: () => 0 } as Record<string, unknown>;
    const host: ChipHost = {
      packages: async () => void calls.push(`packages, fetch ${'fetch' in scope}`),
      load: () => (calls.push(`load, fetch ${'fetch' in scope}`), 'loaded'),
      tick: () => ({ outputs: new Map(), logs: [], errors: [] }),
      reset: () => void calls.push('reset'),
    };
    let starts = 0;
    const core = new ChipWorkerCore((m) => posted.push(m), new NetworkGuard(scope), async (_, stage) => {
      stage('python');
      if (starts++ < failures) throw new Error('no Python');
      return host;
    });
    return { core, posted, calls };
  };

  test('loads Python with the network, the programs without it; then ticks and resets', async () => {
    const { core, posted, calls } = worker();
    await core.receive({ id: 1, kind: 'load', files: FILES, chips: [], seed: 0 });
    expect(posted).toEqual([{ id: 1, stage: 'python' }, { id: 1, stage: 'packages' }, { id: 1, stage: 'programs' }, { id: 1, result: 'loaded' }]);
    expect(calls).toEqual(['packages, fetch true', 'load, fetch false']);
    await core.receive({ id: 2, kind: 'tick', inputs: new Map() });
    expect(posted.at(-1)).toMatchObject({ id: 2, result: { logs: [] } });
    await core.receive({ id: 3, kind: 'reset' });
    expect(posted.at(-1)).toEqual({ id: 3, result: null });
    await core.receive({ id: 4, kind: 'load', files: FILES, chips: [], seed: 1 });
    expect(posted.filter((m) => 'stage' in m && m.stage === 'python').length).toBe(1); // Python started once
  });

  test('a tick before loading, or Python failing to start, is answered with why; a later load tries again', async () => {
    const { core, posted } = worker(1);
    await core.receive({ id: 1, kind: 'tick', inputs: new Map() });
    expect(posted.at(-1)).toEqual({ id: 1, failed: 'Python is not loaded' });
    await core.receive({ id: 2, kind: 'load', files: FILES, chips: [], seed: 0 });
    expect(posted.at(-1)).toEqual({ id: 2, failed: 'no Python' });
    await core.receive({ id: 3, kind: 'load', files: FILES, chips: [], seed: 0 });
    expect(posted.at(-1)).toEqual({ id: 3, result: 'loaded' });
  });
});
