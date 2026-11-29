/**
 * A chip's program window: its program in its editor (the code editor for Python, the block editor
 * for blocks), with the chip's console under it. It sits in the drawing, not on the screen: its
 * corner is a point of the world, so it moves with the machine as the view pans and zooms (open,
 * its size stays in pixels, so the editor stays readable). Drag its title bar to move it, its corner
 * to resize it; it collapses to a small rectangle with the program's name, which grows and shrinks
 * with the zoom as the drawing does, and comes back to its normal size under the mouse. Edits join the drawing
 * (one undo step) when committed: on Ctrl/⌘+S, on leaving the window, and on closing it; they
 * apply at the next Play.
 *
 * @module
 */
import type { ConsoleLine } from '../../app/ChipSession';
import type { ChipError } from '../../mechanics/chips/runtime';
import type { ChipManifest } from '../../mechanics/chips/topics';
import { chipLabel, type DChip, type DProgram } from '../../mechanics/model';
import type { Vec } from '../../render/render';
import { esc } from '../../ui/dom';
import { CodeEditorView } from './CodeEditorView';
import type { ProgramEditor } from './ProgramEditor';

/** What a program window needs from the rest of the app. */
export interface ProgramWindowApp {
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
  /** World ↔ screen (px), with the view as it is now. */
  readonly toScreen: (v: Vec) => Vec;
  readonly toWorld: (p: Vec) => Vec;
  /** The view's zoom (px per m). */
  readonly zoom: () => number;
}

/** A program's name, as its collapsed window shows it. */
export function programName(chip: number, p: DProgram): string {
  const what = p.kind === 'python' ? (p.fileName ?? 'Python program') : p.kind === 'blocks' ? 'block program' : 'policy';
  return `${chipLabel(chip)} · ${what}`;
}

/** One chip's program window. */
export class ProgramWindow {
  readonly el: HTMLDivElement;
  /** The window's top-left corner, in the world (m). */
  at: Vec;
  /** The zoom it was opened at: collapsed, it is drawn at the zoom now over this. */
  readonly openedAt: number;
  collapsed = false;
  private editor: ProgramEditor | null = null;
  /** The program as last committed (or opened). */
  private committed = '';
  private changed = false;
  /** The program the run in progress started with, while one is. */
  private runningWith: string | null = null;
  private drag: { from: Vec; corner: Vec } | null = null;
  /** Its size as laid out (px, before a collapsed window's scale), kept by a ResizeObserver so placing it never reads the layout. */
  size: Vec = [0, 0];
  /** Whether the pointer is over it (a collapsed window is then drawn at its normal size). */
  hovered = false;
  private readonly resize = new ResizeObserver(([e]) => {
    const b = e.borderBoxSize?.[0];
    this.size = b ? [b.inlineSize, b.blockSize] : [this.el.offsetWidth, this.el.offsetHeight];
  });

  constructor(
    private readonly app: ProgramWindowApp,
    readonly chip: number,
    at: Vec,
    private readonly raise: (w: ProgramWindow) => void,
  ) {
    this.at = at;
    this.openedAt = app.zoom();
    this.el = document.createElement('div');
    this.el.className = 'program-window panel';
    this.el.dataset.chip = String(chip);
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
    this.el.addEventListener('pointerdown', () => this.raise(this), { capture: true });
    this.el.addEventListener('pointerenter', () => (this.hovered = true));
    this.el.addEventListener('pointerleave', () => (this.hovered = false));
    this.resize.observe(this.el);
  }

