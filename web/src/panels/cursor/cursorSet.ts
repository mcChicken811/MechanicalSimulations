/**
 * The cursor set: one SVG cursor per form (cursorArt), given to the browser as CSS custom
 * properties, as tldraw does (`--tl-cursor-grab`, …): `--cursor-tool-bar`, `--cursor-grab`, … and the
 * wheel's frames, `--cursor-loading-0` to `-7`. Each holds `url(data:…) x y, fallback`, the fallback
 * a system cursor of the same meaning. The drawing styles redefine them under `html.theme-blueprint`
 * and `html.theme-sketch`, so a change of style changes every cursor with no code.
 *
 * What uses them names a form (`cursorValue('grab')` is `var(--cursor-grab)`): whatever is in
 * charge of the drawing sets its `cursor` to that (ToolController, the Cursor); the page's elements
 * name theirs in the stylesheet (style.css: the arrow by default, the pointing hand on what is
 * clicked, the text bar on what is typed in; the graph panel from its code). The images are
 * decoded once at start, so a cursor shown for the first time does not wait on its image.
 *
 * @module
 */
import type { ToolName } from '../../tools/types';
import { cursorArt, WHEEL_FRAMES, type CursorForm, type CursorInk, type CursorShape, type ToolIcon } from './cursorArt';

const TOOLS: ToolName[] = ['select', 'initial', 'dimension', 'bar', 'rack', 'spring', 'gear', 'wheel', 'propeller', 'mass', 'lockGear', 'motor', 'lever', 'pid', 'join', 'pin', 'slider', 'free', 'delete', 'chip', 'wire'];
const SHAPES: Exclude<CursorShape, 'loading'>[] = ['arrow', 'point', 'grab', 'grabbing', 'move', 'copy', 'text', 'ew-resize', 'ns-resize', 'nwse-resize', 'cross'];
const DRAWING = new Set<ToolName>(['bar', 'rack', 'spring', 'gear', 'wheel', 'propeller']);

/** Every form but the wheel, which is its frames. */
export const CURSOR_FORMS: CursorForm[] = [...TOOLS.map((t) => `tool:${t}` as const), ...SHAPES];

/** A form's custom property (`tool:bar` → `--cursor-tool-bar`; the wheel's frame k → `--cursor-loading-k`). */
export function cursorVar(form: CursorForm, frame?: number): string {
  return `--cursor-${form.replace(':', '-')}${form === 'loading' ? `-${frame ?? 0}` : ''}`;
}

/** The CSS `cursor` value for a form, in whatever drawing style the page is in. */
export function cursorValue(form: CursorForm, frame?: number): string {
  return `var(${cursorVar(form, frame)})`;
}

/** The system's cursor of the same meaning, if an image cannot be shown. */
function fallback(form: CursorForm): string {
  if (form.startsWith('tool:')) return DRAWING.has(form.slice(5) as ToolName) ? 'crosshair' : 'default';
  return ({ arrow: 'default', point: 'pointer', grab: 'grab', grabbing: 'grabbing', move: 'move', copy: 'copy', loading: 'progress', text: 'text', 'ew-resize': 'ew-resize', 'ns-resize': 'ns-resize', 'nwse-resize': 'nwse-resize', cross: 'crosshair' } as const)[form as CursorShape];
}

/** Every cursor's data URL and its CSS value, by style and custom property. */
function entries(icons: (t: ToolName) => ToolIcon | null): { ink: CursorInk; prop: string; url: string; value: string }[] {
  const out: { ink: CursorInk; prop: string; url: string; value: string }[] = [];
  for (const ink of ['plain', 'blueprint', 'sketch'] as CursorInk[]) {
    const add = (form: CursorForm, frame?: number) => {
      const art = cursorArt(form, form.startsWith('tool:') ? icons(form.slice(5) as ToolName) : null, ink, frame);
      const url = `data:image/svg+xml,${encodeURIComponent(art.svg)}`;
      out.push({ ink, prop: cursorVar(form, frame), url, value: `url("${url}") ${art.hot[0]} ${art.hot[1]}, ${fallback(form)}` });
    };
    for (const f of CURSOR_FORMS) add(f);
    for (let k = 0; k < WHEEL_FRAMES; k++) add('loading', k);
  }
  return out;
}

/** The set as a stylesheet: the plain style on `:root`, the others under their page classes. */
export function cursorSetCss(icons: (t: ToolName) => ToolIcon | null): string {
  const scope: Record<CursorInk, string> = { plain: ':root', blueprint: 'html.theme-blueprint', sketch: 'html.theme-sketch' };
  const rules = new Map<CursorInk, string[]>();
  for (const e of entries(icons)) rules.set(e.ink, [...(rules.get(e.ink) ?? []), `  ${e.prop}: ${e.value};`]);
  return [...rules].map(([ink, lines]) => `${scope[ink]} {\n${lines.join('\n')}\n}`).join('\n');
}

/** Put the set on the page (a `<style id="cursor-set">`) and decode its images, so none waits when first shown. */
export function installCursorSet(icons: (t: ToolName) => ToolIcon | null) {
  const style = document.createElement('style');
  style.id = 'cursor-set';
  style.textContent = cursorSetCss(icons);
  document.head.append(style);
  for (const e of entries(icons)) {
    const img = new Image();
    img.src = e.url;
    void img.decode().catch(() => {}); // (a failure only means its first showing may wait)
  }
}
