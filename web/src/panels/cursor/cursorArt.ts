/**
 * The drawing's cursors as pictures, for the cursor set (cursorSet) to give the browser: each tool's, an
 * arrow (or a crosshair, for the tools that draw a part) with the tool's toolbar icon on a small
 * plate beside it; and the shapes of what a press does, whatever the tool: an arrow, an open hand
 * over what can be pulled, a closed one pulling, a pointing one over what a click selects or
 * measures, four arrows to move, an arrow with a plus to place a copy, a wheel while loading; and
 * the page's: a text bar over what can be typed in, two-headed arrows to resize or drag a value, a
 * plain crosshair over a graph. Drawn in the page's drawing
 * style: dark on white plainly, white on blueprint blue, graphite on paper in pencil (gone over
 * twice, the plate's corners uneven). Plain SVG markup, 32 × 32 px (the size every browser takes for
 * a cursor), with the point the click lands on. The wheel is drawn in eight frames, a turn apart by an
 * eighth: a CSS cursor cannot be animated, so it is turned by showing them in turn.
 *
 * @module
 */
import type { ToolName } from '../../tools/types';

/** The page's drawing style, as the cursors take it. */
export type CursorInk = 'plain' | 'blueprint' | 'sketch';

/** A tool as its toolbar button shows it. */
export interface ToolIcon {
  /** The icon's markup inside its `<svg viewBox="0 0 16 16">`: filled shapes, `.s` stroked, `.d` dashed. */
  svg: string;
  /** Its name, as on the button ("Draw bar"). */
  label: string;
  /** Its key ("B"). */
  key: string;
}

/** The cursors that say what a press does, whatever the tool. */
export type CursorShape = 'arrow' | 'point' | 'grab' | 'grabbing' | 'move' | 'copy' | 'loading' | 'text' | 'ew-resize' | 'ns-resize' | 'nwse-resize' | 'cross';

/** A cursor form: a tool's own (`tool:bar`), or a shape. */
export type CursorForm = `tool:${ToolName}` | CursorShape;

/** The loading wheel's frames, each turned an eighth from the last. */
export const WHEEL_FRAMES = 8;

/** A cursor's picture, and where the click lands in it (px from its top left). */
export interface CursorArt {
  svg: string;
  hot: [number, number];
}

/** The tools that draw a part: a crosshair, as their first click places a point exactly. */
const DRAWING = new Set<ToolName>(['bar', 'rack', 'spring', 'gear', 'wheel', 'propeller']);

/** Each style's colours: the ink, the halo around it (so it reads on any background), the plate. */
const INKS: Record<CursorInk, { ink: string; halo: string; plate: string; rim: string; danger: string }> = {
  plain: { ink: '#2b2d31', halo: '#ffffff', plate: '#ffffff', rim: '#8a8d94', danger: '#b23a3a' },
  blueprint: { ink: '#f2f7ff', halo: '#1e4882', plate: '#1e4882', rim: '#f2f7ff', danger: '#f2f7ff' },
  sketch: { ink: '#2a2a2e', halo: '#fbf8ef', plate: '#fbf8ef', rim: '#2a2a2e', danger: '#2a2a2e' },
};

/** The arrow, tip at (2, 2); in pencil, a hand-drawn one a little off true. */
const ARROW = 'M2 2v17.2l4.4-4 3.1 7 3-1.3-3-6.9h6z';
const ARROW_SKETCH = 'M2.2 2 2.5 19.2l4.2-3.9 3 6.8 3.1-1.4-2.9-6.8 5.8-.2z';
const ARROW_HOT: [number, number] = [2, 2];
const CROSS_HOT: [number, number] = [10, 10];

