import { expect, it } from 'vitest';
import { validProgramWindows } from '../program/ProgramWindows';
import { AWAY, BACK, outside } from './CanvasPanels';
import { validSidePanels } from './PinnedPanels';
import { validPlacement } from './savedPlacement';

const place = { at: [0.5, -1], zoom: 170, width: 320, height: 300, collapsed: true, z: 3 };
const bad = [null, 3, {}, { panel: 'tools', chip: 0 }, { ...place, zoom: 0, panel: 'tools', chip: 0 }];

it('side panels pinned in a project: read back as saved, those there are no more and what is not one left out, one of each', () => {
  const names = ['tools', 'status'];
  expect(validSidePanels(JSON.parse(JSON.stringify([{ ...place, panel: 'tools' }])), names)).toEqual([{ ...place, panel: 'tools' }]);
  expect(validSidePanels([...bad, { ...place, panel: 'toString' }, { ...place, panel: 7 }, { ...place, panel: 'status' }, { ...place, at: [9, 9], panel: 'status' }], names).map((p) => [p.panel, p.at[0]])).toEqual([['status', 9]]);
  for (const v of [undefined, null, {}, 'x']) expect(validSidePanels(v, names)).toEqual([]);
});

it('program windows in a project: read back as saved, what is not one left out, one to a chip', () => {
  expect(validProgramWindows(JSON.parse(JSON.stringify([{ ...place, chip: 2 }])))).toEqual([{ ...place, chip: 2 }]);
  expect(validProgramWindows([...bad, { ...place, chip: 1.5 }, { ...place, chip: 1 }, { ...place, at: [9, 9], chip: 1 }]).map((p) => [p.chip, p.at[0]])).toEqual([[1, 9]]);
  for (const v of [undefined, null, {}, 'x']) expect(validProgramWindows(v)).toEqual([]);
});

it('a place has its order from back to front, if it was saved with one', () => {
  expect(validPlacement(place)).toEqual(place);
  expect(validPlacement({ ...place, z: 'top' })).not.toHaveProperty('z');
});

it('a panel is away wholly outside twice the view about its middle, and back within one and a half times', () => {
  const view: [number, number] = [1000, 600];
  const at = (x: number, y: number) => ({ x, y, w: 100, h: 50 });
  for (const [x, y] of [[0, 0], [1499, 300], [-599, 300], [500, 899], [500, -349]]) expect(outside(at(x, y), view, AWAY)).toBe(false);
  for (const [x, y] of [[1501, 300], [-601, 300], [500, 901], [500, -351]]) expect(outside(at(x, y), view, AWAY)).toBe(true);
  expect([outside(at(1249, 0), view, BACK), outside(at(1251, 0), view, BACK)]).toEqual([false, true]);
});
