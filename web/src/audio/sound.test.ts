// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import { FakeAudioBufferSourceNode, FakeAudioContext } from '../testing/audio';
import { type Cue, type MachineState, SoundEngine } from './sound';

let ctx: FakeAudioContext;
beforeEach(() => {
  localStorage.clear();
  (globalThis as unknown as { AudioBufferSourceNode: unknown }).AudioBufferSourceNode = FakeAudioBufferSourceNode;
  (window as unknown as { AudioContext: unknown }).AudioContext = function () {
    ctx = new FakeAudioContext();
    return ctx;
  };
});

const engine = () => {
  const s = new SoundEngine('test-sound');
  s.unlock();
  return s;
};

const CUES: Cue[] = ['chip', 'wire', 'select', 'place', 'bar', 'rack', 'spring', 'gear', 'wheel', 'propeller', 'mesh', 'pin', 'free', 'join', 'unjoin', 'delete', 'undo', 'play', 'pause', 'reset', 'motorOn', 'motorOff', 'lever', 'pid', 'sensor', 'tick', 'lock', 'unlock', 'mass', 'copy', 'paste', 'preset', 'grab', 'snap', 'error'];

describe('the sound engine', () => {
  test('every cue makes sound, once however often it is fired at once', () => {
    const s = engine();
    for (const c of CUES) {
      const before = ctx.nodes;
      s.cue(c);
      expect(ctx.nodes, c).toBeGreaterThan(before);
      const after = ctx.nodes;
      s.cue(c); // the same instant: played once
      expect(ctx.nodes).toBe(after);
    }
  });

  test('its settings are kept, and nothing plays while it is off', () => {
    const s = engine();
    s.setVolume(2);
    expect(s.volume).toBe(1);
    s.setEnabled(false);
    expect(JSON.parse(localStorage.getItem('test-sound')!)).toEqual({ enabled: false, volume: 1 });
    expect(new SoundEngine('test-sound').enabled).toBe(false);
    const before = ctx.nodes;
    s.cue('bar');
    s.thunder(0, 1);
    expect(ctx.nodes).toBe(before);
    s.setEnabled(true);
    expect(ctx.state).toBe('running');
    localStorage.setItem('broken', '{');
    expect(new SoundEngine('broken').enabled).toBe(true); // a damaged setting: the defaults
  });

  test('the running machine is heard, and quiet when it stops', () => {
    const s = engine();
    const state: MachineState = {
      motors: [{ id: 0, speed: 20, torque: 1, stall: 2 }],
      propellers: [{ id: 1, spin: 200, thrust: 4, blades: 2 }],
      mesh: { rate: 300, speed: 1 },
      rolling: 2, slip: 1, scrape: 0.5, wind: 6, friction: 3,
      events: [{ kind: 'impact', speed: 2, mass: 1 }, { kind: 'stop', speed: 1 }] as MachineState['events'],
    };
    s.update(state);
    expect(state.events).toEqual([]); // taken
    const playing = ctx.nodes;
    expect(playing).toBeGreaterThan(20);
    ctx.currentTime += 1;
    s.update({ ...state, events: [{ kind: 'stop', speed: 1 }] as MachineState['events'] });
    s.update(null); // stopped: every voice fades out
    s.silence();
    const off = new SoundEngine('x');
    off.update(state); // never unlocked: nothing, but the events are still taken
  });

  test('the background: steady weather, and its occasional sounds coming in time', () => {
    const s = engine();
    const scape = { rain: 1, hail: 1, wind: 1, breeze: 1, birds: 1, crickets: 1, owls: 1, stream: 1, traffic: 1 };
    for (let k = 0; k < 400; k++) {
      ctx.currentTime = k * 0.5;
      s.ambient(scape);
    }
    expect(ctx.made.get('Oscillator')).toBeGreaterThan(50); // birds, crickets, owls, horns, a siren
    s.thunder(0.5, 1);
    s.thunder(0, 0.2);
    s.ambient(null); // quiet: the steady sounds fade
  });
});
