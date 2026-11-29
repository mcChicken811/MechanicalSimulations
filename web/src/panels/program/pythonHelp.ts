/**
 * The code editor's help with Python, from Jedi (`PythonAssist`), as VS Code gives it:
 *
 * - **Completions** with each one's signature and docs beside the list.
 * - **Signature help:** typing `(` or `,` in a call shows the function's signature above the line,
 *   the parameter being typed in bold with its own description, and the docstring; it follows the
 *   cursor through the call, and goes when the cursor leaves it, on Esc, or on leaving the editor.
 *   Ctrl/⌘+Shift+Space shows it on demand.
 * - **Hover:** what a name is (`def f(x) -> float`, `class C(…)`, `x: float`) and its docs.
 *
 * Docs are a docstring or, without one, the `#` comment above a definition (or ending the line
 * that sets a variable). Until Jedi is ready, or if it cannot load, completions are the editor's
 * own simpler ones, and there is no signature help or hover.
 *
 * @module
 */
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, Prec, StateEffect, StateField } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { AssistDoc, AssistKind, AssistSignature } from '../../programs/language/PythonAssistHost';
import type { PythonAssist } from '../../programs/language/PythonAssist';

/** CodeMirror's icon for each of Jedi's kinds. */
const ICON: Record<AssistKind, string> = { module: 'namespace', class: 'class', instance: 'variable', function: 'function', param: 'variable', keyword: 'keyword', property: 'property', statement: 'variable' };

/** A position as Jedi takes it: line from 1, column from 0. */
function lineCol(state: EditorState, pos: number) {
  const l = state.doc.lineAt(pos);
  return { line: l.number, col: pos - l.from };
}

/** Whether `pos` is in a comment or a string (where there is no code to help with). */
function inText(state: EditorState, pos: number): boolean {
  const at = syntaxTree(state).resolveInner(pos, -1);
  for (let n: typeof at | null = at; n; n = n.parent) if (/Comment|String/.test(n.name)) return true;
  return false;
}

