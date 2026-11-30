/**
 * The background drawn with WebGL 2, on a canvas of its own behind the drawing.
 *
 * Why: in a 2D canvas each lit layer is drawn on a second canvas, tinted and copied back, and
 * the layers are put together on a third and copied to the page: a dozen copies of the whole
 * screen a frame once the weather lights every layer, each making the graphics card wait.
 * Here everything stays on the graphics card, in as few draws as it takes:
 *  - each picture (a scene's tile, the stars, an image) is uploaded once, as a texture (with
 *    mipmaps, so it shrinks smoothly), and drawn as one quad: a tile repeats across by itself,
 *    its ground and ceiling carry on in the same draw, and its lighting (dawn, the weather,
 *    lying snow, night, lit windows) is worked out per pixel in the shader;
 *  - shapes (the sun and moon, glows, twinkling stars, birds, lightning) are gathered into one
 *    buffer of triangles and drawn at once;
 *  - rain, hail and snow are one instanced draw per layer: each drop is placed by the shader
 *    from its own random numbers and how far the fall has come, so nothing per drop is sent;
 *  - the layers go on a framebuffer at full strength, then on the page at the background's
 *    strength in one last draw: the page's colour, then them over it.
 * Colours are premultiplied by their alpha throughout (as canvases are), blended "over".
 *
 * @module
 */
import { TINTS, type FallParams, type Light, type Painter, type RGBA, type ShapeBatch, type Source, type TileOpts } from './painter';

/** Where a point (px of the area drawn on, u_screen) is on the screen: the area, centred on the screen, turned about its middle (u_turn: the turn's cosine and sine, the screen's size). */
const PLACE = `
uniform vec2 u_screen;
uniform vec4 u_turn;
vec4 place(vec2 p) {
  vec2 q = p - u_screen * 0.5;
  q = vec2(u_turn.x * q.x - u_turn.y * q.y, u_turn.y * q.x + u_turn.x * q.y);
  return vec4(q.x / u_turn.z * 2.0, -q.y / u_turn.w * 2.0, 0.0, 1.0);
}`;

const QUAD_VS = `#version 300 es
in vec2 a_unit;
uniform vec4 u_rect;${PLACE}
out vec2 v_px;
void main() {
  vec2 p = u_rect.xy + a_unit * u_rect.zw;
  v_px = p;
  gl_Position = place(p);
}`;

/** A picture: sampled where the pixel falls on it (repeating across), its ground and ceiling beyond it, lit, its windows over. */
const TEX_FS = `#version 300 es
precision highp float;
in vec2 v_px;
uniform sampler2D u_tex;
uniform sampler2D u_glowTex;
uniform vec4 u_map;
uniform vec4 u_below;
uniform vec4 u_above;
uniform float u_alpha;
uniform float u_glow;
uniform float u_tint[5];
uniform vec3 u_tintColor[5];
out vec4 o;
void main() {
  vec2 uv = (v_px - u_map.xy) / u_map.zw;
  vec4 t = texture(u_tex, uv);
  vec4 g = texture(u_glowTex, uv);
  vec4 c = uv.y < 0.0 ? u_above : uv.y > 1.0 ? u_below : t;
  if (c.a > 0.0) {
    vec3 rgb = c.rgb / c.a;
    for (int i = 0; i < 5; i++) rgb = mix(rgb, u_tintColor[i], u_tint[i]);
    c.rgb = rgb * c.a;
  }
  if (u_glow > 0.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    g *= u_glow;
    c = g + c * (1.0 - g.a);
  }
  o = c * u_alpha;
}`;

const SHAPE_VS = `#version 300 es
in vec2 a_pos;
in vec4 a_col;${PLACE}
out vec4 v_col;
void main() {
  v_col = vec4(a_col.rgb * a_col.a, a_col.a);
  gl_Position = place(a_pos);
}`;
const SHAPE_FS = `#version 300 es
precision mediump float;
in vec4 v_col;
out vec4 o;
void main() { o = v_col; }`;

