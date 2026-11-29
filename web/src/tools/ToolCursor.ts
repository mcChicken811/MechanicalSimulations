/**
 * The drawing's cursor for each tool, so the tool in use shows where the user looks: an arrow (or a
 * crosshair, for the tools that draw a part) with the tool's toolbar icon on a small plate beside
 * it. Drawn in the page's drawing style: dark on white plainly, white on blueprint blue, graphite
 * on paper in pencil (gone over twice, the plate's corners uneven). The images are SVG data URLs,
 * made once per tool and style.
 *
 * @module
 */
import type { ToolName } from './types';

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

/** Where the click lands (px, in the 32 × 32 image). */
const ARROW_HOT = [2, 2];
const CROSS_HOT = [10, 10];

/** The tools' cursors (CSS `cursor` values), by tool and drawing style. */
export class ToolCursor {
  private readonly cache = new Map<string, string>();

  /** `icons`: each tool's toolbar icon; `ink`: the page's drawing style now. */
  constructor(
    private readonly icons: (tool: ToolName) => ToolIcon | null,
    private readonly ink: () => CursorInk,
  ) {}

  /** The cursor for a tool, in the drawing style now. */
  of(tool: ToolName): string {
    const ink = this.ink();
    const key = `${tool}|${ink}`;
    let c = this.cache.get(key);
    if (!c) {
      const cross = DRAWING.has(tool);
      const [x, y] = cross ? CROSS_HOT : ARROW_HOT;
      c = `url("data:image/svg+xml,${encodeURIComponent(cursorSvg(tool, this.icons(tool), ink))}") ${x} ${y}, ${cross ? 'crosshair' : 'default'}`;
      this.cache.set(key, c);
    }
    return c;
  }
}

/** A tool's cursor image: 32 × 32 SVG. */
export function cursorSvg(tool: ToolName, icon: ToolIcon | null, ink: CursorInk): string {
  const k = INKS[ink];
  const sketch = ink === 'sketch';
  const twice = (inner: string) => (sketch ? `${inner}<g transform="translate(.4 .3)" opacity=".55">${inner}</g>` : inner); // pencil: gone over twice
  let out = '';
  if (DRAWING.has(tool)) {
    const arms = 'M10 1v6M10 13v6M1 10h6M13 10h6';
    out += `<path d="${arms}" stroke="${k.halo}" stroke-width="3.6" stroke-linecap="round"/>`;
    out += twice(`<path d="${arms}" stroke="${k.ink}" stroke-width="1.5" stroke-linecap="round"/>`);
  } else if (sketch) {
    out += `<path d="${ARROW_SKETCH}" fill="${k.halo}"/>` + twice(`<path d="${ARROW_SKETCH}" fill="none" stroke="${k.ink}" stroke-width="1.3" stroke-linejoin="round"/>`);
  } else {
    out += `<path d="${ARROW}" fill="${k.ink}" stroke="${k.halo}" stroke-width="1.4" stroke-linejoin="round"/>`;
  }
  if (icon && tool !== 'select') {
    // the plate: rounded plainly, square on the blueprint, no corner like another in pencil
    const plate =
      ink === 'blueprint'
        ? '<rect x="14.5" y="14.5" width="17" height="17" rx="1.5"/>'
        : sketch
          ? '<path d="M15.6 14.6c4.6-.4 10.2.2 14.6-.2.9 4.5.6 11.2.9 15.9-4.8.6-10.3.2-15.7.4-.5-5-.3-11.4.2-16.1z"/>'
          : '<rect x="14.5" y="14.5" width="17" height="17" rx="4"/>';
    out += `<g fill="${k.plate}" stroke="${k.rim}" stroke-width="1">${plate}</g>`;
    const c = tool === 'delete' ? k.danger : k.ink;
    const glyph = `<g transform="translate(15 15)" fill="${c}" stroke="${c}" stroke-width="0">${icon.svg}</g>`;
    out += `<style>.s{fill:none;stroke-width:1.6px}.d{stroke-dasharray:2 1.5}</style>${twice(glyph)}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${out}</svg>`;
}

/** Each tool's icon, name and key from the left toolbar's buttons (`#tools button[data-tool]`). */
export function iconsFromToolbar(root: ParentNode): (tool: ToolName) => ToolIcon | null {
  const icons = new Map<string, ToolIcon>();
  root.querySelectorAll<HTMLButtonElement>('#tools button[data-tool]').forEach((b) => {
    const svg = b.querySelector('svg');
    const label = [...b.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
    icons.set(b.dataset.tool!, { svg: svg ? new XMLSerializer().serializeToString(svg).replace(/^<svg[^>]*>|<\/svg>$/g, '') : '', label, key: b.querySelector('kbd')?.textContent ?? '' });
  });
  return (tool) => icons.get(tool) ?? null;
}
