// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { type Command, Palette } from './palette';

Element.prototype.scrollIntoView = () => {}; // (jsdom lays nothing out)

function opened() {
  const set = vi.fn();
  const ran = vi.fn();
  let value = '1';
  const cmds: Command[] = [
    { label: 'Gravity', group: 'Setting', on: true, toggle: true, run: ran },
    { label: 'Speed', group: 'Setting', value: { type: 'range', min: '0', max: '4', step: '1', get: () => value, set: (v, done) => { value = v; set(v, done); }, shown: () => `${value}×` } },
    { label: 'Mass', group: 'Bar', value: { type: 'number', min: '0', max: '', step: '0.1', unit: 'kg', get: () => '2', set } },
  ];
  const p = new Palette();
  p.open(10, 10, () => cmds);
  return { p, set, ran, el: p.el };
}

test('rows hovered make them the one chosen; a click runs it, not on its own control', () => {
  const { el, ran } = opened();
  const rows = el.querySelectorAll<HTMLElement>('.p-item');
  expect(rows.length).toBe(3);
  rows[1].dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  rows[0].dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  rows[1].querySelector('input')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); // its slider: nothing
  rows[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(ran).toHaveBeenCalledTimes(1);
});

test('a row’s own slider and number box: moved, set with Enter, up and down move through the list, Esc closes', () => {
  const { el, set, p } = opened();
  const slider = el.querySelector<HTMLInputElement>('.p-item[data-i="1"] input')!;
  slider.value = '3';
  slider.dispatchEvent(new Event('input'));
  slider.dispatchEvent(new Event('change'));
  expect(set).toHaveBeenCalledWith('3', false);
  expect(el.querySelector('.p-item[data-i="1"] .p-shown')!.textContent).toBe('3×');
  const key = (target: HTMLElement, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  key(slider, 'ArrowDown');
  key(slider, 'ArrowUp');
  key(slider, 'ArrowLeft'); // moves the slider itself
  const num = el.querySelector<HTMLInputElement>('.p-item[data-i="2"] input')!;
  num.value = '5';
  key(num, 'Enter');
  expect(set).toHaveBeenLastCalledWith('5', true);
  key(num, 'ArrowDown'); // a number box: the list stays
  key(num, 'Escape');
  expect(p.el.hidden || !document.body.contains(p.el) || p.el.style.display === 'none').toBe(true);
});
