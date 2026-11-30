// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { deriveEquations } from '../mechanics/derive';
import { enableLongEquations, eomPanelSteps, renderEomPanel } from './eomPanel';
import { presets } from './presets';

const derive = (name: string) => deriveEquations(presets.find((p) => p.name.startsWith(name))!.build(), { gravity: 9.81 });
const ground = { points: [[0, 0], [1, 0.1]] as [number, number][], restitution: 0.3, friction: 0.6, zeta: 0.35, omega: 60 };

test('an error, or nothing drawn yet', () => {
  const el = document.createElement('div');
  renderEomPanel(el, null, 'bad <x>');
  expect(el.innerHTML).toContain('Could not derive the equations: bad &lt;x&gt;');
  renderEomPanel(el, null, null);
  expect(el.textContent).toContain('Draw a bar to start');
});

test('typeset a slice at a time: progress after each equation, spring and constraint, then the whole panel', () => {
  const d = derive('Spring-loaded four-bar');
  const steps = eomPanelSteps(d, null, true, ground);
  const progress: number[] = [];
  let r = steps.next();
  for (; !r.done; r = steps.next()) progress.push(r.value);
  expect(progress).toHaveLength(d.coords.length + d.springs.length + d.constraints.length + 2);
  expect(progress.at(-1)).toBe(1);
  for (const h of ['Generalized coordinates', 'Equations of motion', 'Friction', 'Ground contact', 'Springs', 'Constraints', 'Energies', 'Parameters']) expect(r.value).toContain(h);
});

test('propellers, slider stops, motors and tension-only springs each explained', () => {
  const el = document.createElement('div');
  for (const name of ['Twin-rotor drone', 'Bead on a swinging rod', 'Motor car on wheels', 'Human leg']) {
    renderEomPanel(el, derive(name), null);
    expect(el.textContent!.length).toBeGreaterThan(500);
  }
  renderEomPanel(el, derive('Twin-rotor drone'), null);
  expect(el.textContent).toContain('Propellers');
  renderEomPanel(el, derive('Bead on a swinging rod'), null);
  expect(el.textContent).toContain('Slider stops');
}, 30_000); // (typesetting: over 5 s under coverage)

test('an equation too long to typeset at once shows on demand', () => {
  const el = document.createElement('div');
  enableLongEquations(el);
  renderEomPanel(el, derive('Ring chain of 30 links'), null);
  const button = el.querySelector<HTMLButtonElement>('.show-tex');
  expect(button).not.toBeNull();
  const n = el.querySelectorAll('.eq-long').length;
  button!.click();
  expect(el.querySelectorAll('.eq-long').length).toBe(n - 1);
  el.click(); // not on a button: nothing
}, 120_000);
