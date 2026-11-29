// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { applyControls, beamColourFrom } from './ProjectFiles';

test('the side panel’s controls set as if by hand: changed ones fire their events, others are left alone', () => {
  document.body.innerHTML = `<div id="toolbar">
    <input type="checkbox" id="friction"><input type="range" id="speed" value="1">
    <select id="step"><option value="0.001">1 ms</option></select><input type="checkbox" id="bg-animate"></div>
    <input type="checkbox" id="outside">`;
  const fired: string[] = [];
  for (const el of document.querySelectorAll('input, select')) for (const ev of ['input', 'change']) el.addEventListener(ev, () => fired.push(`${el.id} ${ev}`));
  applyControls({ friction: true, speed: '2', step: '0.0005', 'bg-animate': true, outside: true, missing: 'x' });
  expect(fired).toEqual(['friction change', 'speed input', 'speed change', 'step change']);
  expect((document.getElementById('step') as HTMLSelectElement).options).toHaveLength(2); // a step not in the list, added
  fired.length = 0;
  applyControls({ friction: true, speed: '2', step: '0.0005' }); // as they are already: nothing fires
  applyControls({ friction: 'yes', speed: false, step: 3 } as unknown as Record<string, boolean | string>); // the wrong kind of value: ignored
  expect(fired).toEqual([]);
});

test('a project’s beam colouring: each part that is one taken, the rest kept', () => {
  const now = { q: 'off', mode: 'max', scale: 'now', fixed: { M: 1 } } as const;
  expect(beamColourFrom({ q: 'M', mode: 'dist', scale: 'set', fixed: { N: 2 } }, { ...now })).toEqual({ q: 'M', mode: 'dist', scale: 'set', fixed: { N: 2 } });
  expect(beamColourFrom({ q: 'x', mode: 'y', scale: 'z', fixed: 3 } as never, { ...now })).toEqual(now);
});
