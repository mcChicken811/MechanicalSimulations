import { expect, test } from 'vitest';
import type { PyodideAPI } from 'pyodide';
import { PythonAssistHost } from './PythonAssistHost';

/** An interpreter that records what it is asked, its assist module answering empty. */
function fakePy() {
  const asked: string[] = [];
  const py = {
    FS: { mkdirTree: () => {}, writeFile: () => {} },
    runPython: () => {},
    pyimport: () => ({ setup: () => {}, complete: () => '[]', info: () => 'null', signature: () => 'null', hover: () => 'null' }),
    loadPackagesFromImports: async (code: string) => void asked.push(code),
  };
  return { py: py as unknown as PyodideAPI, asked };
}

test("a program's packages are fetched once per change of its imports, never failing", async () => {
  const { py, asked } = fakePy();
  const host = new PythonAssistHost(py);
  await host.packages('import numpy\nx = 1');
  await host.packages('import numpy\nx = 2'); // the same imports: not again
  await host.packages('from scipy import linalg\n');
  expect(asked).toEqual(['import numpy\nx = 1', 'from scipy import linalg\n']);
  (py as unknown as { loadPackagesFromImports: () => Promise<void> }).loadPackagesFromImports = () => Promise.reject(new Error('no network'));
  await expect(host.packages('import pandas')).resolves.toBeUndefined();
  expect(host.answer({ kind: 'complete', code: '', line: 1, col: 0 })).toEqual([]);
});