/** A drop: placed from its random numbers (a_seed: x, y, speed, phase; a_fr: sway rate) and the fall so far. */
const FALL_VS = `#version 300 es
in vec2 a_corner;
in vec4 a_seed;
in float a_fr;
uniform int u_kind;${PLACE}
uniform vec2 u_wh;
uniform vec2 u_shift;
uniform vec2 u_fall;
uniform vec2 u_off;
uniform vec4 u_shuffle;
uniform float u_kMin, u_kSpan, u_len, u_slant, u_lw, u_r, u_rA, u_rB, u_amp, u_fb, u_fs, u_t;
out vec2 v_q;
out float v_size;
void main() {
  vec4 s = fract(a_seed + u_shuffle);
  float k = u_kMin + u_kSpan * s.z;
  vec2 p;
  if (u_kind == 0) {
    vec2 a = vec2(mod(s.x * u_wh.x + u_fall.x * k + u_off.x, u_wh.x) - u_shift.x, mod(s.y * u_wh.y + u_fall.y * k + u_off.y, u_wh.y) - u_shift.y);
    vec2 d = vec2(u_slant, 1.0) * u_len * k;
    vec2 n = normalize(vec2(-d.y, d.x));
    float w = u_lw + 1.0;
    p = a + d * a_corner.x + n * a_corner.y * w * 0.5;
    v_q = vec2(0.0, a_corner.y);
    v_size = u_lw;
  } else {
    float sway = sin(u_t * (u_fb + u_fs * a_fr) + s.w * 6.2831853) * u_amp;
    vec2 c = vec2(mod(s.x * u_wh.x + u_fall.x * k + u_off.x + sway, u_wh.x) - u_shift.x, mod(s.y * u_wh.y + u_fall.y * k + u_off.y, u_wh.y) - u_shift.y);
    float r = u_r * (u_rA + u_rB * k);
    vec2 q = vec2(a_corner.x * 2.0 - 1.0, a_corner.y);
    p = c + q * (r + 1.0);
    v_q = q * (r + 1.0) / r;
    v_size = r;
  }
  gl_Position = place(p);
}`;
const FALL_FS = `#version 300 es
precision highp float;
precision highp int;
uniform int u_kind;
uniform vec4 u_col;
in vec2 v_q;
in float v_size;
out vec4 o;
void main() {
  float a;
  if (u_kind == 0) a = clamp((v_size + 1.0) * 0.5 * (1.0 - abs(v_q.y)) , 0.0, 1.0);
  else a = clamp(0.5 - (length(v_q) - 1.0) * v_size, 0.0, 1.0);
  o = vec4(u_col.rgb * u_col.a, u_col.a) * a;
}`;

