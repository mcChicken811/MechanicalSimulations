// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { RunStrip } from './RunStrip';

beforeEach(() => {
  // as the page has it before the app starts: a label on the Play button, no icon
  document.body.innerHTML = `<div id="run-strip"><span class="rs-word">Editing</span><button id="rs-play" aria-label="Play"></button><button id="rs-reset" aria-label="Reset"></button></div>`;
});

test('its Play button has its icon from the first render, before anything has run', () => {
  new RunStrip({ togglePlay: () => {}, reset: () => {} }).render('editing');
  const play = document.getElementById('rs-play')!;
  expect(play.querySelector('svg')).not.toBeNull();
  expect([play.getAttribute('aria-label'), play.title]).toEqual(['Play', 'Play (Space)']);
});

test('Pause while it runs, Resume when paused, the state in words; its buttons do what the side bar’s do', () => {
  const app = { togglePlay: vi.fn(), reset: vi.fn() };
  const strip = new RunStrip(app);
  const play = document.getElementById('rs-play')!;
  const icon = () => play.querySelectorAll('rect').length;
  strip.render('running');
  expect([play.getAttribute('aria-label'), icon(), document.querySelector('.rs-word')!.textContent]).toEqual(['Pause', 2, 'Running']);
  strip.render('replay-paused');
  expect([play.getAttribute('aria-label'), icon()]).toEqual(['Resume', 0]);
  expect((document.getElementById('rs-reset') as HTMLButtonElement).disabled).toBe(false);
  play.click();
  document.getElementById('rs-reset')!.click();
  expect([app.togglePlay.mock.calls.length, app.reset.mock.calls.length]).toEqual([1, 1]);
});