  /** Show the chip's program; false if it has none an editor can show. */
  async load(): Promise<boolean> {
    const c = this.app.chips().find((x) => x.id === this.chip);
    if (!c?.program || c.program.kind === 'policy') return false;
    const editor = this.app.editorFor?.(c.program, c) ?? (c.program.kind === 'python' ? new CodeEditorView() : null);
    if (!editor) return false;
    this.editor?.dispose();
    this.editor = editor;
    this.committed = JSON.stringify(c.program);
    this.runningWith = this.app.running() ? this.committed : null;
    this.changed = false;
    this.el.innerHTML = `
      <div class="pp-head" title="Drag to move; double-click to collapse">
        <b class="pp-name">${esc(programName(this.chip, c.program))}</b>
        <span class="pp-state muted"></span>
        <span class="pp-buttons"><button class="pp-save" title="Keep the changes (Ctrl/⌘+S)">Save</button><button class="pp-fold" title="Collapse to its name (double-click the title bar too)">▾</button><button class="pp-close" title="Save and close">×</button></span></div>
      <div class="pp-body">
        <div class="pp-editor"></div>
        <div class="pp-error" hidden></div>
        <pre class="chip-console pp-console"></pre>
      </div>`;
    const head = this.el.querySelector<HTMLElement>('.pp-head')!;
    head.addEventListener('pointerdown', (e) => this.startDrag(e));
    head.addEventListener('dblclick', (e) => {
      if (!(e.target as HTMLElement).closest('button')) this.fold(!this.collapsed);
    });
    this.el.querySelector('.pp-save')!.addEventListener('click', () => this.commit());
    this.el.querySelector('.pp-fold')!.addEventListener('click', () => this.fold(!this.collapsed));
    this.el.querySelector('.pp-close')!.addEventListener('click', () => this.onClose?.());
    this.fold(this.collapsed);
    await editor.mount(this.el.querySelector<HTMLElement>('.pp-editor')!, c.program, this.app.manifest(c), () => {
      this.changed = JSON.stringify(editor.program()) !== this.committed; // (an editor may report changes as it loads)
      this.state();
    });
    this.consoleChanged();
    this.state();
    editor.focus();
    return true;
  }

  /** Called when the window's × is pressed. */
  onClose: (() => void) | null = null;

  /** Collapse to the program's name, or open out again. */
  fold(collapsed: boolean) {
    if (collapsed) this.commit();
    this.collapsed = collapsed;
    this.el.classList.toggle('collapsed', collapsed);
    const b = this.el.querySelector<HTMLButtonElement>('.pp-fold');
    if (b) {
      b.textContent = collapsed ? '▸' : '▾';
      b.title = collapsed ? 'Open out again' : 'Collapse to its name (double-click the title bar too)';
    }
  }

  /** How much a collapsed window is scaled for the zoom now (1 open). */
  scale(): number {
    return this.collapsed ? Math.min(3, Math.max(0.2, this.app.zoom() / this.openedAt)) : 1;
  }

  /** Where it is drawn on screen (px): its corner, and its size as scaled (its normal size under the pointer). */
  rect(): { x: number; y: number; w: number; h: number } {
    const [x, y] = this.app.toScreen(this.at);
    const k = this.hovered ? 1 : this.scale();
    return { x, y, w: this.size[0] * k, h: this.size[1] * k };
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
    else this.el.querySelector('.pp-name')!.textContent = programName(this.chip, c.program);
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

  dispose() {
    this.resize.disconnect();
    this.commit();
    this.editor?.dispose();
    this.editor = null;
    this.el.remove();
  }

  /** Move the window by its title bar: its corner follows the pointer, in the world. */
  private startDrag(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button') || e.button !== 0) return;
    e.preventDefault();
    const head = e.currentTarget as HTMLElement;
    head.setPointerCapture(e.pointerId);
    this.drag = { from: [e.clientX, e.clientY], corner: this.app.toScreen(this.at) };
    const move = (m: PointerEvent) => {
      if (!this.drag) return;
      this.at = this.app.toWorld([this.drag.corner[0] + m.clientX - this.drag.from[0], this.drag.corner[1] + m.clientY - this.drag.from[1]]);
    };
    const up = () => {
      this.drag = null;
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  }

  /** Whether the edits are kept, and whether the run in progress has them. */
  private state() {
    const el = this.el.querySelector<HTMLElement>('.pp-state');
    if (!el) return;
    el.textContent = this.changed ? 'changed (Ctrl/⌘+S keeps it)' : this.runningWith !== null && this.committed !== this.runningWith ? 'saved: applies at the next Play' : '';
  }
}
