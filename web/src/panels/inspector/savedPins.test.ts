import { expect, it } from 'vitest';
import { validPlacement } from '../canvas/savedPlacement';
import { validPins } from './savedPins';

const pin = { at: [0.5, -1], zoom: 170, width: 320, height: 300, collapsed: true, part: { kind: 'link', id: 2 } };

it('pinned inspectors in a project: read back as saved, what is not one left out, one to a part', () => {
  expect(validPins(JSON.parse(JSON.stringify([pin])))).toEqual([pin]);
  const bad = [null, 3, { ...pin, at: [1] }, { ...pin, zoom: 0 }, { ...pin, part: null }, { ...pin, part: { kind: 'ground', id: 0 } }, { ...pin, part: { kind: 'link', id: 1.5 } }, { ...pin, part: undefined }];
  expect(validPins([...bad, pin])).toEqual([pin]);
  expect(validPins([pin, { ...pin, at: [9, 9] }, { ...pin, part: { kind: 'gear', id: 2 } }]).map((p) => [p.part.kind, p.at[0]])).toEqual([['link', 9], ['gear', 0.5]]);
  for (const v of [undefined, null, {}, 'x']) expect(validPins(v)).toEqual([]);
  expect(validPins(Array.from({ length: 90 }, (_, id) => ({ ...pin, part: { kind: 'link', id } })))).toHaveLength(50);
});

it('a panel’s place: bounded, its size optional', () => {
  expect(validPlacement({ at: [0, 1], zoom: 2, width: 1e9, height: -3 })).toEqual({ at: [0, 1], zoom: 2, width: 4000, height: undefined, collapsed: false });
  expect(validPlacement({ at: [0, 1], zoom: 2, own: 4, z: 3 })).toMatchObject({ own: 4, z: 3 });
  expect(validPlacement({ at: [0, 1], zoom: 2, own: -4 })).not.toHaveProperty('own');
  for (const v of [null, {}, { at: [0, NaN], zoom: 1 }, { at: [0, 1], zoom: Infinity }, { at: 'ab', zoom: 1 }]) expect(validPlacement(v)).toBeNull();
});
