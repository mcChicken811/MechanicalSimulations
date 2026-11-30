/**
 * A question in the middle of the screen, answered with one of its buttons: a title, what it is
 * about, the buttons, and optionally a text to fill in (Enter in it presses the primary button), a
 * box to tick, or "Don't show this again" (for this session, or ever). Esc or a click outside it
 * answers 'cancel'. Resolves with the button chosen, the text, the tick and how long not to ask.
 *
 * @module
 */
export interface DialogAnswer {
  choice: string;
  /** Not to ask again: for this session, ever, or (unticked) null. */
  remember: 'session' | 'forever' | null;
  /** The text filled in, trimmed ('' if none was asked for). */
  text: string;
  /** Whether the box was ticked. */
  checked: boolean;
}

/** What a dialog asks: `text` a text to fill in (its label and what is in it at first), `check` a box to tick (its label; unticked at first). */
export interface DialogOptions {
  title: string;
  body: string;
  buttons: { id: string; label: string; primary?: boolean }[];
  text?: { label: string; value: string };
  check?: string;
  remember?: boolean;
}

export function askDialog(opts: DialogOptions): Promise<DialogAnswer> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'dialog-backdrop';
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
    back.innerHTML = `
      <div class="dialog panel" role="alertdialog" aria-modal="true">
        <h3>${esc(opts.title)}</h3>
        <p>${esc(opts.body)}</p>
        ${opts.text ? `<label class="d-text"><span>${esc(opts.text.label)}</span><input type="text" spellcheck="false" value="${esc(opts.text.value)}"></label>` : ''}
        ${opts.check ? `<label class="d-check"><input type="checkbox"> ${esc(opts.check)}</label>` : ''}
        ${opts.remember ? `<label class="d-remember"><input type="checkbox"> Don't show this again <select><option value="session">for this session</option><option value="forever">ever</option></select></label>` : ''}
        <div class="d-buttons">${opts.buttons.map((b) => `<button data-id="${esc(b.id)}" class="${b.primary ? 'primary' : ''}">${esc(b.label)}</button>`).join('')}</div>
      </div>`;
    document.body.append(back);
    const text = back.querySelector<HTMLInputElement>('.d-text input');
    const check = back.querySelector<HTMLInputElement>('.d-check input');
    const done = (choice: string) => {
      const box = back.querySelector<HTMLInputElement>('.d-remember input');
      const how = back.querySelector<HTMLSelectElement>('.d-remember select');
      window.removeEventListener('keydown', onKey, { capture: true });
      back.remove();
      resolve({ choice, remember: box?.checked ? (how!.value as 'session' | 'forever') : null, text: text?.value.trim() ?? '', checked: !!check?.checked });
    };
    back.querySelectorAll<HTMLButtonElement>('.d-buttons button').forEach((b) => b.addEventListener('click', () => done(b.dataset.id!)));
    back.addEventListener('pointerdown', (e) => {
      if (e.target === back) done('cancel');
    });
    const primary = back.querySelector<HTMLButtonElement>('.d-buttons button.primary') ?? back.querySelector<HTMLButtonElement>('.d-buttons button');
    text?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return; // (composing: Enter takes an input method's suggestion)
      e.preventDefault();
      e.stopPropagation();
      primary?.click();
    });
    // Esc, wherever the focus is (a click on its text leaves it on the page)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done('cancel');
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    (text ?? primary)?.focus();
    text?.select();
  });
}