/** The hands: outline (filled with the halo, drawn in the ink), the lines between the fingers, where the click lands. */
const HANDS: Record<'point' | 'grab' | 'grabbing', { d: string; lines: string; hot: [number, number] }> = {
  point: {
    d: 'M7.5 3.5a1.5 1.5 0 0 1 3 0V11a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v6c0 3-2 5.5-5.5 5.5H11c-2 0-3-1-4-2.5l-3.4-5.2a1.4 1.4 0 0 1 2.2-1.8L7.5 17z',
    lines: 'M10.5 11v3.5M13.5 12v3M16.5 13v2.5',
    hot: [9, 2],
  },
  grab: {
    d: 'M8 13V6.5a1.5 1.5 0 0 1 3 0V11 4.5a1.5 1.5 0 0 1 3 0V11 5.5a1.5 1.5 0 0 1 3 0v6V8a1.5 1.5 0 0 1 3 0v10c0 3.5-2.5 6.5-6 6.5h-2.5c-2.2 0-3.5-1-4.6-2.6L4 16.5a1.5 1.5 0 0 1 2.4-1.8L8 16.5z',
    lines: '',
    hot: [12, 13],
  },
  grabbing: {
    d: 'M8 14v-2.5a1.5 1.5 0 0 1 3 0V11a1.5 1.5 0 0 1 3 0v0a1.5 1.5 0 0 1 3 0v.5a1.5 1.5 0 0 1 3 0V18c0 3.5-2.5 6.5-6 6.5h-2.5c-2.2 0-3.5-1-4.6-2.6L5 17.5a1.5 1.5 0 0 1 2.4-1.8L8 16.5z',
    lines: 'M11 11v3M14 11v3M17 11.5v3',
    hot: [12, 14],
  },
};

/** The shapes drawn as lines alone (with a halo), and where the click lands: moving (four arrows), typing (a text bar), resizing (two heads), a graph's crosshair. */
const LINES: Record<'move' | 'text' | 'ew-resize' | 'ns-resize' | 'nwse-resize' | 'cross', { d: string; hot: [number, number] }> = {
  move: { d: 'M12 2.5v19M2.5 12h19M9 5.5l3-3 3 3M9 18.5l3 3 3-3M5.5 9l-3 3 3 3M18.5 9l3 3-3 3', hot: [12, 12] },
  text: { d: 'M5.5 3c1.5 0 2.5.6 2.5 2v14c0 1.4-1 2-2.5 2M10.5 3C9 3 8 3.6 8 5v14c0 1.4 1 2 2.5 2M6 12h4', hot: [8, 12] },
  'ew-resize': { d: 'M3 12h18M6.5 8.5 3 12l3.5 3.5M17.5 8.5 21 12l-3.5 3.5', hot: [12, 12] },
  'ns-resize': { d: 'M12 3v18M8.5 6.5 12 3l3.5 3.5M8.5 17.5 12 21l3.5-3.5', hot: [12, 12] },
  'nwse-resize': { d: 'M5 5l14 14M5 10V5h5M19 14v5h-5', hot: [12, 12] },
  cross: { d: 'M10 1v6M10 13v6M1 10h6M13 10h6', hot: [10, 10] },
};
/** Placing a copy: the arrow, with a plus on its plate. */
const PLUS_ICON: ToolIcon = { svg: '<path d="M8 3.5v9M3.5 8h9" class="s"/>', label: 'Copy', key: '' };

/** A form's picture in a drawing style (`icon`: the tool's toolbar icon, for a tool's form; `frame`: the wheel's). */
export function cursorArt(form: CursorForm, icon: ToolIcon | null, ink: CursorInk, frame = 0): CursorArt {
  if (form.startsWith('tool:')) {
    const tool = form.slice(5) as ToolName;
    return { svg: toolSvg(tool, icon, ink), hot: DRAWING.has(tool) ? CROSS_HOT : ARROW_HOT };
  }
  const shape = form as CursorShape;
  const own = SHAPE_ART[shape];
  if (own) return own(ink, frame);
  if (shape in LINES) return { svg: linesSvg(LINES[shape as keyof typeof LINES].d, ink), hot: LINES[shape as keyof typeof LINES].hot };
  const hand = shape as keyof typeof HANDS;
  return { svg: handSvg(hand, ink), hot: HANDS[hand].hot };
}

/** The forms drawn their own way: the arrow, the arrow with a plus (a copy), the loading wheel. */
const SHAPE_ART: Partial<Record<CursorShape, (ink: CursorInk, frame: number) => CursorArt>> = {
  arrow: (ink) => ({ svg: toolSvg('select', null, ink), hot: ARROW_HOT }),
  copy: (ink) => ({ svg: toolSvg('select', PLUS_ICON, ink, true), hot: ARROW_HOT }),
  loading: (ink, frame) => ({ svg: wheelSvg(ink, frame), hot: [16, 16] }),
};

