import { expect, test } from 'vitest';
import { validBackground } from './BackgroundBlock';

const img = 'data:image/png;base64,AAAA';
const layer = { id: 'a', name: 'tree', image: img, aspect: 1.5, depth: 2, ref: { cx: 0, cy: 0, s: 100 }, rect: { x: 0, y: 0, w: 2 } };

test('not a background: null', () => {
  expect([validBackground(null), validBackground(3), validBackground('x')]).toEqual([null, null, null]);
});

test('a scene, its strength and animation made safe; unknown scenes none', () => {
  expect(validBackground({ kind: 'night', opacity: 3, anim: { on: false, dayLength: -1, hour: -2, birds: 'x', weather: 'snow', sound: 1 } })).toMatchInlineSnapshot(`
    {
      "anim": {
        "birds": true,
        "dayLength": 300,
        "hour": 22,
        "on": false,
        "sound": true,
        "weather": "snow",
      },
      "base": "none",
      "kind": "night",
      "layers": [],
      "opacity": 1,
    }
  `);
  expect(validBackground({ kind: 'nowhere', base: 'night', opacity: 0, anim: { hour: 49, dayLength: 60, birds: false, weather: 'nope', weatherSound: false } })).toMatchInlineSnapshot(`
    {
      "anim": {
        "birds": false,
        "dayLength": 60,
        "hour": 1,
        "on": true,
        "sound": false,
        "weather": "random",
      },
      "base": "night",
      "kind": "none",
      "layers": [],
      "opacity": 0.05,
    }
  `);
  expect(validBackground({})).toMatchInlineSnapshot(`
    {
      "anim": {
        "birds": true,
        "dayLength": 300,
        "hour": 10,
        "on": true,
        "sound": true,
        "weather": "random",
      },
      "base": "none",
      "kind": "none",
      "layers": [],
      "opacity": 0.7,
    }
  `);
});

test('a custom background: its good layers kept (named, with ids), bad ones dropped; the drawing style by paper', () => {
  const bad = [
    null,
    { ...layer, image: 'http://x' },
    { ...layer, aspect: -1 },
    { ...layer, depth: 0.5 },
    { ...layer, depth: null },
    { ...layer, ref: { cx: 0, cy: 0, s: 0 } },
    { ...layer, ref: null },
    { ...layer, rect: { x: 0, y: NaN, w: 1 } },
    { ...layer, rect: { x: 0, y: 0, w: 0 } },
    { ...layer, rect: null },
    { ...layer, name: undefined, id: 7 },
  ];
  const b = validBackground({ kind: 'custom', base: 'blueprint', layers: [layer, ...bad], style: { blueprint: true, paper: 'yes', other: true, none: false } })!;
  expect(b.layers.map((l) => [l.id, l.name, l.depth])).toEqual([['a', 'tree', 2], ['a', 'tree', null], ['7', 'image', 2]]);
  expect([b.kind, b.base, b.style]).toEqual(['custom', 'blueprint', { blueprint: true, none: false }]);
  expect(validBackground({ kind: 'custom', layers: 'x', style: { other: true } })).not.toHaveProperty('style');
});

test('the earlier single image: a custom background with it at distance 1', () => {
  expect(validBackground({ kind: 'image', image: img, rect: { x: 1, y: 2, w: 3 }, opacity: 0.5 })).toMatchInlineSnapshot(`
    {
      "anim": {
        "birds": true,
        "dayLength": 300,
        "hour": 10,
        "on": true,
        "sound": true,
        "weather": "random",
      },
      "base": "none",
      "kind": "custom",
      "layers": [
        {
          "aspect": 0,
          "depth": 1,
          "id": "img",
          "image": "data:image/png;base64,AAAA",
          "name": "image",
          "rect": {
            "w": 3,
            "x": 1,
            "y": 2,
          },
          "ref": {
            "cx": 0,
            "cy": 0,
            "s": 100,
          },
        },
      ],
      "opacity": 0.5,
    }
  `);
  expect(validBackground({ kind: 'image', image: 'nope', rect: { x: 1, y: 2, w: 3 } })!.kind).toBe('none');
});
