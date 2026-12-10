/**
 * WebGL2 view of a pixel document.
 *
 * One texture holds the flattened image; only changed rectangles are re-uploaded.
 * Checkerboard, pixel grid, mirror guides and the brush outline are all drawn in
 * the fragment shader, so a frame is a single triangle and costs the same at any zoom.
 * Frames are rendered on demand, never in an idle loop.
 */
import type { DirtyRect, PixelDoc } from "./engine";

const VERT = `#version 300 es
void main() {
  // Full-screen triangle from the vertex id alone.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDocSize;
uniform vec2 uOffset;  // document origin, device px from the top-left
uniform float uZoom;   // device px per document px
uniform float uViewH;
uniform float uDpr;
uniform float uGrid;
uniform vec2 uMirror;
uniform vec4 uCursor;  // x, y, w, h in document px; w <= 0 hides it
uniform vec3 uCheckA;
uniform vec3 uCheckB;
uniform vec3 uLine;
uniform vec3 uAccent;
out vec4 o;

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uViewH - gl_FragCoord.y);
  vec2 p = (frag - uOffset) / uZoom;

  if (p.x < 0.0 || p.y < 0.0 || p.x >= uDocSize.x || p.y >= uDocSize.y) {
    // One-pixel frame around the canvas; everything else stays transparent.
    vec2 d = max(-p, p - uDocSize) * uZoom;
    float a = max(d.x, d.y) <= uDpr ? 0.35 : 0.0;
    o = vec4(uLine * a, a);
    return;
  }

  vec2 cell = floor((frag - uOffset) / (8.0 * uDpr));
  vec3 c = mod(cell.x + cell.y, 2.0) < 1.0 ? uCheckA : uCheckB;
  vec4 t = texelFetch(uTex, ivec2(p), 0);
  c = mix(c, t.rgb, t.a);

  if (uGrid > 0.5 && uZoom >= 8.0 * uDpr) {
    vec2 f = fract(p) * uZoom;
    if (f.x < uDpr || f.y < uDpr) c = mix(c, uLine, 0.16);
  }

  vec2 mid = abs(p - uDocSize * 0.5) * uZoom;
  if ((uMirror.x > 0.5 && mid.x < uDpr) || (uMirror.y > 0.5 && mid.y < uDpr)) c = mix(c, uAccent, 0.85);

  if (uCursor.z > 0.0) {
    vec2 a = (p - uCursor.xy) * uZoom;
    vec2 b = (uCursor.xy + uCursor.zw - p) * uZoom;
    if (a.x >= 0.0 && a.y >= 0.0 && b.x > 0.0 && b.y > 0.0 && min(min(a.x, a.y), min(b.x, b.y)) < uDpr) {
      c = dot(c, vec3(0.299, 0.587, 0.114)) > 0.5 ? vec3(0.0) : vec3(1.0);
    }
  }
  o = vec4(c, 1.0);
}`;

export const ZOOM_STEPS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64];

const UNIFORMS = [
  "uTex", "uDocSize", "uOffset", "uZoom", "uViewH", "uDpr", "uGrid", "uMirror", "uCursor",
  "uCheckA", "uCheckB", "uLine", "uAccent",
] as const;

export class CanvasRenderer {
  /** CSS px per document px. */
  zoom = 8;
  /** Document origin in CSS px from the canvas top-left. */
  ox = 0;
  oy = 0;
  grid = true;
  mirrorX = false;
  mirrorY = false;
  dark = true;
  cursor: { x: number; y: number; size: number } | null = null;

  private gl: WebGL2RenderingContext;
  private u = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private docW = 1;
  private docH = 1;
  private raf = 0;
  private disposed = false;
  private resources: { prog: WebGLProgram; tex: WebGLTexture; vao: WebGLVertexArrayObject };

  constructor(
    readonly canvas: HTMLCanvasElement,
    private onView: (zoom: number) => void = () => {},
  ) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link error");
    gl.useProgram(prog);
    for (const name of UNIFORMS) this.u[name] = gl.getUniformLocation(prog, name);

