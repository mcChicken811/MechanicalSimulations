import { describe, expect, it } from 'vitest';
import type { DesignDocument } from '../../app/DesignDocument';
import { cornerFor } from '../canvas/PinnablePanel';
import { PartWatch, partOf } from './PinnedInspectors';

const lever = { color: '#111', scale: 1, position: 0 };
const pid = { kp: 1, lever: { ...lever, scale: 2 } };
const design = () => ({ points: [{ id: 0, x: 0 }], links: [{ id: 3, a: 0, b: 1 }], springs: [{ id: 1 }], gears: [{ id: 5, motor: { lever } }, { id: 6, motor: { pid } }, { id: 7 }], chips: [{ id: 2 }], wires: [{ id: 4 }] }) as never;

describe('a part pinned', () => {
  it('its own data, by kind: a lever’s and a controller’s in their motor', () => {
    const d = design();
    const of = (kind: string, id: number) => partOf(d, { kind, id } as never);
    expect(['point', 'link', 'spring', 'gear', 'chip', 'wire'].map((k, i) => (of(k, [0, 3, 1, 7, 2, 4][i]) as { id: number }).id)).toEqual([0, 3, 1, 7, 2, 4]);
    expect([of('lever', 5), of('lever', 6), of('pid', 6)]).toEqual([lever, pid.lever, pid]);
    expect([of('link', 9), of('lever', 7), of('pid', 5), of('pid', 99)]).toEqual([undefined, undefined, undefined, undefined]);
    expect(partOf({ gears: [] } as never, { kind: 'chip', id: 0 })).toBeUndefined();
  });

  it('is gone once removed, or in another drawing, and back only as the same part in its own drawing', () => {
    const doc = { design: design(), drawing: 1 } as unknown as { design: { links: { id: number; a: number; b: number }[] }; drawing: number };
    const w = new PartWatch(doc as unknown as DesignDocument, { kind: 'link', id: 3 });
    expect(w.gone()).toBeNull();
    doc.design.links[0].b = 2; // (edited: the same part)
    expect(w.gone()).toBeNull();
    const [bar] = doc.design.links.splice(0);
    expect(w.gone()).toBe('removed');
    doc.design.links.push({ id: 3, a: 8, b: 9 }); // another bar with its number
    expect(w.gone()).toBe('removed');
    doc.design.links = [{ ...bar }]; // (Undo)
    expect(w.gone()).toBeNull();
    doc.drawing = 2; // another drawing, its bar the same to the letter
    expect(w.gone()).toBe('another drawing');
    doc.drawing = 1;
    expect(w.gone()).toBeNull();
  });
});

it('a panel pinned opens where it was, on the screen', () => {
  expect(cornerFor({ left: 888, top: 12 }, [500, 420], [1400, 900])).toEqual([888, 12]);
  expect(cornerFor({ left: 236, top: 860 }, [420, 100], [1400, 900])).toEqual([236, 792]);
  expect(cornerFor({ left: 1300, top: -5 }, [500, 420], [1400, 900])).toEqual([892, 8]);
  expect(cornerFor({ left: 300, top: 300 }, [500, 420], [400, 300])).toEqual([8, 8]); // (a small window)
});
