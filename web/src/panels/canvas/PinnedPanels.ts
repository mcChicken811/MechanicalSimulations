/**
 * The side panels that can be pinned on the drawing, by name: those pinned and their places, as a
 * project keeps them, and the right-click list's entries for them.
 *
 * @module
 */
import type { Command } from '../../ui/palette';
import type { PinnablePanel } from './PinnablePanel';
import { type Placement, validPlacement } from './savedPlacement';

/** A side panel pinned: which, and its place. */
export interface SavedSidePanel extends Placement {
  panel: string;
}

/** The side panels pinned in a project file: those there are, one of each. */
export function validSidePanels(v: unknown, names: string[]): SavedSidePanel[] {
  if (!Array.isArray(v)) return [];
  const out = new Map<string, SavedSidePanel>();
  for (const x of v as (Partial<SavedSidePanel> | null)[]) {
    const place = validPlacement(x);
    if (place && names.includes(x!.panel!)) out.set(x!.panel!, { ...place, panel: x!.panel! });
  }
  return [...out.values()];
}

/** The side panels that can be pinned. */
export class PinnedPanels {
  constructor(private readonly panels: Record<string, PinnablePanel>) {}

  /** Those pinned, as a project keeps them. */
  saved(): SavedSidePanel[] {
    return Object.entries(this.panels).flatMap(([panel, p]) => {
      const place = p.placement();
      return place ? [{ ...place, panel }] : [];
    });
  }

  /** Those a project has pinned in place of those pinned. */
  restore(v: unknown) {
    for (const p of Object.values(this.panels)) p.unpin();
    for (const s of validSidePanels(v, Object.keys(this.panels))) this.panels[s.panel].pin(s);
  }

  /** The right-click list's entries: each pinned, or unpinned. */
  commands(): Command[] {
    return Object.values(this.panels).map((p) => ({ label: p.pinned ? `Unpin the ${p.name}` : `Pin the ${p.name} on the drawing`, group: 'View', keywords: 'pin unpin canvas panel drawing side bar block', run: () => (p.pinned ? p.unpin() : p.pin()) }));
  }
}
