/**
 * A chip's program window: its program in its editor (the code editor for Python, the block editor
 * for blocks), with the chip's console under it. It is part of the drawing: its corner is a point of
 * the world and it is drawn at the zoom now over the zoom it opened at, so it pans and zooms with the
 * machine (and opens at its default size, 560 × 440 px). Drawn small it keeps its size, but shows
 * only the program's name (below DETAIL_FULL), then nothing (below DETAIL_TITLE). Its title bar (or
 * all of it, collapsed or drawn small) is its handle: press and move 0.3 cm to drag it, release
 * before that to collapse it to the program's name or open it out. Its corner resizes it. Edits
 * join the drawing (one undo step) when committed: on Ctrl/⌘+S, on leaving the window, and on
 * closing it; they apply at the next Play.
 *
 * @module
 */
import type { ConsoleLine } from '../../app/ChipSession';
import type { ChipError } from '../../mechanics/chips/runtime';
import type { ChipManifest } from '../../mechanics/chips/topics';
import { chipLabel, type DChip, type DProgram } from '../../mechanics/model';
import type { Vec } from '../../render/render';
import { DRAG_START } from '../../tools/SelectTool';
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

/** Below this scale (on screen over its own size) a window shows only its program's name: its editor would read under 8 px. */
export const DETAIL_FULL = 0.6;
/** Below this scale a window is a blank panel. */
export const DETAIL_TITLE = 0.25;

/** How much of a window shows, drawn at scale k: everything, its program's name, or nothing. */
export type Detail = 'full' | 'title' | 'blank';

/** How much of a window drawn at scale k shows. */
export function detailAt(k: number): Detail {
  return k >= DETAIL_FULL ? 'full' : k >= DETAIL_TITLE ? 'title' : 'blank';
}

/** One chip's program window. */
export class ProgramWindow {
  readonly el: HTMLDivElement;
  /** The window's top-left corner, in the world (m). */
  at: Vec;
  /** The zoom it was opened at: it is drawn at the zoom now over this. */
  readonly openedAt: number;
  collapsed = false;
  /** How much of it shows at the scale it is drawn at (set as the view zooms). */
  detail: Detail = 'full';
  private editor: ProgramEditor | null = null;
  /** The program as last committed (or opened). */
  private committed = '';
  private changed = false;
  /** The program the run in progress started with, while one is. */
  private runningWith: string | null = null;
  /** Its size as laid out (px, before its scale), kept by a ResizeObserver so placing it never reads the layout. */
  size: Vec = [0, 0];
  private readonly resize = new ResizeObserver(([e]) => {
    const b = e.borderBoxSize?.[0];
    this.size = b ? [b.inlineSize, b.blockSize] : [this.el.offsetWidth, this.el.offsetHeight];
  });

  constructor(
    private readonly app: ProgramWindowApp,
    readonly chip: number,
    at: Vec,
    /** Called on every press in the window: bring it forward and select it. */
    private readonly activate: (w: ProgramWindow) => void,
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
    this.el.addEventListener('pointerdown', () => this.activate(this), { capture: true });
    this.el.addEventListener('pointerdown', (e) => this.press(e));
    this.resize.observe(this.el);
  }

  /** Show the chip's program; false if it has none an editor can show. */
  async load(): Promise<boolean> {
    const c = this.app.chips().find((x) => x.id === this.chip);
    if (!c?.program || c.program.kind === 'policy') return false;
    const editor: ProgramEditor | null = this.app.editorFor?.(c.program, c) ?? (c.program.kind === 'python' ? new CodeEditorView() : null);
    if (!editor) return false;
    this.editor?.dispose();
    this.editor = editor;
    this.committed = JSON.stringify(c.program);
    this.runningWith = this.app.running() ? this.committed : null;
    this.changed = false;
    this.el.innerHTML = `
      <div class="pp-head" title="Drag to move; click to collapse or open out">
        <b class="pp-name">${esc(programName(this.chip, c.program))}</b>
        <span class="pp-state muted"></span>
        <span class="pp-buttons"><button class="pp-save" title="Keep the changes (Ctrl/⌘+S)">Save</button><button class="pp-close" title="Save and close">×</button></span></div>
      <div class="pp-body">
        <div class="pp-editor"></div>
        <div class="pp-error" hidden></div>
        <pre class="chip-console pp-console"></pre>
      </div>
      <div class="pp-label" title="Drag to move; click to collapse or open out"><span></span></div>`;
    this.el.querySelector('.pp-label span')!.textContent = programName(this.chip, c.program);
    this.el.querySelector('.pp-save')!.addEventListener('click', () => this.commit());
    this.el.querySelector('.pp-close')!.addEventListener('click', () => this.onClose?.());
    this.fold(this.collapsed);
    await editor.mount(this.el.querySelector<HTMLElement>('.pp-editor')!, c.program, this.app.manifest(c), () => {
      this.changed = JSON.stringify(editor.program()) !== this.committed; // (an editor may report changes as it loads)
      this.state();
    });
    editor.setScale?.(this.scale());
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
  }

  /** How much it is scaled for the zoom now: 1 at the zoom it opened at. */
  scale(): number {
    return this.app.zoom() / this.openedAt;
  }

  /** The view zoomed: an editor that needs to know zooms itself by the window's scale. */
  zoomed() {
    this.editor?.setScale?.(this.scale());
  }

  /** Show as much of it as fits its scale; drawn small, the keyboard leaves it (its edits kept). */
  setDetail(d: Detail) {
    if (d === this.detail) return;
    this.detail = d;
    this.el.classList.toggle('detail-title', d === 'title');
    this.el.classList.toggle('detail-blank', d === 'blank');
    if (d !== 'full' && this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  /** Where it is drawn on screen (px): its corner, and its size as scaled. */
  rect(): { x: number; y: number; w: number; h: number } {
    const [x, y] = this.app.toScreen(this.at);
    const k = this.scale();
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
    else for (const el of this.el.querySelectorAll('.pp-name, .pp-label span')) el.textContent = programName(this.chip, c.program);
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

  /** Whether a press on target takes the window: its title bar, or anywhere while it shows no editor (never its buttons). */
  private isHandle(target: HTMLElement): boolean {
    if (target.closest('button')) return false;
    return this.collapsed || this.detail !== 'full' || !!target.closest('.pp-head');
  }

  /**
   * A press on its handle: once the pointer has gone DRAG_START px it drags the window (its corner
   * following the pointer, in the world); released before that, it collapses or opens out.
   */
  private press(e: PointerEvent) {
    if (e.button !== 0 || !this.isHandle(e.target as HTMLElement)) return;
    e.preventDefault();
    this.el.setPointerCapture(e.pointerId);
    const from: Vec = [e.clientX, e.clientY];
    const corner = this.app.toScreen(this.at);
    let dragging = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - from[0];
      const dy = m.clientY - from[1];
      dragging ||= Math.hypot(dx, dy) >= DRAG_START;
      if (dragging) this.at = this.app.toWorld([corner[0] + dx, corner[1] + dy]);
    };
    const end = (u: PointerEvent) => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('pointerup', end);
      this.el.removeEventListener('pointercancel', end);
      if (!dragging && u.type === 'pointerup') this.fold(!this.collapsed);
    };
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  }

  /** Whether the edits are kept, and whether the run in progress has them. */
  private state() {
    const el = this.el.querySelector<HTMLElement>('.pp-state');
    if (!el) return;
    el.textContent = this.changed ? 'changed (Ctrl/⌘+S keeps it)' : this.runningWith !== null && this.committed !== this.runningWith ? 'saved: applies at the next Play' : '';
  }
}
