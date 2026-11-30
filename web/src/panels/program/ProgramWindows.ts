/**
 * The chips' program windows, one per chip, on the drawing's layer of panels (`CanvasPanels`, which
 * places, selects and stacks them): opened beside their chip, following the drawing and the run.
 *
 * @module
 */
import type { ChipError } from '../../mechanics/chips/runtime';
import type { Vec } from '../../render/render';
import type { CanvasPanels } from '../canvas/CanvasPanels';
import { ProgramWindow, type ProgramWindowApp } from './ProgramWindow';

/** The program windows. */
export class ProgramWindows {
  private readonly windows = new Map<number, ProgramWindow>();

  constructor(
    private readonly app: ProgramWindowApp,
    private readonly layer: CanvasPanels,
  ) {}

  /** The chips whose windows are open. */
  get open(): number[] {
    return [...this.windows.keys()];
  }

  /** Open a chip's program in its window (or bring its window forward, opened out). */
  async show(chip: number) {
    const existing = this.windows.get(chip);
    if (existing) {
      existing.fold(false);
      this.layer.activate(existing);
      return;
    }
    const c = this.app.chips().find((x) => x.id === chip);
    if (!c) return;
    // beside the chip, up and to the right, kept on screen; at its default size, whatever the zoom
    const p = this.app.chipAt(c) ?? this.app.toWorld([innerWidth / 2, innerHeight / 2]);
    const s = this.app.toScreen(p);
    const corner: Vec = [Math.min(Math.max(16, s[0] + 60), innerWidth - 580), Math.min(Math.max(70, s[1] - 300), innerHeight - 480)];
    const w = new ProgramWindow(this.app, chip, this.app.toWorld(corner));
    w.onClose = () => this.close(chip);
    this.windows.set(chip, w);
    this.layer.add(w);
    this.layer.place();
    if (!(await w.load())) this.close(chip);
  }

  /** Close a chip's window, keeping its edits. */
  close(chip: number) {
    const w = this.windows.get(chip);
    if (!w) return;
    this.windows.delete(chip);
    this.layer.remove(w);
  }

  /** A chip's console changed. */
  consoleChanged(chip: number) {
    this.windows.get(chip)?.consoleChanged();
  }

  /** A chip's program stopped with an error. */
  stopped(e: ChipError) {
    this.windows.get(e.chip)?.stopped(e);
  }

  /** A run started or stopped. */
  runChanged() {
    for (const w of this.windows.values()) w.runChanged();
  }

  /** The drawing changed: windows follow their programs, and close when their chips or programs go. */
  designChanged() {
    for (const [chip, w] of this.windows) if (!w.designChanged()) this.close(chip);
  }
}
