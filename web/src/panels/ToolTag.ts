/**
 * The tool's name beside the cursor when the tool changes: it slides out to the right of the
 * cursor, stays 3 seconds, then slides back left into the cursor. It follows the pointer meanwhile,
 * takes no input, and takes the page's drawing style from the stylesheet (style.css: `#tool-tag`).
 *
 * @module
 */
import type { Vec } from '../render/render';

/** How long the name stays out (ms). */
export const TOOL_TAG_MS = 3000;
/** Room for the cursor image (px from its hotspot): the tag starts right of it, level with its badge. */
const OFFSET: Vec = [31, 13];
/** Longer than the slide back (style.css), so the tag follows the pointer until it is gone. */
const SLIDE_MS = 450;

/** The tool's name beside the cursor. */
export class ToolTag {
  readonly el: HTMLDivElement;
  private readonly name: HTMLSpanElement;
  private readonly key: HTMLElement;
  /** The pointer (viewport px), once it has moved over the page. */
  private at: Vec | null = null;
  /** Until when the tag is out or sliding back (ms, performance.now()): it follows the pointer till then. */
  private until = 0;
  private timer = 0;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'tool-tag';
    this.el.setAttribute('aria-hidden', 'true'); // (the toolbar says which tool is chosen)
    this.el.innerHTML = '<span class="tt-pill"><span class="tt-name"></span><kbd></kbd></span>';
    this.name = this.el.querySelector('.tt-name')!;
    this.key = this.el.querySelector('kbd')!;
    document.body.append(this.el);
    window.addEventListener(
      'pointermove',
      (e) => {
        this.at = [e.clientX, e.clientY];
        if (performance.now() < this.until) this.place();
      },
      { passive: true, capture: true },
    );
  }

  /** Show a tool's name (and key) beside the cursor for TOOL_TAG_MS; not before the pointer has been over the page. */
  show(label: string, key: string) {
    if (!this.at) return;
    this.name.textContent = label;
    this.key.textContent = key;
    this.key.hidden = !key;
    this.place();
    this.until = performance.now() + TOOL_TAG_MS + SLIDE_MS;
    this.el.classList.add('out');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('out'), TOOL_TAG_MS);
  }

  /** Whether the name is out (for tests). */
  get shown(): boolean {
    return this.el.classList.contains('out');
  }

  private place() {
    const [x, y] = this.at!;
    this.el.style.translate = `${x + OFFSET[0]}px ${y + OFFSET[1]}px`;
  }
}
