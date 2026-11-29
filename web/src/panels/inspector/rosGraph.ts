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

/** The topics drawn: the chip's own that the nodes use (and those it always has but the status and the keyboard), then those the nodes name beyond them; and which are used. */
function topicsShown(nodes: GraphNode[], topics: GraphTopic[]) {
  const known = new Map(topics.map((t) => [t.name, t]));
  const used = new Set(nodes.flatMap((n) => [...n.publishes, ...n.subscribes]));
  const all: GraphTopic[] = topics.filter((t) => used.has(t.name) || (!t.name.startsWith('/') && t.name !== 'wire_status'));
  for (const name of used) if (!known.has(name)) all.push({ name });
  return { all, used };
}

/** What a topic's box says under its name: snapped, or where it comes from or goes to. */
const topicCaption = (t: GraphTopic) => (t.dead ? 'snapped' : t.from ? `from ${t.from}` : t.to ? `to ${t.to}` : '');

/** A topic's box (faint if no node uses it). */
function topicItem(t: GraphTopic, used: boolean): Item {
  const caption = topicCaption(t);
  return { key: `t:${t.name}`, kind: 'topic', title: t.name, caption, w: Math.max(t.name.length, caption.length) * CHAR + 14, h: caption ? 30 : 18, rank: 0, x: 0, y: 0, faint: !used, dead: !!t.dead };
}

/** A node's oval, with its timers under its name. */
function nodeItem(n: GraphNode, i: number): Item {
  const caption = timersText(n.timers);
  return { key: `n:${i}`, kind: 'node', title: n.name, caption, w: Math.max(n.name.length, caption.length) * CHAR + 30, h: caption ? 34 : 24, rank: 1, x: 0, y: 0, faint: false, dead: false };
}

/** Layers: a topic below every node that publishes it, a node below every topic it reads (cycles stop growing). */
function rank(nodes: GraphNode[], nodeItems: Item[], topicItems: Map<string, Item>) {
  const publishers = new Map<string, number[]>();
  nodes.forEach((n, i) => n.publishes.forEach((t) => publishers.set(t, [...(publishers.get(t) ?? []), i])));
  const cap = 2 * nodes.length + 2;
  const set = (it: Item, r: number) => {
    const changed = r !== it.rank;
    it.rank = r;
    return changed;
  };
  for (let pass = 0; pass < cap; pass++) {
    let changed = false;
    nodes.forEach((n, i) => {
      changed = set(nodeItems[i], Math.min(cap, 1 + Math.max(0, ...n.subscribes.map((t) => topicItems.get(t)!.rank)))) || changed;
    });
    for (const [t, by] of publishers) changed = set(topicItems.get(t)!, Math.min(cap, 1 + Math.max(...by.map((i) => nodeItems[i].rank)))) || changed;
    if (!changed) break;
  }
}

/** Rows: each layer in order of where what feeds it sits (fewer crossings), wrapped to the width; the height they take. */
function layOut(items: Item[], edges: [Item, Item][], width: number): number {
  const ranks = [...new Set(items.map((it) => it.rank))].sort((a, b) => a - b);
  const order = new Map<Item, number>();
  const at = (it: Item) => {
    const from = edges.filter(([, b]) => b === it).map(([a]) => order.get(a)).filter((v): v is number => v !== undefined);
    return from.length ? from.reduce((s, v) => s + v, 0) / from.length : Infinity;
  };
  let y = 4;
  for (const r of ranks) {
    const row = items.filter((it) => it.rank === r);
    row.sort((a, b) => at(a) - at(b) || items.indexOf(a) - items.indexOf(b));
    for (const line of wrapped(row, width)) y = placeLine(line, y, width, order);
  }
  return Math.max(20, y - ROW + 4);
}

/** A row of items split into lines that fit the width. */
function wrapped(row: Item[], width: number): Item[][] {
  const lines: Item[][] = [[]];
  for (const it of row) {
    const line = lines[lines.length - 1];
    const total = line.reduce((s, x) => s + x.w + GAP, 0) + it.w;
    if (line.length && total > width - 4) lines.push([it]);
    else line.push(it);
  }
  return lines.filter((l) => l.length);
}

/** A line of items centred across the width at height y; where the next goes. Each item's place recorded in `order`. */
function placeLine(line: Item[], y: number, width: number, order: Map<Item, number>): number {
  const total = line.reduce((s, it) => s + it.w, 0) + GAP * (line.length - 1);
  let x = Math.max(2, (width - total) / 2);
  const h = Math.max(...line.map((it) => it.h));
  for (const it of line) {
    it.x = x + it.w / 2;
    it.y = y + h / 2;
    x += it.w + GAP;
    order.set(it, it.x);
  }
  return y + h + ROW;
}

/** An item's name, and its caption under it. */
function itemText(it: Item): string {
  const top = it.caption ? it.y - 4 : it.y + 4;
  return `<text x="${it.x}" y="${top}" class="rg-title">${esc(it.title)}</text>${it.caption ? `<text x="${it.x}" y="${it.y + 10}" class="rg-caption">${esc(it.caption)}</text>` : ''}`;
}

/** An item drawn: a node's oval or a topic's box, faint or broken if it is. */
function itemSvg(it: Item): string {
  const cls = `rg-${it.kind}${it.faint ? ' rg-faint' : ''}${it.dead ? ' rg-dead' : ''}`;
  const node = it.kind === 'node';
  const shape = node ? `<ellipse cx="${it.x}" cy="${it.y}" rx="${it.w / 2}" ry="${it.h / 2}"/>` : `<rect x="${it.x - it.w / 2}" y="${it.y - it.h / 2}" width="${it.w}" height="${it.h}" rx="3"/>`;
  return `<g class="${cls}" data-key="${esc(it.key)}"><title>${esc(`${node ? 'node' : 'topic'} ${it.title}`)}</title>${shape}${itemText(it)}</g>`;
}

/** An arrow from the bottom of a to the top of b (broken if either is). */
function edgeSvg([a, b]: [Item, Item]): string {
  const [x1, y1, x2, y2] = [a.x, a.y + a.h / 2, b.x, b.y - b.h / 2 - 2];
  const bend = Math.max(12, Math.abs(y2 - y1) / 2);
  return `<path class="rg-edge${a.dead || b.dead ? ' rg-dead' : ''}" d="M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}" marker-end="url(#rg-arrow)"/>`;
}

/**
 * The diagram of `nodes` and their topics as SVG, `width` px wide (as tall as it needs). `topics`
 * gives the chip's own topics (its wires', in order) with what they connect to; topics the nodes
 * name beyond those are the program's own.
 */
export function rosGraphSvg(nodes: GraphNode[], topics: GraphTopic[], width: number): string {
  const { all, used } = topicsShown(nodes, topics);
  const topicItems = new Map(all.map((t) => [t.name, topicItem(t, used.has(t.name))]));
  const nodeItems = nodes.map(nodeItem);
  const items = [...topicItems.values(), ...nodeItems];
  rank(nodes, nodeItems, topicItems);
  // edges: publisher → topic, topic → subscriber
  const edges: [Item, Item][] = nodes.flatMap((n, i) => [...n.publishes.map((t): [Item, Item] => [nodeItems[i], topicItems.get(t)!]), ...n.subscribes.map((t): [Item, Item] => [topicItems.get(t)!, nodeItems[i]])]);
  const height = layOut(items, edges, width);
  return `<svg class="ros-graph" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="The chip's ROS graph"><defs><marker id="rg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z"/></marker></defs>${edges.map(edgeSvg).join('')}${items.map(itemSvg).join('')}</svg>`;
}
