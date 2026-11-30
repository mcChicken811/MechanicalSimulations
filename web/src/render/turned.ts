/**
 * A drawing turned on the screen (the view following a body that turns): it is drawn as ever, upright,
 * on a square area centred on the view and large enough to cover it at any turn, through a canvas
 * turned about the view's middle. So no part's drawing knows of the turn. Text is turned back to be
 * read: about its own middle, upright; or, where it runs along a part, the right way up.
 *
 * @module
 */
import { toWorld, type View } from './render';

/** The square area a turned drawing is drawn on: its side (px), and the upright view of it, with the same point of the world in the middle as v has on a w × h screen. */
export function turnedArea(v: View, w: number, h: number): { size: number; view: View } {
  const size = Math.ceil(Math.hypot(w, h));
  const [x, y] = toWorld(v, [w / 2, h / 2]);
  return { size, view: { scale: v.scale, ox: size / 2 - x * v.scale, oy: size / 2 + y * v.scale } };
}

/** An angle within half a turn of 0. */
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** How much to turn a text drawn at angle `at` on the screen, on a drawing turned by `turn`: back upright, or, where it was drawn along something, over if it is upside down. */
export function textTurn(at: number, turn: number): number {
  if (Math.abs(wrapAngle(at - turn)) < 1e-3) return -turn;
  return Math.cos(at) < -1e-9 ? Math.PI : 0;
}

type Write = (text: string, x: number, y: number, max?: number) => void;

/** Have ctx turn text back to be read while `draw` draws, its canvas turned by `turn` (clockwise on the screen). */
function readable(ctx: CanvasRenderingContext2D, turn: number, draw: () => void) {
  const own = ctx as unknown as Record<string, unknown>;
  const proto = { fillText: ctx.fillText.bind(ctx) as Write, strokeText: ctx.strokeText.bind(ctx) as Write };
  for (const name of ['fillText', 'strokeText'] as const)
    own[name] = (text: string, x: number, y: number, max?: number) => {
      const m = ctx.getTransform();
      const by = textTurn(Math.atan2(m.b, m.a), turn);
      const t = ctx.measureText(text);
      const [cx, cy] = [x + (t.actualBoundingBoxRight - t.actualBoundingBoxLeft) / 2, y + (t.actualBoundingBoxDescent - t.actualBoundingBoxAscent) / 2];
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(by);
      ctx.translate(-cx, -cy);
      proto[name](text, x, y, max);
      ctx.restore();
    };
  try {
    draw();
  } finally {
    for (const name of ['fillText', 'strokeText']) delete own[name];
  }
}

/**
 * Draw a w × h drawing of view v: `draw` is given the area to draw on (w × h and v themselves, unless
 * the view is turned) and `level`, which draws something straight on the screen in the midst of it.
 */
export function drawTurned(ctx: CanvasRenderingContext2D, w: number, h: number, v: View, draw: (w: number, h: number, v: View, level: (f: () => void) => void) => void) {
  if (!v.rot) return draw(w, h, v, (f) => f());
  const { size, view } = turnedArea(v, w, h);
  const turn = -v.rot; // (the canvas's y runs down)
  const enter = () => {
    ctx.translate(w / 2, h / 2);
    ctx.rotate(turn);
    ctx.translate(-size / 2, -size / 2);
  };
  ctx.save();
  enter();
  readable(ctx, turn, () =>
    draw(size, size, view, (f) => {
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(-turn);
      ctx.translate(-w / 2, -h / 2);
      f();
      ctx.restore();
    }),
  );
  ctx.restore();
}
