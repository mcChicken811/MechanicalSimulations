import { describe, expect, it } from 'vitest';
import { rosGraphSvg } from './rosGraph';

/** Each box's or oval's text and its centre's height, from the SVG. */
function placed(svg: string): Map<string, { y: number; cls: string }> {
  const out = new Map<string, { y: number; cls: string }>();
  for (const m of svg.matchAll(/<g class="([^"]+)" data-key="[^"]+"><title>(?:node|topic) ([^<]+)<\/title><(?:ellipse cx="[\d.]+" cy|rect x="[\d.]+" y)="([\d.]+)"/g)) out.set(m[2], { y: Number(m[3]), cls: m[1] });
  return out;
}

describe('a chip’s ROS graph', () => {
  const nodes = [
    { name: 'sense', publishes: ['angle'], subscribes: ['bar_1/state'], timers: [] },
    { name: 'drive', publishes: ['motor_g1/command'], subscribes: ['angle', '/keyboard'], timers: [0.02] },
  ];
  const topics = [
    { name: 'motor_g1/command', to: 'motor M1' },
    { name: 'motor_g1/state', from: 'motor M1' },
    { name: 'bar_1/state', from: 'bar 1', dead: true },
    { name: 'wire_status', from: 'the chip' },
    { name: '/keyboard', from: 'the keyboard' },
  ];
  const svg = rosGraphSvg(nodes, topics, 300);
  const at = placed(svg);

  it('lays it out top to bottom: what comes in, each node below what it reads, the commands last', () => {
    expect(at.get('bar_1/state')!.y).toBeLessThan(at.get('sense')!.y);
    expect(at.get('sense')!.y).toBeLessThan(at.get('angle')!.y);
    expect(at.get('angle')!.y).toBeLessThan(at.get('drive')!.y);
    expect(at.get('drive')!.y).toBeLessThan(at.get('motor_g1/command')!.y);
  });

  it('shows what each wire’s topic connects to, a snapped one broken, an unused one faint; others only if used', () => {
    expect(svg).toContain('snapped'); // (a snapped wire's topic says so, not where it comes from)
    expect(svg).toContain('to motor M1');
    expect(svg).toContain('every 20 ms');
    expect(at.get('bar_1/state')!.cls).toContain('rg-dead');
    expect(at.get('motor_g1/state')!.cls).toContain('rg-faint');
    expect(at.has('/keyboard')).toBe(true);
    expect(at.has('wire_status')).toBe(false);
    expect(svg.match(/class="rg-edge/g)).toHaveLength(5); // sense: 1 publish, 1 subscription; drive: 1 and 2
  });

  it('survives a cycle between nodes', () => {
    const loop = rosGraphSvg([{ name: 'a', publishes: ['x'], subscribes: ['y'], timers: [] }, { name: 'b', publishes: ['y'], subscribes: ['x'], timers: [] }], [], 200);
    expect(placed(loop).size).toBe(4);
  });

  it('wraps a wide layer to the width, and draws the same graph the same way', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ name: `node_${i}`, publishes: [`out_${i}`], subscribes: ['bar_1/state'], timers: i % 2 ? [0.01, 0.1] : [] }));
    const wrapped = rosGraphSvg(many, topics, 240);
    expect(new Set([...placed(wrapped).values()].map((v) => v.y)).size).toBeGreaterThan(3); // more rows than layers
    expect(wrapped).toMatchSnapshot();
    expect(svg).toMatchSnapshot();
  });
});
