// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest';
import type { ServerConnection, ServerRunSummary } from '../../training/ServerSource';
import { runsTable, TrainingPanel, type TrainingPanelApp } from './TrainingPanel';

/** The Training block's buttons, as the page has them. */
beforeEach(() => {
  document.body.innerHTML = ['open-run-folder', 'open-run-zip', 'show-run', 'new-training', 'server-runs', 'server-start'].map((id) => `<button id="${id}"></button>`).join('') + '<div id="server-row" hidden></div><span id="server-status"></span>';
});

const run = (id: string, project: ServerRunSummary['project']): ServerRunSummary => ({ id, status: 'finished', created: null, chip: 0, algorithm: 'ppo', steps: 512, best: null, error: null, project });

/** A panel on a server with runs of two projects and of none, the project open being `open`. */
function panel(open: { id: string; name: string } | null) {
  const p = new TrainingPanel({ project: () => open, messages: { notify: () => {} } } as unknown as TrainingPanelApp);
  const runs = [run('a', { id: 'p1', name: 'Mine' }), run('b', null), run('c', { id: 'p2', name: 'Theirs <b>' })];
  Object.assign(p, { server: { runs: async () => runs } as unknown as ServerConnection });
  return p;
}
const listed = (p: TrainingPanel) => [...p.el.querySelectorAll('[data-open]')].map((b) => (b as HTMLElement).dataset.open);

test('the server’s runs of the project open; with none open, those of none; ticked, every project’s, with whose each is', async () => {
  const p = panel({ id: 'p1', name: 'Mine' });
  await p.showRuns();
  expect(listed(p)).toEqual(['a']);
  expect(p.el.querySelector('h4')!.textContent).toBe('Runs of Mine');
  const all = p.el.querySelector<HTMLInputElement>('.tp-all input')!;
  all.checked = true;
  all.dispatchEvent(new Event('change'));
  await new Promise((r) => setTimeout(r));
  expect(listed(p)).toEqual(['a', 'b', 'c']);
  expect([...p.el.querySelectorAll('tbody tr')].map((tr) => tr.children[1].textContent)).toEqual(['Mine', 'none', 'Theirs <b>']);
  const none = panel(null);
  await none.showRuns();
  expect([listed(none), none.el.querySelector('h4')!.textContent]).toEqual([['b'], 'Runs of no project']);
  const fresh = panel({ id: 'p3', name: 'New' });
  await fresh.showRuns();
  expect(fresh.el.querySelector('.tp-list')!.textContent).toContain('No runs of New');
  expect(runsTable([], true, 'of every project')).toBe('<p class="muted">No runs of every project: Start training… in the Training block.</p>');
  expect(runsTable([{ ...run('d', null), steps: null, best: { step: 1, return: 2.345 }, algorithm: null }], false, 'x')).toContain('<td>2.3</td>');
});

test('a server that does not answer: said so', async () => {
  const told: string[] = [];
  const p = new TrainingPanel({ project: () => null, messages: { notify: (t: string) => told.push(t) } } as unknown as TrainingPanelApp);
  Object.assign(p, { server: { runs: async () => Promise.reject(new Error('gone')) } });
  await p.showRuns();
  expect(told).toEqual(['The training server did not answer: gone']);
});
