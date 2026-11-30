import { describe, expect, it } from 'vitest';
import type { DChip, DGear } from '../mechanics/model';
import type { Selection, View } from '../render/render';
import { CursorPolicy, type CursorPolicyApp } from './CursorPolicy';
import type { ToolName } from './types';

/** A drawing with a bar left of x = 0 and a chip right of x = 2 (world m; the view is 1 px per m). */
function policy(state: Partial<{ tool: ToolName; sim: boolean; replay: boolean; pulling: boolean; copy: boolean; bg: boolean; spring: boolean }>) {
  const app: CursorPolicyApp = {
    tool: () => state.tool ?? 'select',
    sim: () => !!state.sim,
    replay: () => !!state.replay,
    pulling: () => !!state.pulling,
    placingCopy: () => !!state.copy,
    pickingFollowed: () => false,
    editingBackground: () => !!state.bg,
    locate: {
      at: ([x]) => (x < 0 ? ({ kind: state.spring ? 'spring' : 'link', id: 1 } as Selection) : null),
      chip: ([x]) => (x > 2 ? ({ id: 0 } as DChip) : null),
      lever: () => null as DGear | null,
      pid: () => null as DGear | null,
    },
    dimTool: { pressing: null, digits: () => null, scene: () => { throw new Error('not asked'); } },
    view: () => ({ scale: 1, ox: 0, oy: 0 }) as View,
  };
  return new CursorPolicy(app);
}
const PART: [number, number] = [-1, 0];
const EMPTY: [number, number] = [1, 0];
const CHIP: [number, number] = [3, 0];

describe('the cursor for what a press does', () => {
  it('editing: the tool own, a copy being placed, the background being edited', () => {
    expect(policy({ tool: 'bar' }).at(PART)).toBe('tool:bar');
    expect(policy({ tool: 'delete' }).at(EMPTY)).toBe('tool:delete');
    expect(policy({ tool: 'bar', copy: true }).at(EMPTY)).toBe('copy');
    expect(policy({ tool: 'bar', bg: true }).at(EMPTY)).toBe('arrow');
  });

  it('running: pull a part, select a chip or spring, the arrow elsewhere, a closed hand pulling', () => {
    expect(policy({ sim: true, tool: 'bar' }).at(PART)).toBe('grab');
    expect(policy({ sim: true }).at(EMPTY)).toBe('arrow');
    expect(policy({ sim: true }).at(CHIP)).toBe('point');
    expect(policy({ sim: true, spring: true }).at(PART)).toBe('point');
    expect(policy({ sim: true, pulling: true }).at(EMPTY)).toBe('grabbing');
  });

  it('replaying: a part is measured, not pulled', () => {
    expect(policy({ sim: true, replay: true }).at(PART)).toBe('point');
    expect(policy({ sim: true, replay: true }).at(EMPTY)).toBe('arrow');
  });
});
