// @vitest-environment jsdom
import { expect, it } from 'vitest';
import type { Design } from '../mechanics/model';
import { presets } from '../ui/presets';
import { DesignDocument, type DesignDocumentApp, designSignature, normaliseDesign } from './DesignDocument';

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
