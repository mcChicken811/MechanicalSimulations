/**
 * The block editor (Blockly, with its Scratch-style `zelos` renderer): the chip's blocks and
 * Blockly's own in a toolbox, its dropdowns filled with the chip's wires, the block where the
 * program stopped marked with its error. Blockly loads the first time it is opened.
 *
 * @module
 */
import type * as BlocklyNS from 'blockly';
import type { ChipManifest } from '../../mechanics/chips/topics';
import type { DProgram } from '../../mechanics/model';
import { type BlockContext, TOOLBOX, useContext } from '../../programs/blocks/blocks';
import { loadBlockly } from '../../programs/blocks/loadBlockly';
import type { ErrorPlace, ProgramEditor } from './ProgramEditor';

/** Editing a block program. */
export class BlockEditorView implements ProgramEditor {
  private B: typeof BlocklyNS | null = null;
  private ws: BlocklyNS.WorkspaceSvg | null = null;
  private base: Extract<DProgram, { kind: 'blocks' }> | null = null;
  private resize: ResizeObserver | null = null;
  private warned: string | null = null;

  constructor(private readonly ctx: BlockContext) {}

  async mount(host: HTMLElement, program: DProgram, _manifest: ChipManifest, changed: () => void) {
    if (program.kind !== 'blocks') throw new Error('the block editor edits block programs');
    this.base = program;
    host.innerHTML = '<p class="muted" style="padding: 8px">Loading the block editor…</p>';
    const { B, base } = await loadBlockly();
    host.innerHTML = '';
    this.B = B;
    useContext(this.ctx, program.workspace);
    const css = getComputedStyle(document.documentElement);
    const theme = B.Theme.defineTheme('linkage', {
      name: 'linkage',
      base: B.Themes.Classic,
      fontStyle: { family: css.getPropertyValue('--ui-font') || 'sans-serif', size: 11 },
      componentStyles: { workspaceBackgroundColour: css.getPropertyValue('--field').trim() || '#fff', toolboxBackgroundColour: css.getPropertyValue('--field-hover').trim() || '#fafaf8', flyoutBackgroundColour: css.getPropertyValue('--page').trim() || '#f6f6f3', scrollbarColour: css.getPropertyValue('--line-strong').trim() || '#ccc' },
    });
    this.ws = B.inject(host, { toolbox: TOOLBOX, renderer: 'zelos', theme, media: `${base}media/`, sounds: false, trashcan: true, zoom: { controls: true, wheel: true, startScale: 0.7 }, move: { scrollbars: true, drag: true, wheel: false } });
    B.serialization.workspaces.load((program.workspace ?? {}) as Parameters<typeof B.serialization.workspaces.load>[0], this.ws);
    this.ws.addChangeListener(B.Events.disableOrphans); // (a block outside an event does nothing: shown greyed)
    this.ws.addChangeListener((e) => {
      if (!e.isUiEvent && e.type !== B.Events.FINISHED_LOADING) changed();
    });
    this.resize = new ResizeObserver(() => this.ws && B.svgResize(this.ws));
    this.resize.observe(host);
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
    this.resize?.disconnect();
    this.ws?.dispose();
    this.ws = null;
  }
}
