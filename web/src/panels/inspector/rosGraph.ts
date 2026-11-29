/**
 * A chip's ROS graph as a diagram, as `rqt_graph` draws one: nodes as ovals, topics as boxes,
 * arrows from a publisher to its topic and from a topic to each subscriber. Laid out top to
 * bottom in layers: what comes into the chip first (its wires' readings, `wire_status`,
 * `/keyboard`), then each node below what it reads and each topic below who publishes it, so the
 * commands to its wires come last. A topic shows where it comes from or goes to on the machine;
 * a snapped wire's topic is drawn broken, one no node uses faint. Plain SVG text, no DOM needed.
 *
 * @module
 */
import type { GraphNode } from '../../mechanics/chips/runtime';
import { esc } from '../../ui/dom';

/** A topic of the diagram: its name, and what it comes from or goes to on the machine. */
export interface GraphTopic {
  name: string;
  /** "bar 1", "motor M1": what publishes it outside the program. */
  from?: string;
  /** "motor M1": what it drives outside the program. */
  to?: string;
  /** Its wire snapped: nothing passes along it. */
  dead?: boolean;
}

interface Item {
  key: string;
  kind: 'node' | 'topic';
  title: string;
  caption: string;
  w: number;
  h: number;
  rank: number;
  x: number;
  y: number;
  faint: boolean;
  dead: boolean;
}

const CHAR = 6.3; // px per character of the 10.5 px monospace text
const GAP = 10; // px between items in a row
const ROW = 30; // px between layers, room for the arrows

/** A node's timers in words: "every 20 ms", "every 20, 100 ms". */
function timersText(timers: number[]): string {
  if (!timers.length) return '';
  const ms = [...new Set(timers.map((s) => +(s * 1000).toPrecision(3)))];
  return `every ${ms.join(', ')} ms`;
}

/**
 * The diagram of `nodes` and their topics as SVG, `width` px wide (as tall as it needs). `topics`
 * gives the chip's own topics (its wires', in order) with what they connect to; topics the nodes
 * name beyond those are the program's own.
 */
