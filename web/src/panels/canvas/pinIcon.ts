/**
 * The pin: the button that puts a side panel on the drawing.
 *
 * @module
 */

export const PIN_TITLE = 'Pin on the drawing';
/** Why a pin cannot be pressed: its panel is pinned, but away (`CanvasPanel.setAway`). */
export const PIN_AWAY = 'Pinned on the drawing, out of view: here until it is near the view again, or the run ends';

/** A pin button (a drawing pin, in the page's ink); `off`: not to be pressed. */
export function pinButton(title: string, off = false): string {
  return `<button type="button" class="pin"${off ? ' disabled' : ''} title="${title}" aria-label="${title}"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M9.8 1.6 14.4 6.2 12.9 7.1 10.6 9.4 10.2 12.6 8.9 13.2 2.8 7.1 3.4 5.8 6.6 5.4 8.9 3.1Z M5.3 10.7 1.8 14.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg></button>`;
}
