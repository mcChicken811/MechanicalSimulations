/**
 * A Web Audio context for unit tests: every node and parameter answers whatever is called on it
 * (connect returns the node connected to, as the real ones do), and the nodes made are counted by
 * kind. Not part of the app.
 *
 * @module
 */

/** A parameter or node that accepts any call: values set stick, methods do nothing. */
function anything(made?: () => void, proto: object = Object.prototype): Record<string, unknown> {
  made?.();
  const store = Object.create(proto) as Record<string | symbol, unknown>;
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'connect') return (n: unknown) => n;
      if (k === 'then') return undefined; // (not a promise)
      if (typeof k === 'string' && /^[a-z]+$/.test(k) && ['frequency', 'gain', 'Q', 'pan', 'detune', 'threshold', 'ratio', 'playbackRate'].includes(k)) return (t[k] = anything());
      return () => undefined;
    },
  });
}

/** What the fake buffer sources are instances of: set it as the global AudioBufferSourceNode. */
export class FakeAudioBufferSourceNode {}

export class FakeAudioContext {
  currentTime = 0;
  state: 'running' | 'suspended' = 'running';
  readonly sampleRate = 8000;
  readonly destination = anything();
  /** How many nodes of each kind were made ('Oscillator', 'Gain', …). */
  readonly made = new Map<string, number>();

  constructor() {
    for (const kind of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'DynamicsCompressor', 'StereoPanner', 'WaveShaper', 'Convolver', 'Delay']) {
      const proto = kind === 'BufferSource' ? FakeAudioBufferSourceNode.prototype : Object.prototype;
      (this as unknown as Record<string, unknown>)[`create${kind}`] = () => anything(() => this.made.set(kind, (this.made.get(kind) ?? 0) + 1), proto);
    }
  }

  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length);
    return { getChannelData: () => data, length };
  }

  createPeriodicWave() {
    return {};
  }

  resume() {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }

  /** Nodes made so far, of every kind. */
  get nodes(): number {
    return [...this.made.values()].reduce((a, b) => a + b, 0);
  }
}