export function rosGraphSvg(nodes: GraphNode[], topics: GraphTopic[], width: number): string {
  const known = new Map(topics.map((t) => [t.name, t]));
  const used = new Set(nodes.flatMap((n) => [...n.publishes, ...n.subscribes]));
  const all: GraphTopic[] = [...topics.filter((t) => used.has(t.name) || (!t.name.startsWith('/') && t.name !== 'wire_status'))];
  for (const name of used) if (!known.has(name)) all.push({ name });
  const items: Item[] = [];
  const topicItem = new Map<string, Item>();
  for (const t of all) {
    const caption = t.dead ? 'snapped' : t.from ? `from ${t.from}` : t.to ? `to ${t.to}` : '';
    const it: Item = { key: `t:${t.name}`, kind: 'topic', title: t.name, caption, w: 0, h: caption ? 30 : 18, rank: 0, x: 0, y: 0, faint: !used.has(t.name), dead: !!t.dead };
    it.w = Math.max(it.title.length, caption.length) * CHAR + 14;
    items.push(it);
    topicItem.set(t.name, it);
  }
  const nodeItems = nodes.map((n, i): Item => {
    const caption = timersText(n.timers);
    const it: Item = { key: `n:${i}`, kind: 'node', title: n.name, caption, w: Math.max(n.name.length, caption.length) * CHAR + 30, h: caption ? 34 : 24, rank: 1, x: 0, y: 0, faint: false, dead: false };
    items.push(it);
    return it;
  });

  // layers: a topic below every node that publishes it, a node below every topic it reads (cycles stop growing)
  const publishers = new Map<string, number[]>();
  nodes.forEach((n, i) => n.publishes.forEach((t) => publishers.set(t, [...(publishers.get(t) ?? []), i])));
  const cap = 2 * nodes.length + 2;
  for (let pass = 0; pass < cap; pass++) {
    let changed = false;
    nodes.forEach((n, i) => {
      const r = Math.min(cap, 1 + Math.max(0, ...n.subscribes.map((t) => topicItem.get(t)!.rank)));
      if (r !== nodeItems[i].rank) [nodeItems[i].rank, changed] = [r, true];
    });
    for (const [t, by] of publishers) {
      const r = Math.min(cap, 1 + Math.max(...by.map((i) => nodeItems[i].rank)));
      if (r !== topicItem.get(t)!.rank) [topicItem.get(t)!.rank, changed] = [r, true];
    }
    if (!changed) break;
  }

  // edges: publisher → topic, topic → subscriber
  const edges: [Item, Item][] = [];
  nodes.forEach((n, i) => {
    for (const t of n.publishes) edges.push([nodeItems[i], topicItem.get(t)!]);
    for (const t of n.subscribes) edges.push([topicItem.get(t)!, nodeItems[i]]);
  });

  // rows: each layer in order of where what feeds it sits (fewer crossings), wrapped to the width
  const ranks = [...new Set(items.map((it) => it.rank))].sort((a, b) => a - b);
  let y = 4;
  const order = new Map<Item, number>();
  for (const r of ranks) {
    const row = items.filter((it) => it.rank === r);
    const at = (it: Item) => {
      const from = edges.filter(([, b]) => b === it).map(([a]) => order.get(a)).filter((v): v is number => v !== undefined);
      return from.length ? from.reduce((s, v) => s + v, 0) / from.length : Infinity;
    };
    row.sort((a, b) => at(a) - at(b) || items.indexOf(a) - items.indexOf(b));
    let line: Item[] = [];
    const place = () => {
      const total = line.reduce((s, it) => s + it.w, 0) + GAP * (line.length - 1);
      let x = Math.max(2, (width - total) / 2);
      const h = Math.max(...line.map((it) => it.h));
      for (const it of line) {
        it.x = x + it.w / 2;
        it.y = y + h / 2;
        x += it.w + GAP;
        order.set(it, it.x);
      }
      y += h + ROW;
      line = [];
    };
    for (const it of row) {
      const total = line.reduce((s, x) => s + x.w + GAP, 0) + it.w;
      if (line.length && total > width - 4) place();
      line.push(it);
    }
    if (line.length) place();
  }
  const height = Math.max(20, y - ROW + 4);

  const text = (it: Item) => {
    const top = it.caption ? it.y - 4 : it.y + 4;
    return `<text x="${it.x}" y="${top}" class="rg-title">${esc(it.title)}</text>${it.caption ? `<text x="${it.x}" y="${it.y + 10}" class="rg-caption">${esc(it.caption)}</text>` : ''}`;
  };
  const shapes = items
    .map((it) => {
      const cls = `rg-${it.kind}${it.faint ? ' rg-faint' : ''}${it.dead ? ' rg-dead' : ''}`;
      const shape = it.kind === 'node' ? `<ellipse cx="${it.x}" cy="${it.y}" rx="${it.w / 2}" ry="${it.h / 2}"/>` : `<rect x="${it.x - it.w / 2}" y="${it.y - it.h / 2}" width="${it.w}" height="${it.h}" rx="3"/>`;
      return `<g class="${cls}" data-key="${esc(it.key)}"><title>${esc(it.kind === 'node' ? `node ${it.title}` : `topic ${it.title}`)}</title>${shape}${text(it)}</g>`;
    })
    .join('');
  const lines = edges
    .map(([a, b]) => {
      const [x1, y1, x2, y2] = [a.x, a.y + a.h / 2, b.x, b.y - b.h / 2 - 2];
      const bend = Math.max(12, Math.abs(y2 - y1) / 2);
      return `<path class="rg-edge${a.dead || b.dead ? ' rg-dead' : ''}" d="M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}" marker-end="url(#rg-arrow)"/>`;
    })
    .join('');
  return `<svg class="ros-graph" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="The chip's ROS graph"><defs><marker id="rg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z"/></marker></defs>${lines}${shapes}</svg>`;
}