type Program = { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
const MAX_DROPS = 12000;

export class GLPainter implements Painter {
  readonly gl: WebGL2RenderingContext;
  private tex: Program;
  private shape: Program;
  private fallP: Program;
  private quad: WebGLVertexArrayObject;
  private shapeVao: WebGLVertexArrayObject;
  private shapeBuf: WebGLBuffer;
  private fallVao: WebGLVertexArrayObject;
  private fbo: WebGLFramebuffer;
  private fboTex: WebGLTexture;
  private fboSize = [0, 0];
  private blank: WebGLTexture;
  private textures = new Map<Source, { tex: WebGLTexture; used: number; w: number; h: number }>();
  private frame = 0;
  private w = 1;
  private h = 1;
  private page: RGBA;
  private verts = new Float32Array(6 * 4096);
  /** Scratch colours for shapes (see shapes): filled and pushed at once, never kept. */
  private readonly scratchA: RGBA = [0, 0, 0, 0];
  private readonly scratchB: RGBA = [0, 0, 0, 0];
  private nv = 0;
  lost = false;

  /** WebGL 2 on this canvas, or null where there is none (draw in 2D then). */
  static create(canvas: HTMLCanvasElement, page: RGBA): GLPainter | null {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) return null;
    try {
      return new GLPainter(gl, page);
    } catch (e) {
      console.warn('The background falls back to 2D: WebGL could not be set up.', e);
      return null;
    }
  }

  private constructor(gl: WebGL2RenderingContext, page: RGBA) {
    this.gl = gl;
    this.page = page;
    this.tex = this.program(QUAD_VS, TEX_FS, ['u_rect', 'u_screen', 'u_turn', 'u_tex', 'u_glowTex', 'u_map', 'u_below', 'u_above', 'u_alpha', 'u_glow', 'u_tint', 'u_tintColor']);
    this.shape = this.program(SHAPE_VS, SHAPE_FS, ['u_screen', 'u_turn']);
    this.fallP = this.program(FALL_VS, FALL_FS, ['u_kind', 'u_screen', 'u_turn', 'u_wh', 'u_shift', 'u_fall', 'u_off', 'u_shuffle', 'u_kMin', 'u_kSpan', 'u_len', 'u_slant', 'u_lw', 'u_r', 'u_rA', 'u_rB', 'u_amp', 'u_fb', 'u_fs', 'u_t', 'u_col']);
    // the unit quad (two triangles), for pictures and as each drop's corners
    const unit = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);
    this.quad = this.vao(this.tex.prog, [{ name: 'a_unit', data: unit, size: 2 }]);
    const corners = new Float32Array([0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1]);
    // each drop's random numbers, made once
    const seeds = new Float32Array(MAX_DROPS * 5);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    this.fallVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fallVao);
    this.attrib(this.fallP.prog, 'a_corner', corners, 2, 0, 0);
    const sb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    for (const [name, size, offset] of [['a_seed', 4, 0], ['a_fr', 1, 16]] as const) {
      const loc = gl.getAttribLocation(this.fallP.prog, name);
      if (loc < 0) continue;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 20, offset);
      gl.vertexAttribDivisor(loc, 1);
    }
    // shapes: a buffer refilled each draw (x, y, r, g, b, a per vertex)
    this.shapeVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.shapeVao);
    this.shapeBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeBuf);
    for (const [name, size, offset] of [['a_pos', 2, 0], ['a_col', 4, 8]] as const) {
      const loc = gl.getAttribLocation(this.shape.prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 24, offset);
    }
    gl.bindVertexArray(null);
    // a transparent picture, for "no windows"
    this.blank = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.fbo = gl.createFramebuffer()!;
    this.fboTex = gl.createTexture()!;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
  }

  private program(vs: string, fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
    return { prog, u: Object.fromEntries(uniforms.map((n) => [n, gl.getUniformLocation(prog, n)])) };
  }

  private attrib(prog: WebGLProgram, name: string, data: Float32Array, size: number, stride: number, offset: number) {
    const gl = this.gl;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
  }

  private vao(prog: WebGLProgram, attrs: { name: string; data: Float32Array; size: number }[]): WebGLVertexArrayObject {
    const gl = this.gl;
    const v = gl.createVertexArray()!;
    gl.bindVertexArray(v);
    for (const a of attrs) this.attrib(prog, a.name, a.data, a.size, 0, 0);
    gl.bindVertexArray(null);
    return v;
  }

  /** A picture's texture: uploaded the first time it is drawn (premultiplied, with mipmaps), kept while it is drawn. */
  private texture(src: Source, repeat: boolean): WebGLTexture {
    const gl = this.gl;
    let t = this.textures.get(src);
    const [w, h] = src instanceof HTMLImageElement ? [src.naturalWidth, src.naturalHeight] : [src.width, src.height];
    if (t && (t.w !== w || t.h !== h)) {
      gl.deleteTexture(t.tex);
      this.textures.delete(src);
      t = undefined;
    }
    if (!t) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t = { tex, used: this.frame, w, h };
      this.textures.set(src, t);
    }
    t.used = this.frame;
    return t.tex;
  }

  begin(w: number, h: number) {
    const gl = this.gl;
    [this.w, this.h] = [w, h];
    this.frame++;
    const [W, H] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    if (this.fboSize[0] !== W || this.fboSize[1] !== H) {
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0);
      this.fboSize = [W, H];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  end(opacity: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const [r, g, b] = this.page;
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.turned = null; // (what is on the framebuffer is turned already)
    // the layers over the page, at the background's strength (the framebuffer's rows run bottom up)
    this.drawTex(this.fboTex, [0, 0, this.w, this.h], [0, this.h, this.w, -this.h], { alpha: Math.min(1, Math.max(0, opacity)) });
    // pictures not drawn for a while: let go
    for (const [src, t] of this.textures)
      if (this.frame - t.used > 240) {
        gl.deleteTexture(t.tex);
        this.textures.delete(src);
      }
  }

  /** Nothing to draw: just the page. */
  clearPage() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const [r, g, b] = this.page;
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** The screen a turned frame is drawn for (w × h px, turned by `turn` rad clockwise); null: drawn straight on it. */
  private turned: { turn: number; w: number; h: number } | null = null;

  /** Draw the next frames turned on a screen of their own size (`begin` is then given the area that covers it), or (null) straight. */
  setTurn(t: { turn: number; w: number; h: number } | null) {
    this.turned = t;
  }

  /** Give a program the area drawn on and its turn. */
  private placing(u: Program['u']) {
    const t = this.turned;
    this.gl.uniform2f(u.u_screen, this.w, this.h);
    this.gl.uniform4f(u.u_turn, t ? Math.cos(t.turn) : 1, t ? Math.sin(t.turn) : 0, t?.w ?? this.w, t?.h ?? this.h);
  }

  private drawTex(tex: WebGLTexture, rect: number[], map: number[], o: { alpha?: number; below?: RGBA | null; above?: RGBA | null; light?: Light | null; glow?: WebGLTexture | null; glowAmount?: number }) {
    const gl = this.gl;
    const p = this.tex;
    gl.useProgram(p.prog);
    gl.bindVertexArray(this.quad);
    this.placing(p.u);
    gl.uniform4fv(p.u.u_rect, rect);
    gl.uniform4fv(p.u.u_map, map);
    const pre = (c?: RGBA | null) => (c ? [(c[0] / 255) * c[3], (c[1] / 255) * c[3], (c[2] / 255) * c[3], c[3]] : [0, 0, 0, 0]);
    gl.uniform4fv(p.u.u_below, pre(o.below));
    gl.uniform4fv(p.u.u_above, pre(o.above));
    gl.uniform1f(p.u.u_alpha, o.alpha ?? 1);
    gl.uniform1fv(p.u.u_tint, TINTS.map((t) => (o.light ? t.most * o.light[t.key] : 0)));
    gl.uniform3fv(p.u.u_tintColor, TINTS.flatMap((t) => [t.color[0] / 255, t.color[1] / 255, t.color[2] / 255]));
    gl.uniform1f(p.u.u_glow, o.glow ? (o.glowAmount ?? 0) : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, o.glow ?? this.blank);
    gl.uniform1i(p.u.u_glowTex, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  fill(c: RGBA | [number, RGBA][], alpha = 1) {
    // as shapes: a quad (or a band per pair of stops), colours at its corners
    this.shapes((b) => {
      const B = b as ShapeBatch & { quad(y0: number, y1: number, c0: RGBA, c1: RGBA): void };
      if (typeof c[0] === 'number') {
        const col = [...(c as RGBA)] as RGBA;
        col[3] *= alpha;
        B.quad(0, this.h, col, col);
      } else {
        const stops = c as [number, RGBA][];
        const at = (i: number) => [stops[i][0] * this.h, [stops[i][1][0], stops[i][1][1], stops[i][1][2], stops[i][1][3] * alpha] as RGBA] as const;
        if (stops[0][0] > 0) B.quad(0, at(0)[0], at(0)[1], at(0)[1]);
        for (let i = 0; i + 1 < stops.length; i++) B.quad(at(i)[0], at(i + 1)[0], at(i)[1], at(i + 1)[1]);
        const last = at(stops.length - 1);
        if (last[0] < this.h) B.quad(last[0], this.h, last[1], last[1]);
      }
    });
  }

  tile(src: Source, x0: number, y: number, tw: number, th: number, o: TileOpts = {}) {
    if (!(tw > 0 && th > 0)) return;
    // only the rows it covers: from the top (a ceiling) or its tile's top, to the bottom (ground) or its tile's foot
    const top = o.above ? 0 : Math.max(0, y);
    const bottom = o.below ? this.h : Math.min(this.h, y + th);
    if (bottom <= top) return;
    const glow = o.glow && o.glow.amount > 0.004 ? this.texture(o.glow.src, true) : null;
    this.drawTex(this.texture(src, true), [0, top, this.w, bottom - top], [x0, y, tw, th], { alpha: o.alpha, below: o.below, above: o.above, light: o.light, glow, glowAmount: o.glow?.amount });
  }

  screen(src: Source, o: { alpha?: number; light?: Light | null } = {}) {
    this.drawTex(this.texture(src, false), [0, 0, this.w, this.h], [0, 0, this.w, this.h], o);
  }

  image(src: Source, x: number, y: number, w: number, h: number, o: { light?: Light | null } = {}) {
    if (!(w > 0 && h > 0)) return;
    this.drawTex(this.texture(src, false), [x, y, w, h], [x, y, w, h], o);
  }

  // ---- shapes: triangles gathered into one buffer, drawn at once ----
  private push(x: number, y: number, c: RGBA) {
    if (this.nv * 6 + 6 > this.verts.length) {
      const bigger = new Float32Array(this.verts.length * 2);
      bigger.set(this.verts);
      this.verts = bigger;
    }
    const v = this.verts;
    const i = this.nv++ * 6;
    v[i] = x;
    v[i + 1] = y;
    v[i + 2] = c[0] / 255;
    v[i + 3] = c[1] / 255;
    v[i + 4] = c[2] / 255;
    v[i + 5] = c[3];
  }
  private tri(ax: number, ay: number, ca: RGBA, bx: number, by: number, cb: RGBA, cx: number, cy: number, cc: RGBA) {
    this.push(ax, ay, ca);
    this.push(bx, by, cb);
    this.push(cx, cy, cc);
  }

  shapes(draw: (b: ShapeBatch) => void) {
    this.nv = 0;
    const self = this;
    // (no arrays made per segment or per colour: this runs every frame, and its garbage made the
    // collector pause the page; colours go through two scratch arrays, which push copies at once)
    const fadeA = this.scratchA;
    const fadeB = this.scratchB;
    const clear = (c: RGBA, out: RGBA): RGBA => ((out[0] = c[0]), (out[1] = c[1]), (out[2] = c[2]), (out[3] = 0), out);
    const ring = (x: number, y: number, r0: number, r1: number, c0: RGBA, c1: RGBA) => {
      const n = Math.max(16, Math.min(96, Math.ceil(r1 * 0.6)));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const b = ((i + 1) / n) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const cb = Math.cos(b);
        const sb = Math.sin(b);
        if (r0 <= 0) self.tri(x, y, c0, x + ca * r1, y + sa * r1, c1, x + cb * r1, y + sb * r1, c1);
        else {
          self.tri(x + ca * r0, y + sa * r0, c0, x + ca * r1, y + sa * r1, c1, x + cb * r1, y + sb * r1, c1);
          self.tri(x + ca * r0, y + sa * r0, c0, x + cb * r1, y + sb * r1, c1, x + cb * r0, y + sb * r0, c0);
        }
      }
    };
    const batch: ShapeBatch & { quad(y0: number, y1: number, c0: RGBA, c1: RGBA): void } = {
      disc(x, y, r, c) {
        // its edge softened by a pixel
        ring(x, y, 0, Math.max(0.1, r - 0.5), c, c);
        ring(x, y, Math.max(0.1, r - 0.5), r + 0.5, c, clear(c, fadeA));
      },
      glow(x, y, r0, r1, c) {
        if (r0 > 0) ring(x, y, 0, r0, c, c);
        ring(x, y, r0, r1, c, clear(c, fadeA));
      },
      line(pts, width, c, c1) {
        if (pts.length < 2) return;
        let total = 0;
        for (let i = 1; i < pts.length; i++) {
          const dx = pts[i][0] - pts[i - 1][0];
          const dy = pts[i][1] - pts[i - 1][1];
          total += Math.sqrt(dx * dx + dy * dy);
        }
        // the colour u of the way along, faded for a thin line, into `out`
        const at = (u: number, out: RGBA): RGBA => {
          if (c1) for (let k = 0; k < 4; k++) out[k] = c[k] + (c1[k] - c[k]) * u;
          else for (let k = 0; k < 4; k++) out[k] = c[k];
          out[3] *= fade;
          return out;
        };
        // a thin line drawn a pixel wide, fainter, so it stays smooth
        const w = Math.max(1, width);
        const fade = Math.min(1, width);
        const hw = w / 2;
        let u = 0;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const L = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
          if (L < 1e-6) continue;
          const nx = (-(b[1] - a[1]) / L) * hw;
          const ny = ((b[0] - a[0]) / L) * hw;
          const ca = at(total ? u / total : 0, fadeA);
          const cb = at(total ? (u + L) / total : 1, fadeB);
          self.tri(a[0] + nx, a[1] + ny, ca, b[0] + nx, b[1] + ny, cb, b[0] - nx, b[1] - ny, cb);
          self.tri(a[0] + nx, a[1] + ny, ca, b[0] - nx, b[1] - ny, cb, a[0] - nx, a[1] - ny, ca);
          // a round joint where a thick line turns
          if (w > 2.5 && i < pts.length - 1) ring(b[0], b[1], 0, hw, cb, cb);
          u += L;
        }
      },
      quad(y0, y1, c0, c1) {
        self.tri(0, y0, c0, self.w, y0, c0, self.w, y1, c1);
        self.tri(0, y0, c0, self.w, y1, c1, 0, y1, c1);
      },
    };
    draw(batch);
    if (!this.nv) return;
    const gl = this.gl;
    gl.useProgram(this.shape.prog);
    this.placing(this.shape.u);
    gl.bindVertexArray(this.shapeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.subarray(0, this.nv * 6), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, this.nv);
  }

  fall(f: FallParams) {
    const n = Math.min(MAX_DROPS, Math.max(0, Math.round(f.count)));
    if (!n) return;
    const gl = this.gl;
    const p = this.fallP;
    gl.useProgram(p.prog);
    gl.bindVertexArray(this.fallVao);
    const u = p.u;
    gl.uniform1i(u.u_kind, f.kind === 'rain' ? 0 : f.kind === 'hail' ? 1 : 2);
    this.placing(u);
    gl.uniform2f(u.u_wh, f.W, f.H);
    gl.uniform2f(u.u_shift, f.shiftX, f.shiftY);
    gl.uniform2f(u.u_fall, f.fx, f.fy);
    gl.uniform2f(u.u_off, f.ox, f.oy);
    // (each layer its own drops: the same random numbers, shifted by its seed)
    const s = f.seed * 0.618034;
    gl.uniform4f(u.u_shuffle, s % 1, (s * 1.7) % 1, (s * 2.3) % 1, (s * 3.1) % 1);
    for (const k of ['kMin', 'kSpan', 'len', 'slant', 'lw', 'r', 'rA', 'rB', 'amp', 'fb', 'fs', 't'] as const) gl.uniform1f(u[`u_${k}`], f[k]);
    gl.uniform4f(u.u_col, f.color[0] / 255, f.color[1] / 255, f.color[2] / 255, f.color[3]);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, n);
  }
}
