/**
 * A chip's program window: its program in its editor (the code editor for Python, the block editor
 * for blocks), with the chip's console under it. A `CanvasPanel` (it pans and zooms with the
 * drawing, shows less drawn small, drags and collapses by its title bar, enlarges), pointing at its
 * chip. Edits join the drawing (one undo step) when committed: on Ctrl/⌘+S, on leaving the window,
 * on collapsing it and on closing it; they apply at the next Play.
 *
 * @module
 */
import type { ConsoleLine } from '../../app/ChipSession';
import type { ChipError } from '../../mechanics/chips/runtime';
import type { ChipManifest } from '../../mechanics/chips/topics';
import { chipLabel, type DChip, type DProgram } from '../../mechanics/model';
import type { Vec } from '../../render/render';
import { esc } from '../../ui/dom';
import { CanvasPanel, type CanvasPanelApp } from '../canvas/CanvasPanel';
import { CodeEditorView } from './CodeEditorView';
import type { ProgramEditor } from './ProgramEditor';

/** What a program window needs from the rest of the app. */
export interface ProgramWindowApp extends CanvasPanelApp {
  /** The drawing's chips. */
  readonly chips: () => DChip[];
  /** A chip's manifest (its topics, from its wires). */
  readonly manifest: (chip: DChip) => ChipManifest;
  /** Whether a run is in progress (edits then apply at the next Play). */
  readonly running: () => boolean;
  /** A chip's console. */
  readonly console: (chip: number) => readonly ConsoleLine[];
  /** Put an edited program on its chip: one undo step, trusted. */
  readonly commit: (chip: number, program: DProgram) => void;
  /** The editor for a kind of program other than Python (blocks). */
  readonly editorFor?: (p: DProgram, chip: DChip) => ProgramEditor | null;
  /** Where a chip is now (world, as drawn), or null if its body is gone. */
  readonly chipAt: (chip: DChip) => Vec | null;
}

/** A program's name, as its collapsed window shows it. */
export function programName(chip: number, p: DProgram): string {
  const what = p.kind === 'python' ? (p.fileName ?? 'Python program') : p.kind === 'blocks' ? 'block program' : 'policy';
  return `${chipLabel(chip)} · ${what}`;
}

/** One chip's program window. */
export class ProgramWindow extends CanvasPanel {
  private editor: ProgramEditor | null = null;
  /** The program as last committed (or opened). */
  private committed = '';
  private changed = false;
  /** The program the run in progress started with, while one is. */
  private runningWith: string | null = null;

