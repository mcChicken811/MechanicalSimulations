/**
 * NumPy's file formats, enough to share data with Python: `.npy` arrays (format 1.0 and 2.0;
 * little-endian numbers and bools) and zip archives of them (`.npz`; written uncompressed, read
 * uncompressed or deflated, as `np.savez` and `np.savez_compressed` write them), with JSON
 * entries beside the arrays. Also a 64-bit FNV-1a hash, for fingerprints. No DOM: it runs in Node.
 *
 * @module
 */

/** The typed arrays an `.npy` holds here. 64-bit integers are read as Float64Array (exact below 2⁵³). */
export type NumArray = Float64Array | Float32Array | Int32Array | Uint32Array | Int16Array | Uint16Array | Int8Array | Uint8Array;

/** An array with its shape (row-major). */
export interface NdArray {
  data: NumArray;
  shape: number[];
}

const DESCR: Record<string, [new (b: ArrayBuffer) => NumArray, number]> = {
  '<f8': [Float64Array, 8],
  '<f4': [Float32Array, 4],
  '<i4': [Int32Array, 4],
  '<u4': [Uint32Array, 4],
  '<i2': [Int16Array, 2],
  '<u2': [Uint16Array, 2],
  '|i1': [Int8Array, 1],
  '|u1': [Uint8Array, 1],
  '|b1': [Uint8Array, 1],
};

/** Each typed array's `.npy` type (a Uint8Array, and anything else, '|u1'). */
const DESCR_OF: [new (n: number) => NumArray, string][] = [
  [Float64Array, '<f8'],
  [Float32Array, '<f4'],
  [Int32Array, '<i4'],
  [Uint32Array, '<u4'],
  [Int16Array, '<i2'],
  [Uint16Array, '<u2'],
  [Int8Array, '|i1'],
];

function descrOf(a: NumArray): string {
  return DESCR_OF.find(([Ctor]) => a instanceof Ctor)?.[1] ?? '|u1';
}

const text = new TextEncoder();
const untext = new TextDecoder();

/** An array as `.npy` bytes (format 1.0), 1-D unless a shape is given. */
export function writeNpy(data: NumArray, shape: number[] = [data.length]): Uint8Array {
  const dims = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(', ')})`;
  let header = `{'descr': '${descrOf(data)}', 'fortran_order': False, 'shape': ${dims}, }`;
  const pad = 64 - ((10 + header.length + 1) % 64);
  header += ' '.repeat(pad % 64) + '\n';
  const h = text.encode(header);
  const out = new Uint8Array(10 + h.length + data.byteLength);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0], 0); // \x93NUMPY, version 1.0
  new DataView(out.buffer).setUint16(8, h.length, true);
  out.set(h, 10);
  out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 10 + h.length);
  return out;
}

/** An array from `.npy` bytes. */
export function readNpy(bytes: Uint8Array): NdArray {
  const { descr, shape, start } = npyHeader(bytes);
  const body = new Uint8Array(bytes.subarray(start)); // a copy at offset 0, aligned for the typed array (a Node Buffer's slice is a view into a shared pool)
  const count = shape.reduce((a, b) => a * b, 1);
  if (descr === '<i8' || descr === '<u8') return { data: int64s(body, count, descr === '<i8'), shape };
  const kind = DESCR[descr];
  if (!kind) throw new Error(`.npy of type ${descr} is not supported`);
  const [Ctor, size] = kind;
  return { data: new Ctor(body.buffer.slice(0, count * size)), shape };
}

/** A `.npy` file's element type, shape, and where its data starts. */
function npyHeader(bytes: Uint8Array): { descr: string; shape: number[]; start: number } {
  if (bytes[0] !== 0x93 || untext.decode(bytes.subarray(1, 6)) !== 'NUMPY') throw new Error('not a .npy array');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [hlen, start] = bytes[6] === 1 ? [dv.getUint16(8, true), 10] : [dv.getUint32(8, true), 12];
  const header = untext.decode(bytes.subarray(start, start + hlen));
  if (/'fortran_order':\s*True/.test(header)) throw new Error('.npy in Fortran order is not supported');
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1] ?? '';
  const dims = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? '';
  return { descr, shape: dims.split(',').map((x) => x.trim()).filter(Boolean).map(Number), start: start + hlen };
}

/** 64-bit integers (signed or not) as doubles. */
function int64s(body: Uint8Array, count: number, signed: boolean): Float64Array {
  const dvb = new DataView(body.buffer);
  const data = new Float64Array(count);
  for (let i = 0; i < count; i++) data[i] = Number(signed ? dvb.getBigInt64(8 * i, true) : dvb.getBigUint64(8 * i, true));
  return data;
}

// ---- zip archives (stored entries written; stored or deflated read) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Files as an uncompressed zip archive. */
export function writeZip(files: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = text.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(12, 0x21, true); // 1 Jan 1980: a fixed date, so the same content gives the same bytes
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    parts.push(local, f.data);
    central.push(cd);
    offset += local.length + f.data.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let k = 0;
  for (const p of [...parts, ...central, end]) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}

/** The files of a zip archive, by name (stored or deflated entries). */
export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip archive');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('a damaged zip archive');
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = untext.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflate(raw));
    else throw new Error(`zip entry ${name}: compression method ${method} is not supported`);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A `.npz` archive: arrays (by name, `.npy` added) and JSON values (as `name.json`). */
export function writeNpz(arrays: Readonly<Record<string, NumArray | NdArray>>, json: Readonly<Record<string, unknown>> = {}): Uint8Array {
  const files = [
    ...Object.entries(json).map(([name, v]) => ({ name: `${name}.json`, data: text.encode(JSON.stringify(v)) })),
    ...Object.entries(arrays).map(([name, a]) => ({ name: `${name}.npy`, data: 'shape' in a && !ArrayBuffer.isView(a) ? writeNpy(a.data, a.shape) : writeNpy(a as NumArray) })),
  ];
  return writeZip(files);
}

/** A `.npz` archive's arrays (by name, without `.npy`) and JSON values (without `.json`). */
export async function readNpz(bytes: Uint8Array): Promise<{ arrays: Map<string, NdArray>; json: Map<string, unknown> }> {
  const files = await readZip(bytes);
  const arrays = new Map<string, NdArray>();
  const json = new Map<string, unknown>();
  for (const [name, data] of files) {
    if (name.endsWith('.npy')) arrays.set(name.slice(0, -4), readNpy(data));
    else if (name.endsWith('.json')) json.set(name.slice(0, -5), JSON.parse(untext.decode(data)));
  }
  return { arrays, json };
}

/**
 * A 64-bit FNV-1a hash of byte chunks, as 16 hex digits: computed in two 32-bit halves (h · prime,
 * the prime being 2⁴⁰ + 0x1b3, is h · 0x1b3 plus h shifted 40 bits), fast enough for packages of
 * several MB.
 */
export function fnv1a64(chunks: readonly Uint8Array[]): string {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (const c of chunks)
    for (let i = 0; i < c.length; i++) {
      lo = (lo ^ c[i]) >>> 0;
      const shifted = (lo << 8) >>> 0; // h << 40, as it lands in the high half
      const l0 = (lo & 0xffff) * 0x1b3;
      const l1 = (lo >>> 16) * 0x1b3 + (l0 >>> 16);
      lo = (((l1 & 0xffff) << 16) | (l0 & 0xffff)) >>> 0;
      hi = (Math.imul(hi, 0x1b3) + Math.floor(l1 / 0x10000) + shifted) >>> 0;
    }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}
