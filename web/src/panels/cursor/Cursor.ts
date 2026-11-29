/**
 * The drawing's cursor: which form of the cursor set it shows. It decides nothing itself: the code
 * in charge says. The input on the drawing (ToolController) sets the form for what a press would do;
 * what keeps a run waiting (ChipSession, while the chips' Python loads) sets it busy: the loading
 * wheel over the whole page, its frames shown in turn, with what it waits for beside it (CursorLayer).
 * The browser draws it (the system's cursor, an SVG image), so it never lags the pointer.
 *
 * @module
 */
import { WHEEL_FRAMES, type CursorForm } from './cursorArt';
import type { CursorLayer } from './CursorLayer';
import { cursorValue } from './cursorSet';

/** How long each frame of the wheel shows (ms): a turn in 0.8 s; 2 s with reduced motion (still turning: it is what says it loads). */
const frameMs = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 250 : 100);

/** The drawing's cursor form, set by the code in charge. */
export class Cursor {
  private form: CursorForm = 'tool:select';
  private busyText: string | null = null;
  private frame = 0;
  private timer = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly layer: CursorLayer,
  ) {
    canvas.style.cursor = cursorValue(this.form);
  }

  /** The form shown now ('loading' while busy): for tests. */
  get current(): CursorForm {
    return this.busyText !== null ? 'loading' : this.form;
  }

  /** The drawing's form, for what a press would do (from the input in charge of the drawing). */
  set(form: CursorForm) {
    if (form === this.form) return;
    this.form = form;
    if (this.busyText === null) this.canvas.style.cursor = cursorValue(form);
  }

  /** Busy with `text` (the loading wheel everywhere, the text beside it), or no longer (null). */
  busy(text: string | null) {
    if (text === this.busyText) return;
    const root = document.documentElement;
    this.busyText = text;
    clearInterval(this.timer);
    this.layer.hold(text);
    if (text === null) {
      root.classList.remove('cursor-busy');
      root.style.removeProperty('--cursor-loading');
      this.canvas.style.cursor = cursorValue(this.form);
      return;
    }
    // the page takes the wheel (style.css: html.cursor-busy), turned by changing which frame it names
    const show = () => root.style.setProperty('--cursor-loading', cursorValue('loading', this.frame));
    show();
    root.classList.add('cursor-busy');
    this.canvas.style.cursor = 'var(--cursor-loading)';
    this.timer = window.setInterval(() => {
      this.frame = (this.frame + 1) % WHEEL_FRAMES;
      show();
    }, frameMs());
  }
}