const svgOf = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${inner}</svg>`;
/** In pencil, a line is gone over twice. */
const twice = (inner: string, ink: CursorInk) => (ink === 'sketch' ? `${inner}<g transform="translate(.4 .3)" opacity=".55">${inner}</g>` : inner);

/** A hand: filled with the style's halo and outlined in its ink. */
export function handSvg(kind: 'point' | 'grab' | 'grabbing', ink: CursorInk): string {
  const k = INKS[ink];
  const h = HANDS[kind];
  const line = (d: string, w: number) => `<path d="${d}" fill="none" stroke="${k.ink}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const drawn = line(h.d, 1.3) + (h.lines ? line(h.lines, 1) : '');
  return svgOf(`<path d="${h.d}" fill="${k.halo}" stroke="${k.halo}" stroke-width="3" stroke-linejoin="round"/>${twice(drawn, ink)}`);
}

/** The loading wheel: eight spokes round the centre, fading behind the leading one (`frame`: which leads), so the frames in turn spin it. */
function wheelSvg(ink: CursorInk, frame: number): string {
  const k = INKS[ink];
  let halo = '';
  let spokes = '';
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const d = `M${(16 + 5 * c).toFixed(2)} ${(16 + 5 * s).toFixed(2)}L${(16 + 11 * c).toFixed(2)} ${(16 + 11 * s).toFixed(2)}`;
    halo += `<path d="${d}"/>`;
    spokes += `<path d="${d}" opacity="${(1 - ((8 + frame - i) % 8) * 0.1).toFixed(1)}"/>`; // (turning clockwise: spoke `frame` leads, the one before it just behind)
  }
  return svgOf(`<g stroke="${k.halo}" stroke-width="5" stroke-linecap="round">${halo}</g>` + twice(`<g stroke="${k.ink}" stroke-width="2.6" stroke-linecap="round">${spokes}</g>`, ink));
}

/** A shape drawn as lines: the style's ink over a halo of its paper, so it reads on any background. */
function linesSvg(d: string, ink: CursorInk): string {
  const k = INKS[ink];
  const halo = `<path d="${d}" fill="none" stroke="${k.halo}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  return svgOf(halo + twice(`<path d="${d}" fill="none" stroke="${k.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`, ink));
}

/** A tool's cursor: the arrow or crosshair, and its icon on a plate (`plate`: even for Select, as for a copy). */
export function toolSvg(tool: ToolName, icon: ToolIcon | null, ink: CursorInk, plate = tool !== 'select'): string {
  const k = INKS[ink];
  const sketch = ink === 'sketch';
  let out = '';
  if (DRAWING.has(tool)) {
    const arms = 'M10 1v6M10 13v6M1 10h6M13 10h6';
    out += `<path d="${arms}" stroke="${k.halo}" stroke-width="3.6" stroke-linecap="round"/>`;
    out += twice(`<path d="${arms}" stroke="${k.ink}" stroke-width="1.5" stroke-linecap="round"/>`, ink);
  } else if (sketch) {
    out += `<path d="${ARROW_SKETCH}" fill="${k.halo}"/>` + twice(`<path d="${ARROW_SKETCH}" fill="none" stroke="${k.ink}" stroke-width="1.3" stroke-linejoin="round"/>`, ink);
  } else {
    out += `<path d="${ARROW}" fill="${k.ink}" stroke="${k.halo}" stroke-width="1.4" stroke-linejoin="round"/>`;
  }
  if (icon && plate) {
    // the plate: rounded plainly, square on the blueprint, no corner like another in pencil
    const shape =
      ink === 'blueprint'
        ? '<rect x="14.5" y="14.5" width="17" height="17" rx="1.5"/>'
        : sketch
          ? '<path d="M15.6 14.6c4.6-.4 10.2.2 14.6-.2.9 4.5.6 11.2.9 15.9-4.8.6-10.3.2-15.7.4-.5-5-.3-11.4.2-16.1z"/>'
          : '<rect x="14.5" y="14.5" width="17" height="17" rx="4"/>';
    out += `<g fill="${k.plate}" stroke="${k.rim}" stroke-width="1">${shape}</g>`;
    const c = tool === 'delete' ? k.danger : k.ink;
    // (the icon's classes are its own: an inline SVG's style would reach the whole page)
    const glyph = `<g transform="translate(15 15)" fill="${c}" stroke="${c}" stroke-width="0">${icon.svg.replace(/class="s d"/g, 'fill="none" stroke-width="1.6" stroke-dasharray="2 1.5"').replace(/class="s"/g, 'fill="none" stroke-width="1.6"')}</g>`;
    out += twice(glyph, ink);
  }
  return svgOf(out);
}
