/**
 * The side bar's blocks, each one to pin on the drawing (`PinnablePanel`). Wherever a block is, its
 * controls are found by `inSide`.
 *
 * @module
 */
import type { Pinnable } from '../canvas/PinnablePanel';
import { pinButton, PIN_TITLE } from '../canvas/pinIcon';
import { $ } from '../../ui/dom';

/** A selector of controls of the side bar's blocks, at the side or pinned on the drawing. */
export const inSide = (sel: string) => `#toolbar ${sel}, .pinned-side ${sel}`;

/** Whether an element is in one of the side bar's blocks, wherever that is. */
export const isInSide = (el: Element) => !!el.closest('#toolbar, .pinned-side');

/** Right of the side bar (px): where a block pinned opens, as its neighbours close up over where it was. */
const BESIDE = 236;

/** The side bar's blocks by name ('main', the top one; else their `data-block`), given a pin each; the side bar goes while it has none. */
export function sideBlocks(): Record<string, Pinnable> {
  const bar = $<HTMLElement>('#toolbar');
  const blocks = [...bar.querySelectorAll<HTMLElement>(':scope > .block')];
  const gone = () => blocks.filter((b) => b.hidden).length;
  const one = (side: HTMLElement): Pinnable => {
    const head = side.querySelector<HTMLElement>('.brand') ?? side.querySelector<HTMLElement>('.block-head')!;
    head.insertAdjacentHTML('afterend', pinButton(PIN_TITLE));
    const title = (side.querySelector('.block-title') ?? head).textContent!;
    return {
      title,
      name: `${title} block`,
      className: 'pinned-side',
      side,
      contents: [...side.querySelectorAll<HTMLElement>(side.id === 'blk-main' ? ':scope > .group' : ':scope > .block-body')],
      button: side.querySelector<HTMLButtonElement>(':scope > .pin')!,
      corner: () => {
        const step = 28 * gone();
        return { left: BESIDE + step, top: side.getBoundingClientRect().top + step };
      },
      sideChanged: () => (bar.hidden = gone() === blocks.length),
    };
  };
  return Object.fromEntries(blocks.map((b) => [b.dataset.block ?? 'main', one(b)]));
}
