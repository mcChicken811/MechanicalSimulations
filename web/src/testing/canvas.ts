/**
 * A canvas 2D context for unit tests: records every call and property set, and answers what
 * drawing code asks (text widths, gradients, transforms, image data). Not part of the app.
 *
 * @module
 */

/** One recorded call (`fillRect`, …) or property set (`set fillStyle`). */
export interface Call {
  name: string;
  args: unknown[];
}

/** A fake 2D context and what was done to it. */
export interface RecordingContext {
  ctx: CanvasRenderingContext2D;
  calls: Call[];
  /** The calls named `name`. */
  named(name: string): Call[];
}

const gradient = () => ({ addColorStop() {} });

/** What the fake answers for a method, if more than undefined. */
const answers: Record<string, (...args: unknown[]) => unknown> = {
  measureText: (text) => ({ width: String(text).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
  createLinearGradient: gradient,
  createRadialGradient: gradient,
  createConicGradient: gradient,
  createPattern: () => ({ setTransform() {} }),
  getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) }),
  getImageData: (_x, _y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Number(w) * Number(h) * 4) }),
  createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Number(w) * Number(h) * 4) }),
  isPointInPath: () => false,
  isPointInStroke: () => false,
  getLineDash: () => [],
};

/** A recording context on a canvas of `width` × `height` (`on`, or an element of jsdom's if there is a document). */
export function recordingContext(width = 800, height = 600, on?: HTMLCanvasElement): RecordingContext {
  const calls: Call[] = [];
  const state: Record<string | symbol, unknown> = { lineWidth: 1, globalAlpha: 1, font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000' };
  const canvas = on ?? (typeof document !== 'undefined' ? document.createElement('canvas') : ({} as HTMLCanvasElement));
  if (!on) Object.assign(canvas, { width, height });
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === 'canvas') return canvas;
      if (key in target) return target[key];
      if (typeof key !== 'string') return undefined;
      return (...args: unknown[]) => {
        calls.push({ name: key, args });
        return answers[key]?.(...args);
      };
    },
    set(target, key, value) {
      target[key] = value;
      calls.push({ name: `set ${String(key)}`, args: [value] });
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, named: (name) => calls.filter((c) => c.name === name) };
}

/** Makes jsdom's canvases hand out recording contexts (it has none of its own); call in a test file's setup. */
export function fakeCanvases(): void {
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return recordingContext(this.width, this.height, this).ctx;
  } as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
}
