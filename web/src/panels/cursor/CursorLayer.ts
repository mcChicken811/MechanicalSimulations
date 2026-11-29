/**
 * The cursor layer: text beside the cursor, following the pointer. The cursor itself is the
 * browser's, from the cursor set (Cursor, cursorSet); this layer only adds words to it.
 *
 * - The tool's name: when the tool changes while editing, it slides out to the right of the cursor,
 *   stays 3 seconds, and slides back left into it. Seen frame to frame, so a tool used for one click
 *   and given back within a task (the right-click list does) shows nothing.
 * - What the page is busy with ("Loading Python script…"): held out beside the loading wheel for as
 *   long as it lasts (Cursor.busy).
 *
 * It takes no input, and the page's drawing style from the stylesheet (style.css: `#cursor-layer`).
 *
 * @module
 */
import type { Vec } from '../../render/render';
import type { ToolName } from '../../tools/types';
import type { ToolIcon } from './cursorArt';

/** How long the tool's name stays out (ms). */
export const TOOL_TAG_MS = 3000;
/** Longer than its slide back in (style.css), so it follows the pointer till it is gone. */
const SLIDE_MS = 450;

/** What the layer needs from the rest of the app. */
export interface CursorLayerApp {
  /** The tool chosen, and whether it is in use (editing, not running): its name shows when it changes then. */
  readonly tool: () => ToolName;
  readonly editing: () => boolean;
  readonly toolIcon: (t: ToolName) => ToolIcon | null;
}

/** Text beside the cursor. */
export class CursorLayer {
  readonly el: HTMLDivElement;
  private readonly tag: HTMLDivElement;
  /** The pointer (viewport px), once a mouse has moved over the page. */
  private at: Vec | null = null;
  /** The tool at the last frame (null before the first). */
  private lastTool: ToolName | null = null;
  private timer = 0;
  /** Until when the text is out or sliding back (performance.now(), ms): it follows the pointer till then. */
  private until = 0;
  /** What the page is busy with, held out (null: nothing). */
  private held: string | null = null;

  constructor(private readonly app: CursorLayerApp) {
    this.el = document.createElement('div');
    this.el.id = 'cursor-layer';
    this.el.setAttribute('aria-hidden', 'true'); // (the toolbar says which tool is chosen; the status bar what runs)
    this.el.innerHTML = '<div class="cl-tag"><span class="tt-pill"><span class="tt-name"></span><kbd></kbd></span></div>';
    this.tag = this.el.querySelector('.cl-tag')!;
    document.body.append(this.el);
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType !== 'mouse') return;
        this.at = [e.clientX, e.clientY];
        if (performance.now() < this.until) this.place(); // (only while it shows)
      },
      { capture: true, passive: true },
    );
    const frame = () => {
      this.toolChanged();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** What the text beside the cursor says while out ('' when in). */
  get text(): string {
    return this.tag.classList.contains('out') ? (this.tag.querySelector('.tt-name')!.textContent ?? '') : '';
  }

  /** Hold `text` out beside the cursor until called with null (what the page is busy with). */
  hold(text: string | null) {
    this.held = text;
    this.tag.classList.toggle('busy', text !== null);
    clearTimeout(this.timer);
    if (text !== null) {
      this.show(text, '');
      this.until = Infinity;
    } else {
      this.tag.classList.remove('out');
      this.until = performance.now() + SLIDE_MS;
    }
  }

  /** Show the tool's name when the tool has changed since the last frame, while editing (and nothing is held out). */
  private toolChanged() {
    const t = this.app.tool();
    if (this.lastTool !== null && t !== this.lastTool && this.app.editing() && this.held === null) {
      const icon = this.app.toolIcon(t);
      if (icon) {
        this.show(icon.label, icon.key);
        this.until = performance.now() + TOOL_TAG_MS + SLIDE_MS;
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.tag.classList.remove('out'), TOOL_TAG_MS);
      }
    }
    this.lastTool = t;
  }

  private show(name: string, key: string) {
    if (!this.at) return; // (no pointer seen yet: nowhere to show it)
    this.tag.querySelector('.tt-name')!.textContent = name;
    const kbd = this.tag.querySelector('kbd')!;
    kbd.textContent = key;
    kbd.hidden = !key;
    this.place();
    this.tag.classList.add('out');
  }

  private place() {
    if (this.at) this.el.style.translate = `${this.at[0]}px ${this.at[1]}px`;
  }
}

/** Each tool's icon, name and key from the left toolbar's buttons (`#tools button[data-tool]`). */
export function iconsFromToolbar(root: ParentNode): (tool: ToolName) => ToolIcon | null {
  const icons = new Map<string, ToolIcon>();
  root.querySelectorAll<HTMLButtonElement>('#tools button[data-tool]').forEach((b) => {
    const svg = b.querySelector('svg');
    const label = [...b.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
    icons.set(b.dataset.tool!, { svg: svg ? new XMLSerializer().serializeToString(svg).replace(/^<svg[^>]*>|<\/svg>$/g, '') : '', label, key: b.querySelector('kbd')?.textContent ?? '' });
  });
  return (tool) => icons.get(tool) ?? null;
}
