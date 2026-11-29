/**
 * The Python editor (CodeMirror 6): Python's highlighting and indentation (Tab takes the suggestion
 * shown, if one is, else Tab and Shift+Tab indent by four spaces; Esc then Tab leaves the editor), long lines scrolled sideways rather than wrapped,
 * Jedi's help (`pythonHelp`: completions with their docs, signature help, hover), the chip's topic
 * names completed in a string, suggestions shown as soon as a key is typed (CodeMirror waits 100 ms
 * by default), and the line where the program stopped marked with its error. Its pop-ups
 * (suggestions, signatures, docs, errors) go on the page, so the window does not cut them off.
 *
 * @module
 */
import { acceptCompletion, autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { indentWithTab } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { Prec } from '@codemirror/state';
import { python } from '@codemirror/lang-python';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { EditorView, basicSetup } from 'codemirror';
import { keymap, tooltips } from '@codemirror/view';
import { type ChipManifest, MESSAGE_FIELDS } from '../../mechanics/chips/topics';
import type { DProgram } from '../../mechanics/model';
import { pythonAssist } from '../../programs/language/PythonAssist';
import type { ErrorPlace, ProgramEditor } from './ProgramEditor';
import { pythonHelp } from './pythonHelp';

/** What a node and the stand-in offer after a dot, beyond message fields. */
const NODE_MEMBERS = ['create_publisher', 'create_subscription', 'create_timer', 'get_clock', 'get_logger', 'get_name', 'declare_parameter', 'get_parameter', 'destroy_node', 'publish', 'now', 'nanoseconds', 'info', 'warn', 'error', 'debug', 'value', 'cancel', 'attachment'];

/** Names worth offering anywhere: the messages, rclpy's, the stand-in's. */
const NAMES = ['rclpy', 'Node', 'Float64', 'JointState', 'BodyState', 'PidState', 'WireStatus', 'KeyEvent', 'std_msgs', 'sensor_msgs', 'linkage_msgs', 'linkage', 'spin', 'init', 'shutdown'];

/** Completions for a chip: its topics in strings; fields and methods after a dot; names elsewhere (until Jedi is ready, or if it cannot load). */
export function chipCompletions(manifest: ChipManifest) {
  const topics = [...manifest.topics.map((t) => ({ label: t.name, detail: `${t.type} · ${t.dir === 'in' ? 'the chip reads' : 'the chip publishes'}` })), { label: 'wire_status', detail: 'linkage_msgs/WireStatus · the chip reads' }, { label: '/keyboard', detail: 'linkage_msgs/KeyEvent · the page’s keys, for every chip' }];
  const fields = [...new Set(Object.values(MESSAGE_FIELDS).flat().concat(['header', 'name', 'names', 'connected', 'snapped', 'stamp']))];
  return (ctx: CompletionContext): CompletionResult | null => {
    const inString = ctx.matchBefore(/['"][\w/]*$/);
    if (inString) return { from: inString.from + 1, options: topics.map((t) => ({ ...t, type: 'text' })), validFor: /^[\w/]*$/ };
    const member = ctx.matchBefore(/\.\w*$/);
    if (member) return { from: member.from + 1, options: [...fields.map((f) => ({ label: f, type: 'property' })), ...NODE_MEMBERS.map((m) => ({ label: m, type: 'method' }))], validFor: /^\w*$/ };
    const word = ctx.matchBefore(/\w+$/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    return { from: word.from, options: NAMES.map((n) => ({ label: n, type: 'class' })), validFor: /^\w*$/ };
  };
}

/** Colours from the page's own (so the drawing styles' palettes carry over). */
const theme = EditorView.theme({
  '&.cm-editor': { height: '100%', fontSize: '12px', background: 'var(--field)', color: 'var(--ink)' }, // (not `&`: the pop-ups' container on the page has the theme's class too)
  '.cm-scroller': { fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace" },
  '.cm-gutters': { background: 'var(--field-hover)', color: 'var(--muted)', borderRight: '1px solid var(--line)' },
  '.cm-activeLine, .cm-activeLineGutter': { background: 'var(--chosen)' },
  '&.cm-editor.cm-focused': { outline: 'none' },
  '.cm-tooltip.cm-tooltip-hover, .cm-tooltip.cm-py-signature, .cm-tooltip.cm-completionInfo': { background: 'var(--field)', color: 'var(--ink)', border: '1px solid var(--line-strong)', borderRadius: '4px', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.12)' },
  '.cm-py-doc': { maxWidth: '520px', maxHeight: '16em', overflow: 'auto', padding: '4px 8px', fontSize: '12px' },
  '.cm-py-head': { display: 'block', fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace", whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  '.cm-py-head b': { color: 'var(--accent)' },
  '.cm-py-more, .cm-py-param': { color: 'var(--muted)' },
  '.cm-py-param': { marginTop: '4px' },
  '.cm-py-text': { marginTop: '4px', paddingTop: '4px', borderTop: '1px solid var(--line)', whiteSpace: 'pre-wrap' },
  '.cm-py-doc code': { fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace" },
  '.cm-completionInfo': { padding: '0' },
});

/** Editing a Python program. */
export class CodeEditorView implements ProgramEditor {
  private view: EditorView | null = null;
  private base: Extract<DProgram, { kind: 'python' }> | null = null;

  mount(host: HTMLElement, program: DProgram, manifest: ChipManifest, changed: () => void) {
    if (program.kind !== 'python') throw new Error('the code editor edits Python programs');
    this.base = program;
    const help = pythonHelp(pythonAssist, chipCompletions(manifest));
    this.view = new EditorView({
      parent: host,
      doc: program.source,
      extensions: [basicSetup, Prec.high(keymap.of([{ key: 'Tab', run: acceptCompletion }])), keymap.of([indentWithTab]), indentUnit.of('    '), python(), lintGutter(), tooltips({ parent: document.body }), autocompletion({ activateOnTypingDelay: 0, override: [help.completion] }), ...help.extensions, theme, EditorView.updateListener.of((u) => u.docChanged && changed())],
    });
  }

  program(): DProgram {
    return { ...this.base!, source: this.view!.state.doc.toString() };
  }

  showError(place: ErrorPlace | null, message: string) {
    const v = this.view;
    if (!v) return;
    if (!place || !('line' in place) || place.line < 1 || place.line > v.state.doc.lines) {
      v.dispatch(setDiagnostics(v.state, []));
      return;
    }
    const line = v.state.doc.line(place.line);
    v.dispatch(setDiagnostics(v.state, [{ from: line.from, to: line.to, severity: 'error', message }]), { selection: { anchor: line.from }, scrollIntoView: true });
  }

  focus() {
    this.view?.focus();
  }

  dispose() {
    this.view?.destroy();
    this.view = null;
  }
}
