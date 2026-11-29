/**
 * The program panel: a chip's program in its editor (the code editor for Python, the block editor
 * for blocks), with the chip's console under it. It floats over the drawing, can be resized, and
 * stays open while the mechanism runs. Edits join the drawing (one undo step) when committed: on
 * Ctrl/⌘+S, on leaving the panel, and on closing it. They apply at the next Play, so runs stay
 * repeatable.
 *
 * @module
 */
import type { ChipError } from '../../mechanics/chips/runtime';
import type { ChipManifest } from '../../mechanics/chips/topics';
import { chipLabel, type DChip, type DProgram } from '../../mechanics/model';
import type { ConsoleLine } from '../../app/ChipSession';
import { esc } from '../../ui/dom';
import { CodeEditorView } from './CodeEditorView';
import type { ProgramEditor } from './ProgramEditor';

/** What the program panel needs from the rest of the app. */
export interface ProgramPanelApp {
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
  /** The editor for a kind of program (blocks come with the block editor). */
  readonly editorFor?: (p: DProgram, chip: DChip) => ProgramEditor | null;
}

/** The program panel. */
export class ProgramPanel {
  readonly el: HTMLDivElement;
  private editor: ProgramEditor | null = null;
  private chip: number | null = null;
  /** The program as it was last committed (or opened). */
  private committed = '';
  private changed = false;
  /** The program the run in progress started with, while one is. */
  private runningWith: string | null = null;

  constructor(private readonly app: ProgramPanelApp) {
    this.el = document.createElement('div');
    this.el.id = 'program-panel';
    this.el.className = 'panel';
    this.el.hidden = true;
    this.el.dataset.ownKeys = ''; // (keys typed here are not the app's shortcuts; Blockly's own still reach the document)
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

  /** The chip whose program is open, if one is. */
  get openChip(): number | null {
    return this.el.hidden ? null : this.chip;
  }

  /** Open a chip's program. */
  async open(chip: number) {
    const c = this.app.chips().find((x) => x.id === chip);
    if (!c?.program || c.program.kind === 'policy') return;
    this.close();
    const editor = this.app.editorFor?.(c.program, c) ?? (c.program.kind === 'python' ? new CodeEditorView() : null);
    if (!editor) return;
    this.chip = chip;
    this.editor = editor;
    this.committed = JSON.stringify(c.program);
    this.runningWith = this.app.running() ? this.committed : null;
    this.changed = false;
    this.el.innerHTML = `
      <div class="pp-head"><b>Chip ${chipLabel(chip)}'s program</b> <span class="muted">${c.program.kind === 'python' ? `Python${c.program.fileName ? ` · ${esc(c.program.fileName)}` : ''}` : 'blocks'}</span>
        <span class="pp-state muted"></span>
        <span class="pp-buttons"><button class="pp-save" title="Keep the changes (Ctrl/⌘+S)">Save</button><button class="pp-close" title="Save and close">Close</button></span></div>
      <div class="pp-editor"></div>
      <div class="pp-error" hidden></div>
      <pre class="chip-console pp-console"></pre>`;
    this.el.hidden = false;
    this.el.querySelector('.pp-save')!.addEventListener('click', () => this.commit());
    this.el.querySelector('.pp-close')!.addEventListener('click', () => this.close());
    await editor.mount(this.el.querySelector<HTMLElement>('.pp-editor')!, c.program, this.app.manifest(c), () => {
      this.changed = JSON.stringify(editor.program()) !== this.committed; // (an editor may report changes as it loads)
      this.state();
    });
    this.consoleChanged(chip);
    this.state();
    editor.focus();
  }

  /** Keep the edits (if any) and close. */
  close() {
    this.commit();
    this.editor?.dispose();
    this.editor = null;
    this.chip = null;
    this.el.hidden = true;
    this.el.innerHTML = '';
  }

  /** Keep the edits: the chip's program becomes the edited one. */
  commit() {
    if (!this.editor || this.chip === null || !this.changed) return;
    const p = this.editor.program();
    this.changed = false;
    if (JSON.stringify(p) !== this.committed) {
      this.committed = JSON.stringify(p);
      this.app.commit(this.chip, p);
    }
    this.state();
  }

  /** The drawing changed: follow its program if it changed outside the panel (undo), or close if it went. */
  designChanged() {
    if (this.chip === null || this.changed) return;
    const c = this.app.chips().find((x) => x.id === this.chip);
    if (!c?.program || c.program.kind === 'policy') this.close();
    else if (JSON.stringify(c.program) !== this.committed) void this.open(this.chip);
  }

  /** A chip's console changed. */
  consoleChanged(chip: number) {
    if (chip !== this.chip) return;
    const el = this.el.querySelector<HTMLElement>('.pp-console');
    if (!el) return;
    const lines = this.app.console(chip);
    el.innerHTML = lines.length ? lines.map((l) => `<span class="c-${l.level}">${esc(l.text)}</span>`).join('\n') : '<span class="muted">The console: what the program prints and logs, and its errors.</span>';
    el.scrollTop = el.scrollHeight;
  }

  /** A chip's program stopped: show where. */
  stopped(e: ChipError) {
    if (e.chip !== this.chip || !this.editor) return;
    const box = this.el.querySelector<HTMLElement>('.pp-error')!;
    box.hidden = false;
    box.textContent = `Stopped${e.line ? ` at line ${e.line}` : e.block ? ' in the marked block' : ''}: ${e.message}`;
    this.editor.showError(e.line ? { line: e.line } : e.block ? { block: e.block } : null, e.message);
  }

  /** A run started or stopped: a new run clears the last error and runs what was saved. */
  runChanged() {
    if (this.app.running() && this.runningWith === null) {
      this.runningWith = this.committed; // (Play is pressed outside the panel, which commits on leaving it)
      const box = this.el.querySelector<HTMLElement>('.pp-error');
      if (box) box.hidden = true;
      this.editor?.showError(null, '');
    } else if (!this.app.running()) this.runningWith = null;
    this.state();
  }

  /** Whether the edits are kept, and whether the run in progress has them. */
  private state() {
    const el = this.el.querySelector<HTMLElement>('.pp-state');
    if (!el) return;
    el.textContent = this.changed ? 'changed (Ctrl/⌘+S keeps it)' : this.runningWith !== null && this.committed !== this.runningWith ? 'saved: applies at the next Play' : '';
  }
}
