import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { manifestOf } from '../../mechanics/chips/topics';
import { chipCar } from '../../ui/presets';
import { chipCompletions } from './CodeEditorView';

describe('completing a chip’s program', () => {
  const d = chipCar();
  const complete = chipCompletions(manifestOf(d, d.chips![0]));
  const at = (doc: string) => complete(new CompletionContext(EditorState.create({ doc }), doc.length, false));

  it('offers the chip’s topics in a string, with their types', () => {
    const r = at("self.create_publisher(Float64, 'mot");
    expect(r?.options.map((o) => o.label)).toEqual(['motor_g1/command', 'motor_g1/state', 'wire_status', '/keyboard']);
    expect(r?.options[0].detail).toBe('std_msgs/Float64 · the chip publishes');
    expect(r?.from).toBe("self.create_publisher(Float64, '".length);
  });

  it('offers message fields and the node’s methods after a dot', () => {
    const labels = at('msg.vel')!.options.map((o) => o.label);
    expect(labels).toEqual(expect.arrayContaining(['velocity', 'theta', 'measurement', 'create_timer', 'publish']));
  });
});
