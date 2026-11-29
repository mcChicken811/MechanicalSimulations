import { describe, expect, it } from 'vitest';
import type { ToolName } from '../../tools/types';
import { cursorArt, handSvg, toolSvg, WHEEL_FRAMES, type CursorForm, type CursorInk, type ToolIcon } from './cursorArt';
import { CURSOR_FORMS, cursorSetCss, cursorValue, cursorVar } from './cursorSet';

const INKS: CursorInk[] = ['plain', 'blueprint', 'sketch'];
const icon = (t: ToolName): ToolIcon => ({ svg: `<path id="${t}" d="M3 3h9" class="s"/>`, label: t, key: 'K' });
const art = (form: CursorForm, ink: CursorInk, frame?: number) => cursorArt(form, form.startsWith('tool:') ? icon(form.slice(5) as ToolName) : null, ink, frame);

describe('cursor art', () => {
  it('a picture for every form in each style, each its own, 32 px, with where the click lands', () => {
    for (const ink of INKS) {
      const svgs = CURSOR_FORMS.map((f) => art(f, ink).svg);
      expect(new Set(svgs).size).toBe(CURSOR_FORMS.length - 1); // (Select's is the arrow alone)
      expect(art('tool:select', ink).svg).toBe(art('arrow', ink).svg);
      for (const svg of svgs) {
        expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="32" height="32" viewBox="0 0 32 32">.*<\/svg>$/);
        expect(svg.match(/<g\b/g)?.length ?? 0).toBe(svg.match(/<\/g>/g)?.length ?? 0); // (balanced)
      }
    }
    expect(art('tool:bar', 'plain').hot).toEqual([10, 10]); // a crosshair's centre
    expect(art('tool:pin', 'plain').hot).toEqual([2, 2]); // the arrow's tip
    expect(art('point', 'plain').hot).toEqual([9, 2]); // the fingertip
    expect(art('move', 'plain').hot).toEqual([12, 12]);
    expect(art('loading', 'plain').hot).toEqual([16, 16]); // the wheel's centre
  });

  it('the wheel in eight frames, each its own', () => {
    const frames = Array.from({ length: WHEEL_FRAMES }, (_, k) => art('loading', 'plain', k).svg);
    expect(new Set(frames).size).toBe(WHEEL_FRAMES);
  });

  it('follow the drawing style', () => {
    expect(toolSvg('bar', icon('bar'), 'blueprint')).toContain('#f2f7ff'); // white ink
    expect(toolSvg('bar', icon('bar'), 'sketch')).toContain('opacity=".55"'); // gone over twice
    expect(toolSvg('delete', icon('delete'), 'plain')).toContain('#b23a3a'); // red only where there is colour
    expect(toolSvg('delete', icon('delete'), 'blueprint')).not.toContain('#b23a3a');
    expect(handSvg('grab', 'blueprint')).toContain('fill="#1e4882"'); // blueprint blue, outlined in white
    expect(handSvg('point', 'sketch')).toContain('opacity=".55"');
  });

  it('carry the toolbar icon on a plate, its classes made attributes; Select is the arrow alone', () => {
    const pin = toolSvg('pin', icon('pin'), 'plain');
    expect(pin).toContain('<path id="pin"');
    expect(pin).not.toContain('class=');
    expect(toolSvg('slider', { svg: '<path d="M1 1h9" class="s d"/>', label: '', key: '' }, 'plain')).toContain('stroke-dasharray="2 1.5"');
    expect(toolSvg('select', icon('select'), 'plain')).not.toContain('id="select"');
  });
});

describe('the cursor set', () => {
  const css = cursorSetCss(icon);
  it('one custom property per form and wheel frame, in each style', () => {
    const blocks = css.split(/\n(?=:root|html\.)/);
    expect(blocks.map((b) => b.split(' {')[0])).toEqual([':root', 'html.theme-blueprint', 'html.theme-sketch']);
    for (const block of blocks) {
      for (const f of CURSOR_FORMS) expect(block).toContain(`${cursorVar(f)}: url("data:image/svg+xml,`);
      for (let k = 0; k < WHEEL_FRAMES; k++) expect(block).toContain(`${cursorVar('loading', k)}: url(`);
    }
  });

  it('each with its hotspot and a system cursor of the same meaning as fallback', () => {
    const line = (prop: string) => css.split('\n').find((l) => l.trim().startsWith(`${prop}:`))!;
    expect(line('--cursor-tool-bar')).toMatch(/\) 10 10, crosshair;$/);
    expect(line('--cursor-tool-pin')).toMatch(/\) 2 2, default;$/);
    expect(line('--cursor-grab')).toMatch(/\) 12 13, grab;$/);
    expect(line('--cursor-point')).toMatch(/\) 9 2, pointer;$/);
    expect(line('--cursor-loading-3')).toMatch(/\) 16 16, progress;$/);
    expect(cursorValue('tool:lockGear')).toBe('var(--cursor-tool-lockGear)');
    expect(cursorValue('loading', 5)).toBe('var(--cursor-loading-5)');
  });
});
