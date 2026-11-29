/**
 * The code editor's help with Python on a Pyodide interpreter with Jedi: the stand-in (with its
 * `.pyi` stubs) put in its file system, then completions, signatures and hover answered for a
 * program's text. It runs wherever Pyodide does: in the editor's worker in the app, and in Node in
 * the tests.
 *
 * @module
 */
import type { PyodideAPI } from 'pyodide';
import ASSIST from './_linkage_assist.py?raw';

/** The stand-in's modules and stubs, by path under `python/`. */
const FILES = import.meta.glob('../python/**/*.{py,pyi}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const LIB = '/home/pyodide/chiplib';

/** A completion's kind, as Jedi names it. */
export type AssistKind = 'module' | 'class' | 'instance' | 'function' | 'param' | 'keyword' | 'property' | 'statement';

export interface AssistCompletion {
  label: string;
  type: AssistKind;
}

/** What a name is: its first line (`def f(x) -> float`, `x: float`) and its docstring. */
export interface AssistDoc {
  header: string;
  doc: string;
}

/** The call the cursor is in. */
export interface AssistSignature {
  /** Where its `(` is: line (from 1), column (from 0). */
  at: [number, number];
  /** `clamp(x, lo, hi)`. */
  label: string;
  /** Each parameter as the label spells it, in order. */
  params: string[];
  /** The parameter being typed; null past the last. */
  index: number | null;
  doc: string;
  /** The parameter's own description, from the docstring (reST, Google or NumPy style). */
  paramDoc: string;
  /** How many other signatures (overloads) it has. */
  more: number;
}

/** A request to the host, as the worker passes it on. */
export type AssistRequest =
  | { kind: 'complete'; code: string; line: number; col: number }
  | { kind: 'info'; index: number }
  | { kind: 'signature'; code: string; line: number; col: number }
  | { kind: 'hover'; code: string; line: number; col: number };

/** Jedi on an interpreter. */
export class PythonAssistHost {
  private readonly assist: {
    setup(lib: string): void;
    complete(code: string, line: number, col: number): string;
    info(i: number): string;
    signature(code: string, line: number, col: number): string;
    hover(code: string, line: number, col: number): string;
  };
  private imports = '';

  /** On an interpreter that has Jedi loaded (`loadPackage('jedi')`). */
  constructor(private readonly py: PyodideAPI) {
    const put = (to: string, text: string) => {
      py.FS.mkdirTree(to.slice(0, to.lastIndexOf('/')));
      py.FS.writeFile(to, text);
    };
    for (const [path, text] of Object.entries(FILES)) put(`${LIB}/${path.replace(/^\.\.\/python\//, '')}`, text);
    put('/home/pyodide/assist/_linkage_assist.py', ASSIST);
    py.runPython(`import sys\nsys.path.insert(0, '/home/pyodide/assist')\nif ${JSON.stringify(LIB)} not in sys.path: sys.path.insert(0, ${JSON.stringify(LIB)})`);
    this.assist = py.pyimport('_linkage_assist') as unknown as PythonAssistHost['assist'];
    this.assist.setup(LIB);
  }

  /** Fetch the packages a program imports that Pyodide has (NumPy, …), so Jedi can read them; once per change of its imports. */
  async packages(code: string) {
    const imports = code.match(/^[ \t]*(?:import|from)[ \t]+[\w.]+/gm)?.join('\n') ?? '';
    if (imports === this.imports) return;
    this.imports = imports;
    await this.py.loadPackagesFromImports(code).catch(() => {}); // (no network: Jedi just does not know it)
  }

  answer(r: AssistRequest): unknown {
    switch (r.kind) {
      case 'complete':
        return JSON.parse(this.assist.complete(r.code, r.line, r.col)) as AssistCompletion[];
      case 'info':
        return JSON.parse(this.assist.info(r.index)) as AssistDoc | null;
      case 'signature':
        return JSON.parse(this.assist.signature(r.code, r.line, r.col)) as AssistSignature | null;
      case 'hover':
        return JSON.parse(this.assist.hover(r.code, r.line, r.col)) as AssistDoc | null;
    }
  }
}