    const vao = gl.createVertexArray()!;
    const tex = gl.createTexture()!;
    this.resources = { prog, tex, vao };
    gl.bindVertexArray(vao);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.resize();
  }

  /** Whether the image on screen has this size. */
  hasSize(width: number, height: number) {
    return this.docW === width && this.docH === height;
  }

  /** Uploads the whole image and frames it. Call when a document is opened. */
  setDoc(doc: PixelDoc, width: number, height: number) {
    this.docW = width;
    this.docH = height;
    doc.flush();
    const gl = this.gl;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, doc.pixels(width, height));
    this.fit();
  }

  /** Flushes the engine and uploads just the pixels that changed. */
  sync(doc: PixelDoc) {
    const r: DirtyRect | null = doc.flush();
    if (!r) return;
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.docW);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, r.x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, r.y);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE, doc.pixels(this.docW, this.docH));
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    this.invalidate();
  }

  /** Matches the drawing buffer to the element size. */
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.invalidate();
  }

  /** Largest whole-number zoom that shows the entire canvas, centred. */
  fit() {
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    const max = Math.min((cw - 48) / this.docW, (ch - 48) / this.docH);
    const step = [...ZOOM_STEPS].reverse().find((z) => z <= max) ?? ZOOM_STEPS[0];
    this.setZoom(step, cw / 2, ch / 2, true);
  }

  /** Zooms keeping the document point under (cx, cy) fixed. */
  setZoom(zoom: number, cx: number, cy: number, center = false) {
    const z = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], zoom));
    if (center) {
      this.ox = Math.round(cx - (this.docW * z) / 2);
      this.oy = Math.round(cy - (this.docH * z) / 2);
    } else {
      this.ox = Math.round(cx - ((cx - this.ox) / this.zoom) * z);
      this.oy = Math.round(cy - ((cy - this.oy) / this.zoom) * z);
    }
    this.zoom = z;
    this.onView(z);
    this.invalidate();
  }

  /** Sets the zoom keeping the middle of the view in place (the 1–6 keys). */
  zoomTo(zoom: number) {
    this.setZoom(zoom, this.canvas.clientWidth / 2, this.canvas.clientHeight / 2);
  }

  zoomStep(direction: 1 | -1, cx = this.canvas.clientWidth / 2, cy = this.canvas.clientHeight / 2) {
    const next =
      direction > 0 ? ZOOM_STEPS.find((z) => z > this.zoom) : [...ZOOM_STEPS].reverse().find((z) => z < this.zoom);
    if (next) this.setZoom(next, cx, cy);
  }

  pan(dx: number, dy: number) {
    this.ox += dx;
    this.oy += dy;
    this.invalidate();
  }

  /** Canvas CSS coordinates → document pixel (may be outside the document). */
  toDoc(cx: number, cy: number): [number, number] {
    return [Math.floor((cx - this.ox) / this.zoom), Math.floor((cy - this.oy) / this.zoom)];
  }

  invalidate() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private draw() {
    const gl = this.gl;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.canvas;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const u = this.u;
    gl.uniform1i(u.uTex, 0);
    gl.uniform2f(u.uDocSize, this.docW, this.docH);
    gl.uniform2f(u.uOffset, this.ox * dpr, this.oy * dpr);
    gl.uniform1f(u.uZoom, this.zoom * dpr);
    gl.uniform1f(u.uViewH, height);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uGrid, this.grid ? 1 : 0);
    gl.uniform2f(u.uMirror, this.mirrorX ? 1 : 0, this.mirrorY ? 1 : 0);
    const c = this.cursor;
    if (c) gl.uniform4f(u.uCursor, c.x - Math.floor(c.size / 2), c.y - Math.floor(c.size / 2), c.size, c.size);
    else gl.uniform4f(u.uCursor, 0, 0, 0, 0);
    if (this.dark) {
      gl.uniform3f(u.uCheckA, 0.2, 0.21, 0.24);
      gl.uniform3f(u.uCheckB, 0.15, 0.16, 0.185);
      gl.uniform3f(u.uLine, 1, 1, 1);
    } else {
      gl.uniform3f(u.uCheckA, 1, 1, 1);
      gl.uniform3f(u.uCheckB, 0.86, 0.875, 0.9);
      gl.uniform3f(u.uLine, 0, 0, 0);
    }
    gl.uniform3f(u.uAccent, 0.18, 0.44, 0.93);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    // The context itself is left alive: a canvas hands out the same context again
    // (React re-runs effects in development), and a lost one cannot compile shaders.
    const { prog, tex, vao } = this.resources;
    this.gl.deleteProgram(prog);
    this.gl.deleteTexture(tex);
    this.gl.deleteVertexArray(vao);
  }
}
