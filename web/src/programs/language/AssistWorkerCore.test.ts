import { expect, test } from 'vitest';
import type { FromAssist } from './assistWorker';
import { AssistWorkerCore } from './AssistWorkerCore';

test('the editor’s worker starts Jedi once, fetches a program’s packages, and answers', async () => {
  const posted: FromAssist[] = [];
  const fetched: string[] = [];
  let starts = 0;
  const core = new AssistWorkerCore(
    (m) => posted.push(m),
    async () => {
      starts++;
      return { packages: async (code) => void fetched.push(code), answer: (r) => ({ kind: r.kind }) };
    },
  );
  await core.receive({ id: 1, kind: 'info', index: 0 });
  expect(posted.at(-1)).toEqual({ id: 1, failed: 'Jedi is not loaded' });
  await core.receive({ id: 2, kind: 'start', files: { core: '', packages: '' } });
  await core.receive({ id: 3, kind: 'start', files: { core: '', packages: '' } });
  expect(starts).toBe(1);
  await core.receive({ id: 4, kind: 'complete', code: 'import numpy', line: 1, col: 0 });
  expect(posted.at(-1)).toEqual({ id: 4, result: { kind: 'complete' } });
  expect(fetched).toEqual(['import numpy']);
  await core.receive({ id: 5, kind: 'info', index: 2 });
  expect(fetched.length).toBe(1); // no code: nothing to fetch
});