  constructor(
    protected override readonly app: ProgramWindowApp,
    readonly chip: number,
    at: Vec,
  ) {
    super(app, at, { className: 'program-window', info: '<span class="pp-state muted"></span>', buttons: '<button class="pp-save" title="Keep the changes (Ctrl/⌘+S)">Save</button>' });
    this.el.dataset.chip = String(chip);
    this.el.dataset.ownKeys = ''; // (keys typed here are not the app's shortcuts; Blockly's own still reach the document)
    this.el.querySelector('.cp-close')!.setAttribute('title', 'Save and close');
    this.el.querySelector('.pp-save')!.addEventListener('click', () => this.commit());
    this.el.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.commit();
      }
    });
    this.el.addEventListener('focusout', (e) => {
      if (!this.el.contains(e.relatedTarget as Node | null)) this.commit();
    });
  }

  /** Show the chip's program (the keyboard in its editor, if `focus`); false if it has none an editor can show. */
  async load(focus = true): Promise<boolean> {
    const c = this.app.chips().find((x) => x.id === this.chip);
    if (!c?.program || c.program.kind === 'policy') return false;
    const editor: ProgramEditor | null = this.app.editorFor?.(c.program, c) ?? (c.program.kind === 'python' ? new CodeEditorView() : null);
    if (!editor) return false;
    this.editor?.dispose();
    this.editor = editor;
    this.committed = JSON.stringify(c.program);
    this.runningWith = this.app.running() ? this.committed : null;
    this.changed = false;
    this.body.innerHTML = `
        <div class="pp-editor"></div>
        <div class="pp-error" hidden></div>
        <pre class="chip-console pp-console"></pre>`;
    this.name(c.program);
    await editor.mount(this.el.querySelector<HTMLElement>('.pp-editor')!, c.program, this.app.manifest(c), () => {
      this.changed = JSON.stringify(editor.program()) !== this.committed; // (an editor may report changes as it loads)
      this.state();
    });
    editor.setScale?.(this.scale());
    this.consoleChanged();
    this.state();
    if (focus) editor.focus();
    return true;
  }

  /** Collapsed, its edits are kept. */
  protected override folded(collapsed: boolean) {
    if (collapsed) this.commit();
  }

  /** The view zoomed: an editor that needs to know zooms itself by the window's scale. */
  override zoomed() {
    this.editor?.setScale?.(this.scale());
  }

  /** It points at its chip. */
  override targets(): Vec[] {
    const c = this.app.chips().find((x) => x.id === this.chip);
    const at = c && this.app.chipAt(c);
    return at ? [at] : [];
  }

  /** Its title: the program's name. */
  private name(p: DProgram) {
    const n = programName(this.chip, p);
    this.setTitle(esc(n), n);
  }

  /** Keep the edits: the chip's program becomes the edited one. */
  commit() {
    if (!this.editor || !this.changed) return;
    const p = this.editor.program();
    this.changed = false;
    if (JSON.stringify(p) !== this.committed) {
      this.committed = JSON.stringify(p);
      this.app.commit(this.chip, p);
    }
    this.state();
  }

  /**
   * The drawing changed: whether the window still has a program to show. It follows a program
   * changed outside it (undo) if it has no edits of its own.
   */
  designChanged(): boolean {
    const c = this.app.chips().find((x) => x.id === this.chip);
    if (!c?.program || c.program.kind === 'policy') return false;
    if (!this.changed && JSON.stringify(c.program) !== this.committed) void this.load();
    else this.name(c.program);
    return true;
  }

  /** Show what the chip's console holds now. */
  consoleChanged() {
    const el = this.el.querySelector<HTMLElement>('.pp-console');
    if (!el) return;
    const lines = this.app.console(this.chip);
    el.innerHTML = lines.length ? lines.map((l) => `<span class="c-${l.level}">${esc(l.text)}</span>`).join('\n') : '<span class="muted">The console: what the program prints and logs, and its errors.</span>';
    el.scrollTop = el.scrollHeight;
  }

  /** The chip's program stopped: show where. */
  stopped(e: ChipError) {
    if (!this.editor) return;
    const box = this.el.querySelector<HTMLElement>('.pp-error')!;
    box.hidden = false;
    box.textContent = `Stopped${e.line ? ` at line ${e.line}` : e.block ? ' in the marked block' : ''}: ${e.message}`;
    this.editor.showError(e.line ? { line: e.line } : e.block ? { block: e.block } : null, e.message);
  }

  /** A run started or stopped: a new run clears the last error and runs what was saved. */
  runChanged() {
    if (this.app.running() && this.runningWith === null) {
      this.runningWith = this.committed; // (Play is pressed outside the window, which commits on leaving it)
      const box = this.el.querySelector<HTMLElement>('.pp-error');
      if (box) box.hidden = true;
      this.editor?.showError(null, '');
    } else if (!this.app.running()) this.runningWith = null;
    this.state();
  }

  override dispose() {
    this.commit();
    this.editor?.dispose();
    this.editor = null;
    super.dispose();
  }

  /** Whether the edits are kept, and whether the run in progress has them. */
  private state() {
    const el = this.el.querySelector<HTMLElement>('.pp-state');
    if (!el) return;
    el.textContent = this.changed ? 'changed (Ctrl/⌘+S keeps it)' : this.runningWith !== null && this.committed !== this.runningWith ? 'saved: applies at the next Play' : '';
  }
}
