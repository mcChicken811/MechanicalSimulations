import { describe, expect, it } from 'vitest';
import { listensToKeyboard } from '../programs/ChipProgram';
import { keyName, shortcutKey } from './ChipKeyboard';

describe('the keyboard for the chips', () => {
  it('names keys as programs see them: letters in lower case, Space as space', () => {
    expect(['W', 'w', ' ', 'ArrowUp', '1'].map((key) => keyName({ key }))).toEqual(['w', 'w', 'space', 'ArrowUp', '1']);
  });

  it('reads a shortcut with Option by its physical key (Option+R types ® on a Mac)', () => {
    expect(shortcutKey({ key: '®', code: 'KeyR', altKey: true })).toBe('r');
    expect(shortcutKey({ key: '¡', code: 'Digit1', altKey: true })).toBe('1');
    expect(shortcutKey({ key: ' ', code: 'Space', altKey: true })).toBe(' ');
    expect(shortcutKey({ key: 'r', code: 'KeyR', altKey: false })).toBe('r');
  });

  it('knows which programs listen to it', () => {
    expect(listensToKeyboard({ kind: 'python', source: "self.create_subscription(KeyEvent, '/keyboard', self.on_key, 10)" })).toBe(true);
    expect(listensToKeyboard({ kind: 'python', source: "self.create_subscription(KeyEvent, 'keyboard', self.on_key, 10)" })).toBe(false); // (not the keyboard's topic)
    expect(listensToKeyboard({ kind: 'blocks', workspace: { blocks: { blocks: [{ type: 'chip_every', inputs: { DO: { block: { type: 'chip_key_held' } } } }] } } })).toBe(true);
    expect(listensToKeyboard({ kind: 'blocks', workspace: { blocks: { blocks: [{ type: 'chip_every' }] } } })).toBe(false);
  });
});
