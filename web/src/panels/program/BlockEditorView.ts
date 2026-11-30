/**
 * The block editor (Blockly, with its Scratch-style `zelos` renderer): the chip's blocks and
 * Blockly's own in a toolbox, its dropdowns filled with the chip's wires, the block where the
 * program stopped marked with its error. Blockly loads the first time it is opened.
 *
 * Blockly takes pointer moves in screen pixels as its own pixels, so under the program window's CSS
 * scale a dragged block would trail the pointer. Its element undoes that scale (style.css,
 * `.pp-blockly`), and Blockly is zoomed by the window's scale instead (`setScale`).
 *
 * @module
 */
import type * as BlocklyNS from 'blockly';
import type { ChipManifest } from '../../mechanics/chips/topics';
import type { DProgram } from '../../mechanics/model';
import { type BlockContext, TOOLBOX, useContext } from '../../programs/blocks/blocks';
import { loadBlockly } from '../../programs/blocks/loadBlockly';
import type { ErrorPlace, ProgramEditor } from './ProgramEditor';

/** Blockly's zoom range at a window scale of 1 (its own defaults); it is multiplied by the window's scale. */
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;

/** Editing a block program. */
export class BlockEditorView implements ProgramEditor {
  private B: typeof BlocklyNS | null = null;
  private ws: BlocklyNS.WorkspaceSvg | null = null;
  private base: Extract<DProgram, { kind: 'blocks' }> | null = null;
  private resize: ResizeObserver | null = null;
  private warned: string | null = null;
  /** Blockly's element, scaled back to the screen's pixels. */
  private div: HTMLElement | null = null;
  /** The window's scale Blockly is zoomed by. */
  private k = 1;
  private disposed = false;

  constructor(private readonly ctx: BlockContext) {}

  async mount(host: HTMLElement, program: DProgram, _manifest: ChipManifest, changed: () => void) {
    if (program.kind !== 'blocks') throw new Error('the block editor edits block programs');
    this.base = program;
    host.innerHTML = '<p class="muted" style="padding: 8px">Loading the block editor…</p>';
    const { B, base } = await loadBlockly();
    if (this.disposed) return; // (closed meanwhile)
    host.innerHTML = '<div class="pp-blockly"></div>';
    this.div = host.firstElementChild as HTMLElement;
    this.B = B;
    useContext(this.ctx, program.workspace);
    const css = getComputedStyle(document.documentElement);
    const theme = B.Theme.defineTheme('linkage', {
      name: 'linkage',
      base: B.Themes.Classic,
      fontStyle: { family: css.getPropertyValue('--ui-font') || 'sans-serif', size: 11 },
      componentStyles: { workspaceBackgroundColour: css.getPropertyValue('--field').trim() || '#fff', toolboxBackgroundColour: css.getPropertyValue('--field-hover').trim() || '#fafaf8', flyoutBackgroundColour: css.getPropertyValue('--page').trim() || '#f6f6f3', scrollbarColour: css.getPropertyValue('--line-strong').trim() || '#ccc' },
    });
    this.ws = B.inject(this.div, { toolbox: TOOLBOX, renderer: 'zelos', theme, media: `${base}media/`, sounds: false, trashcan: true, zoom: { controls: true, wheel: true, startScale: 0.7, minScale: MIN_ZOOM, maxScale: MAX_ZOOM }, move: { scrollbars: true, drag: true, wheel: false } });
    B.serialization.workspaces.load((program.workspace ?? {}) as Parameters<typeof B.serialization.workspaces.load>[0], this.ws);
    this.ws.addChangeListener(B.Events.disableOrphans); // (a block outside an event does nothing: shown greyed)
    this.ws.addChangeListener((e) => {
      if (!e.isUiEvent && e.type !== B.Events.FINISHED_LOADING) changed();
    });
    this.resize = new ResizeObserver(() => this.ws && B.svgResize(this.ws));
    this.resize.observe(this.div);
  }

  /** Zoom Blockly by the window's scale k, about its top-left corner, so it scales as the window does. */
  setScale(k: number) {
    if (!this.ws || !this.B || k === this.k) return;
    const r = k / this.k;
    this.k = k;
    const z = this.ws.options.zoomOptions;
    z.minScale = MIN_ZOOM * k;
    z.maxScale = MAX_ZOOM * k;
    this.B.svgResize(this.ws); // (its element's size follows k at once; the ResizeObserver would be a frame late)
    this.ws.zoom(0, 0, Math.log(r) / Math.log(z.scaleSpeed));
  }

  program(): DProgram {
    if (!this.ws || !this.B) return this.base!;
    return { ...this.base!, workspace: this.B.serialization.workspaces.save(this.ws) };
  }

  showError(place: ErrorPlace | null, message: string) {
    if (!this.ws) return;
    if (this.warned) this.ws.getBlockById(this.warned)?.setWarningText(null);
    this.warned = null;
    this.ws.highlightBlock(null);
    if (!place || !('block' in place)) return;
    const b = this.ws.getBlockById(place.block);
    if (!b) return;
    b.setWarningText(message);
    this.warned = b.id;
    this.ws.highlightBlock(b.id);
    this.ws.centerOnBlock(b.id);
  }

  focus() {}

  dispose() {
    this.disposed = true;
    this.resize?.disconnect();
    this.ws?.dispose();
    this.ws = null;
  }
}
