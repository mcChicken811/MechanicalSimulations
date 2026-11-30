// @vitest-environment jsdom
import { expect, it } from 'vitest';
import type { Design } from '../mechanics/model';
import { presets } from '../ui/presets';
import { DesignDocument, type DesignDocumentApp, designSignature, normaliseDesign, PROJECT_KEY } from './DesignDocument';

/** A design as it comes back from a file. */
const fromFile = (d: Design) => normaliseDesign(JSON.parse(JSON.stringify(d)))!;

it.each(presets.map((p) => [p.name, p] as const))('%s: the same drawing when saved and opened again, another if anything was changed', (_n, p) => {
  const doc = new DesignDocument({ session: { unbroken: null } } as unknown as DesignDocumentApp);
  doc.open(p.build());
  const was = doc.drawing;
  doc.open(fromFile(doc.design));
  doc.open(fromFile(fromFile(doc.design)));
  expect(doc.drawing).toBe(was);
  const other = fromFile(doc.design);
  other.points[0].x += 0.01;
  doc.open(other);
  expect(doc.drawing).not.toBe(was);
});

it('Undo goes back to the drawing it was', () => {
  const doc = new DesignDocument({ session: { unbroken: null } } as unknown as DesignDocumentApp);
  doc.open(presets[1].build());
  const was = doc.drawing;
  doc.pushUndo();
  doc.open(presets[2].build());
  expect(doc.drawing).not.toBe(was);
  expect(doc.popUndo()).not.toBeNull();
  expect(doc.drawing).toBe(was);
  expect(doc.popUndo()).toBeNull();
});

it('a design’s signature: the order of its data, empty lists and where dimensions are drawn do not matter; numbers do', () => {
  const d = presets[0].build();
  const turned = Object.fromEntries(Object.entries(d).reverse()) as unknown as Design;
  expect(designSignature({ ...turned, joins: [], dimensions: [{ kind: 'link', id: 0 }] as never })).toBe(designSignature(d));
  expect(designSignature({ ...d, links: d.links.map((l) => ({ ...l, mass: l.mass + 1e-9 })) })).not.toBe(designSignature(d));
});

it('the gallery project open: kept beside the drawing, gone back past with Undo, lost when deleted', () => {
  const doc = () => new DesignDocument({ session: { unbroken: null } } as unknown as DesignDocumentApp);
  localStorage.clear();
  const d = doc();
  expect(d.project).toBeNull();
  d.pushUndo();
  d.savedAs('a', 'A');
  expect([doc().project, d.unsaved]).toEqual(['a', false]);
  d.pushUndo(); // an edit of A's
  d.pushUndo();
  d.become('a', 'A'); // A opened again
  d.popUndo();
  expect(d.project).toBe('a');
  d.pushUndo();
  d.become('b', 'B');
  expect(doc().project).toBe('a'); // (not yet saved with its drawing)
  d.save();
  expect(doc().project).toBe('b');
  d.popUndo(); // A's drawing with B's settings: neither's
  expect([d.project, d.title]).toEqual([null, 'A']);
  d.savedAs('c', 'C');
  d.popUndo();
  expect([d.project, d.title]).toEqual(['c', 'C']); // (an edit of before it was saved)
  d.lostProject();
  expect([doc().project, d.unsaved]).toEqual([null, true]);
});

it('with no room for the project’s id, none is kept beside the drawing', () => {
  localStorage.clear();
  const d = new DesignDocument({ session: { unbroken: null } } as unknown as DesignDocumentApp);
  d.savedAs('a', 'A');
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k: string, v: string) {
    if (k === PROJECT_KEY) throw new DOMException('full', 'QuotaExceededError');
    set.call(this, k, v);
  };
  try {
    d.savedAs('b', 'B');
  } finally {
    Storage.prototype.setItem = set;
  }
  expect([localStorage.getItem(PROJECT_KEY), d.project]).toEqual([null, 'b']);
});
