import { describe, expect, it } from 'vitest';
import { cursorSvg, ToolCursor, type CursorInk, type ToolIcon } from './ToolCursor';
import type { ToolName } from './types';

const TOOLS: ToolName[] = ['select', 'initial', 'dimension', 'bar', 'rack', 'spring', 'gear', 'wheel', 'propeller', 'mass', 'lockGear', 'motor', 'lever', 'pid', 'join', 'pin', 'slider', 'free', 'delete', 'chip', 'wire'];
const icon = (t: ToolName): ToolIcon => ({ svg: `<path id="${t}" d="M3 3h9" class="s"/>`, label: t, key: 'K' });

describe('tool cursors', () => {
  it('give every tool its own cursor in each style, with its hotspot and a fallback', () => {
    for (const ink of ['plain', 'blueprint', 'sketch'] as CursorInk[]) {
      const cursors = new ToolCursor(icon, () => ink);
      const all = TOOLS.map((t) => cursors.of(t));
      expect(new Set(all).size).toBe(TOOLS.length);
      for (const [i, t] of TOOLS.entries()) {
        const drawing = ['bar', 'rack', 'spring', 'gear', 'wheel', 'propeller'].includes(t);
        expect(all[i]).toMatch(drawing ? /^url\("data:image\/svg\+xml,[^"]+"\) 10 10, crosshair$/ : /^url\("data:image\/svg\+xml,[^"]+"\) 2 2, default$/);
        expect(cursors.of(t)).toBe(all[i]); // (made once)
      }
    }
  });

  it('follow the drawing style', () => {
    let ink: CursorInk = 'plain';
    const cursors = new ToolCursor(icon, () => ink);
    const plain = cursors.of('bar');
    ink = 'blueprint';
    expect(cursors.of('bar')).not.toBe(plain);
    expect(cursorSvg('bar', icon('bar'), 'blueprint')).toContain('#f2f7ff'); // white ink
    expect(cursorSvg('bar', icon('bar'), 'sketch')).toContain('opacity=".55"'); // gone over twice
    expect(cursorSvg('delete', icon('delete'), 'plain')).toContain('#b23a3a'); // red only where there is colour
    expect(cursorSvg('delete', icon('delete'), 'blueprint')).not.toContain('#b23a3a');
  });

  it('carry the toolbar icon on a plate, except Select (the arrow alone)', () => {
    expect(cursorSvg('pin', icon('pin'), 'plain')).toContain('<path id="pin"');
    expect(cursorSvg('select', icon('select'), 'plain')).not.toContain('id="select"');
    for (const t of TOOLS) {
      const svg = cursorSvg(t, icon(t), 'sketch');
      expect(svg.match(/<g\b/g)?.length ?? 0).toBe(svg.match(/<\/g>/g)?.length ?? 0); // (balanced)
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="32" height="32"/);
    }
  });
});
