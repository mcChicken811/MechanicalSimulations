import { describe, expect, test } from 'vitest';
import { readNpy, readNpz, writeNpy, writeNpz } from './npz';

describe('.npy arrays', () => {
  test('every type round-trips, with its shape', () => {
    const arrays = [Float64Array.of(1.5, -2), Float32Array.of(0.25), Int32Array.of(-7, 8), Uint32Array.of(9), Int16Array.of(-3), Uint16Array.of(4), Int8Array.of(-1), Uint8Array.of(255)];
    for (const a of arrays) {
      const back = readNpy(writeNpy(a));
      expect(back.data.constructor).toBe(a.constructor);
      expect([...back.data]).toEqual([...a]);
      expect(back.shape).toEqual([a.length]);
    }
    expect(readNpy(writeNpy(Float64Array.of(1, 2, 3, 4, 5, 6), [2, 3])).shape).toEqual([2, 3]);
  });

  /** A .npy file written by hand: its header (version 1 or 2) and body. */
  const npy = (header: string, body: Uint8Array, version = 1) => {
    const h = new TextEncoder().encode(header);
    const head = version === 1 ? 10 : 12;
    const out = new Uint8Array(head + h.length + body.length);
    out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, version, 0]);
    const dv = new DataView(out.buffer);
    if (version === 1) dv.setUint16(8, h.length, true);
    else dv.setUint32(8, h.length, true);
    out.set(h, head);
    out.set(body, head + h.length);
    return out;
  };

  test("64-bit integers, as NumPy writes them, read as doubles; version 2 headers too", () => {
    const body = new Uint8Array(new BigInt64Array([-5n, 7n]).buffer);
    expect([...readNpy(npy("{'descr': '<i8', 'fortran_order': False, 'shape': (2,), }\n", body)).data]).toEqual([-5, 7]);
    const unsigned = new Uint8Array(new BigUint64Array([3n, 4n]).buffer);
    expect([...readNpy(npy("{'descr': '<u8', 'fortran_order': False, 'shape': (2,), }\n", unsigned, 2)).data]).toEqual([3, 4]);
  });

  test('what it cannot read is said', () => {
    expect(() => readNpy(new Uint8Array(16))).toThrow('not a .npy array');
    expect(() => readNpy(npy("{'descr': '<f8', 'fortran_order': True, 'shape': (1,), }\n", new Uint8Array(8)))).toThrow('Fortran order');
    expect(() => readNpy(npy("{'descr': '<c16', 'fortran_order': False, 'shape': (1,), }\n", new Uint8Array(16)))).toThrow('<c16');
  });
});

test('an .npz archive: arrays and JSON', async () => {
  const z = writeNpz({ q: Float64Array.of(1, 2), m: { data: Float32Array.of(1, 2, 3, 4), shape: [2, 2] } }, { meta: { kind: 'eval' } });
  const { arrays, json } = await readNpz(z);
  expect([...arrays.get('q')!.data]).toEqual([1, 2]);
  expect(arrays.get('m')!.shape).toEqual([2, 2]);
  expect(json.get('meta')).toEqual({ kind: 'eval' });
});
