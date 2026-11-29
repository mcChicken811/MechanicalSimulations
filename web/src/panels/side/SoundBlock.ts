/**
 * The side panel's Sound block: sound effects on or off, and the volume (both remembered).
 *
 * @module
 */
import type { Cue, SoundEngine } from '../../audio/sound';
import { $ } from '../../ui/dom';

/** What the Sound block needs from the rest of the app. */
export interface SoundBlockApp {
  readonly sfx: (c: Cue) => void;
  readonly sound: SoundEngine;
}

/** The Sound block's controls. */
export class SoundBlock {
  readonly soundBox: HTMLInputElement;
  readonly volumeIn: HTMLInputElement;
  readonly volumeOut: HTMLOutputElement;

  constructor(private readonly app: SoundBlockApp) {
    this.soundBox = $<HTMLInputElement>('#sound');
    this.volumeIn = $<HTMLInputElement>('#volume');
    this.volumeOut = $<HTMLOutputElement>('#volume-out');
    this.soundBox.checked = this.app.sound.enabled;
    this.volumeIn.value = String(this.app.sound.volume);
    this.showVolume();
    this.soundBox.addEventListener('change', () => {
      this.app.sound.setEnabled(this.soundBox.checked);
      this.showVolume();
      if (this.soundBox.checked) this.app.sfx('place');
    });
    this.volumeIn.addEventListener('input', () => {
      this.app.sound.setVolume(Number(this.volumeIn.value));
      this.showVolume();
    });
    this.volumeIn.addEventListener('change', () => this.app.sfx('place'));
  }

  showVolume() {
    this.volumeOut.textContent = `${Math.round(this.app.sound.volume * 100)}%`;
    $<HTMLElement>('#volume-row').hidden = !this.app.sound.enabled;
  }
}