/** A docstring as HTML: its text as written, `code` in backticks set as code. */
function docHtml(doc: string): string {
  return esc(doc).replace(/``?([^`\n]+)``?/g, '<code>$1</code>');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** What a name is: its first line as code, then its docs. */
function docDom(d: AssistDoc): HTMLElement {
  const el = document.createElement('div');
  el.className = 'cm-py-doc';
  el.innerHTML = `<code class="cm-py-head">${esc(d.header)}</code>${d.doc ? `<div class="cm-py-text">${docHtml(d.doc)}</div>` : ''}`;
  return el;
}

/** Which completions the worker holds the docs of (one worker for every editor). */
let asked = 0;

/** Completions from Jedi, each with its docs; the simpler ones where Jedi has none (or is not ready). */
function completions(assist: PythonAssist, simple: CompletionSource): CompletionSource {
  return async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    if (assist.state !== 'ready' || ctx.matchBefore(/['"][\w/]*$/)) return simple(ctx); // (in a string: the chip's topics)
    if (inText(ctx.state, ctx.pos)) return null;
    const word = ctx.matchBefore(/\w*$/)!;
    const member = ctx.matchBefore(/\.\w*$/);
    if (!member && word.from === word.to && !ctx.explicit) return null;
    const n = ++asked;
    const cs = await assist.ask({ kind: 'complete', code: ctx.state.doc.toString(), ...lineCol(ctx.state, ctx.pos) });
    if (!cs?.length) return member ? simple(ctx) : null; // (a message in a callback without its type: the fields anyway)
    const info = (i: number) => async (): Promise<HTMLElement | null> => {
      if (n !== asked) return null;
      const d = await assist.ask({ kind: 'info', index: i });
      return d && n === asked ? docDom(d) : null;
    };
    return { from: word.from, options: cs.map((c, i): Completion => ({ label: c.label, type: ICON[c.type], info: info(i) })), validFor: /^\w*$/ };
  };
}

// ---- signature help ----

const setSignature = StateEffect.define<{ pos: number; sig: AssistSignature } | null>();

const signatureField = StateField.define<{ pos: number; sig: AssistSignature } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value;
    return v && tr.docChanged ? { ...v, pos: tr.changes.mapPos(v.pos) } : v;
  },
  provide: (f) => showTooltip.from(f, (v): Tooltip | null => (v ? { pos: v.pos, above: true, strictSide: false, create: () => ({ dom: signatureDom(v.sig) }) } : null)),
});

/** The signature, the parameter being typed in bold, its description, the docstring. */
function signatureDom(s: AssistSignature): HTMLElement {
  let label = '';
  let from = s.label.indexOf('(') + 1;
  label += esc(s.label.slice(0, from));
  s.params.forEach((p, i) => {
    const k = s.label.indexOf(p, from);
    if (k < 0) return;
    label += esc(s.label.slice(from, k)) + (i === s.index ? `<b>${esc(p)}</b>` : esc(p));
    from = k + p.length;
  });
  label += esc(s.label.slice(from));
  const el = document.createElement('div');
  el.className = 'cm-py-doc cm-py-signature';
  const param = s.index !== null && s.paramDoc ? `<div class="cm-py-param"><code>${esc(s.params[s.index]?.split(/[:=]/)[0] ?? '')}</code> ${docHtml(s.paramDoc)}</div>` : '';
  el.innerHTML = `<code class="cm-py-head">${label}</code>${s.more ? ` <span class="cm-py-more">+${s.more} more</span>` : ''}${param}${s.doc ? `<div class="cm-py-text">${docHtml(s.doc)}</div>` : ''}`;
  return el;
}

/** Asks Jedi for the call's signature as the cursor moves, while signature help is on: one request at a time, for the latest text. */
function signaturePlugin(assist: PythonAssist) {
  return ViewPlugin.fromClass(
    class {
      on = false;
      private busy = false;
      private again = false;

      constructor(readonly view: EditorView) {}

      update(u: ViewUpdate) {
        if (u.transactions.some((tr) => tr.isUserEvent('input.type')) && /[(,]/.test(u.state.sliceDoc(u.state.selection.main.head - 1, u.state.selection.main.head))) this.on = true;
        if (this.on && (u.docChanged || u.selectionSet)) this.ask();
      }

      /** Show it now (Ctrl+Shift+Space). */
      show() {
        this.on = true;
        this.ask();
      }

      close(): boolean {
        const open = this.view.state.field(signatureField) !== null;
        this.on = false;
        if (open) this.view.dispatch({ effects: setSignature.of(null) });
        return open;
      }

      private ask() {
        if (this.busy) {
          this.again = true;
          return;
        }
        this.busy = true;
        const state = this.view.state;
        const head = state.selection.main.head;
        void assist.ask({ kind: 'signature', code: state.doc.toString(), ...lineCol(state, head) }).then((sig) => {
          this.busy = false;
          if (this.again) {
            this.again = false;
            this.ask();
            return;
          }
          if (!this.on || this.view.state.doc !== state.doc) return;
          if (!sig) {
            this.close();
            return;
          }
          const l = state.doc.line(Math.min(sig.at[0], state.doc.lines));
          this.view.dispatch({ effects: setSignature.of({ pos: Math.min(l.from + sig.at[1], l.to), sig }) });
        });
      }
    },
  );
}

/** What is under the mouse, after it rests there (300 ms, as VS Code). */
function hover(assist: PythonAssist) {
  return hoverTooltip(
    async (view, pos, side): Promise<Tooltip | null> => {
      const w = view.state.wordAt(pos);
      if (!w || (pos === w.from && side < 0) || (pos === w.to && side > 0) || inText(view.state, pos)) return null;
      const d = await assist.ask({ kind: 'hover', code: view.state.doc.toString(), ...lineCol(view.state, w.from) });
      return d ? { pos: w.from, end: w.to, above: true, create: () => ({ dom: docDom(d) }) } : null;
    },
    { hoverTime: 300 },
  );
}

/** The help, for an editor whose own completions are `simple`. */
export function pythonHelp(assist: PythonAssist, simple: CompletionSource): { completion: CompletionSource; extensions: Extension[] } {
  assist.start();
  const sig = signaturePlugin(assist);
  return {
    completion: completions(assist, simple),
    extensions: [
      signatureField,
      sig,
      hover(assist),
      Prec.high(
        keymap.of([
          { key: 'Mod-Shift-Space', run: (v) => (v.plugin(sig)?.show(), true) }, // (VS Code's)
          { key: 'Escape', run: (v) => v.plugin(sig)?.close() ?? false },
        ]),
      ),
      EditorView.domEventHandlers({ blur: (_e, v) => void v.plugin(sig)?.close() }),
    ],
  };
}
