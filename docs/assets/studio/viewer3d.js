// WebGL2 ray-casting volume renderer for up to 4 channels.
//
// Modes:
//  mip  ray-cast maximum intensity projection: the brightest voxel along each viewing ray, per channel
//  dvr  ray-cast emission-absorption volume rendering, front to back
//  iso  first crossing of an intensity level, shaded with the local gradient
//
// The box spans [-n/2, n/2] on each axis, n being the physical size normalised to 1.
// Texture x follows image x, texture y is flipped so image rows run down the screen,
// texture z is the Z plane index.

import { cameraMatrices } from './volume.js?v=7b6f2785dd';

const VERT = `#version 300 es
in vec2 pos; out vec2 ndc;
void main() { ndc = pos; gl_Position = vec4(pos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 ndc; out vec4 frag;
uniform mat4 invViewProj; uniform vec3 boxN; uniform vec3 cropLo; uniform vec3 cropHi;
uniform sampler3D vol0; uniform sampler3D vol1; uniform sampler3D vol2; uniform sampler3D vol3;
uniform int nch; uniform vec3 color[4]; uniform float gain[4]; uniform float opacity[4]; uniform int visible[4];
uniform int mode; uniform int steps; uniform float iso; uniform vec3 bg; uniform vec3 texel;

float sampleCh(int c, vec3 t) {
  if (c == 0) return texture(vol0, t).r; if (c == 1) return texture(vol1, t).r;
  if (c == 2) return texture(vol2, t).r; return texture(vol3, t).r;
}
vec3 toTex(vec3 p) { vec3 t = p / boxN + 0.5; t.y = 1.0 - t.y; return t; }

void main() {
  vec4 a = invViewProj * vec4(ndc, -1.0, 1.0), b = invViewProj * vec4(ndc, 1.0, 1.0);
  vec3 ro = a.xyz / a.w, rd = normalize(b.xyz / b.w - ro);
  // Crop box in world units. cropLo/Hi are fractions 0..1 of each axis in texture space.
  vec3 lo = (vec3(cropLo.x, 1.0 - cropHi.y, cropLo.z) - 0.5) * boxN, hi = (vec3(cropHi.x, 1.0 - cropLo.y, cropHi.z) - 0.5) * boxN;
  vec3 inv = 1.0 / rd, t0 = (lo - ro) * inv, t1 = (hi - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z), tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf <= max(tn, 0.0)) { frag = vec4(bg, 1.0); return; }
  tn = max(tn, 0.0);
  float dt = (tf - tn) / float(steps);
  float stepRef = 1.732 / float(steps); // opacity correction keeps DVR independent of the step count
  vec3 acc = vec3(0.0); float alpha = 0.0; float mx[4] = float[4](0.0, 0.0, 0.0, 0.0);
  for (int i = 0; i < 2048; i++) {
    if (i >= steps) break;
    vec3 p = ro + rd * (tn + (float(i) + 0.5) * dt), t = toTex(p);
    if (mode == 0) {
      for (int c = 0; c < 4; c++) { if (c >= nch || visible[c] == 0) continue; mx[c] = max(mx[c], sampleCh(c, t)); }
    } else if (mode == 1) {
      vec3 col = vec3(0.0); float aSum = 0.0;
      for (int c = 0; c < 4; c++) {
        if (c >= nch || visible[c] == 0) continue;
        float v = clamp(sampleCh(c, t) * gain[c], 0.0, 1.0);
        float ac = 1.0 - pow(1.0 - clamp(v * opacity[c], 0.0, 0.999), dt / stepRef);
        col += color[c] * v * ac; aSum += ac;
      }
      aSum = min(aSum, 1.0);
      acc += (1.0 - alpha) * col; alpha += (1.0 - alpha) * aSum;
      if (alpha > 0.995) break;
    } else {
      for (int c = 0; c < 4; c++) {
        if (c >= nch || visible[c] == 0) continue;
        if (sampleCh(c, t) * gain[c] >= iso) {
          vec3 g = vec3(sampleCh(c, t + vec3(texel.x, 0, 0)) - sampleCh(c, t - vec3(texel.x, 0, 0)),
                        -(sampleCh(c, t + vec3(0, texel.y, 0)) - sampleCh(c, t - vec3(0, texel.y, 0))),
                        sampleCh(c, t + vec3(0, 0, texel.z)) - sampleCh(c, t - vec3(0, 0, texel.z)));
          vec3 n = length(g) > 1e-6 ? -normalize(g) : -rd;
          float lambert = 0.25 + 0.75 * abs(dot(n, -rd));
          frag = vec4(mix(bg, color[c] * lambert, opacity[c]), 1.0); return;
        }
      }
    }
  }
  if (mode == 0) {
    vec3 col = vec3(0.0);
    for (int c = 0; c < 4; c++) { if (c >= nch || visible[c] == 0) continue; col += color[c] * clamp(mx[c] * gain[c], 0.0, 1.0) * opacity[c]; }
    frag = vec4(min(bg + col, vec3(1.0)), 1.0);
  } else if (mode == 1) frag = vec4(acc + (1.0 - alpha) * bg, 1.0);
  else frag = vec4(bg, 1.0);
}`;

export const RENDER_MODES = {
  mip: { id: 0, label: 'Maximum intensity projection (ray cast)', help: 'Shows the brightest voxel along each viewing ray through the volume. Good for spots and fine bright structures. Depth order is not shown, so rotate to judge it.' },
  dvr: { id: 1, label: 'Volume rendering (emission and absorption)', help: 'Each voxel emits its channel colour and absorbs light in proportion to its brightness and the channel opacity, front to back. Shows depth and occlusion.' },
  iso: { id: 2, label: 'Isosurface', help: 'Draws the first surface where a channel reaches the chosen level, shaded by the local gradient. Good for nuclei and other solid objects.' },
};

export class VolumeRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, premultipliedAlpha: false });
    if (!gl) throw new Error('This browser does not support WebGL 2, which the 3-D view needs. Use a current Chrome, Edge, Firefox or Safari.');
    this.gl = gl; this.canvas = canvas; this.textures = []; this.dims = [1, 1, 1]; this.lost = false;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; this.onLost?.(); });
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.prog = p; gl.useProgram(p);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'pos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = n => gl.getUniformLocation(p, n);
    this.max3d = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE);
  }

  // channels: [{ data: Uint8Array, dims: [W, H, D] }]
  setVolume(channels) {
    const gl = this.gl;
    this.textures.forEach(t => gl.deleteTexture(t)); this.textures = [];
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    channels.slice(0, 4).forEach((ch, i) => {
      const [W, H, D] = ch.dims;
      if (Math.max(W, H, D) > this.max3d) throw new Error(`The volume (${W} x ${H} x ${D}) exceeds this GPU's 3-D texture limit of ${this.max3d}.`);
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, W, H, D, 0, gl.RED, gl.UNSIGNED_BYTE, ch.data);
      const err = gl.getError();
      if (err === gl.OUT_OF_MEMORY) throw new Error('The GPU ran out of memory for this volume. Crop it, or show fewer channels.');
      this.textures.push(t); this.dims = ch.dims;
    });
  }

  // Nearest-neighbour sampling makes the MIP exactly comparable with a CPU projection.
  setFilter(linear) {
    const gl = this.gl;
    this.textures.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_3D, t); const f = linear ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, f); });
  }

  render({ camera, boxNorm, mode = 'mip', channels = [], crop = { lo: [0, 0, 0], hi: [1, 1, 1] }, background = [0, 0, 0], iso = 0.4, steps = 256, width, height }) {
    const gl = this.gl; if (this.lost) return;
    if (width && height && (this.canvas.width !== width || this.canvas.height !== height)) { this.canvas.width = width; this.canvas.height = height; }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const m = cameraMatrices(camera, this.canvas.width / this.canvas.height);
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u('invViewProj'), false, m.invViewProj);
    gl.uniform3fv(this.u('boxN'), boxNorm); gl.uniform3fv(this.u('cropLo'), crop.lo); gl.uniform3fv(this.u('cropHi'), crop.hi);
    gl.uniform3fv(this.u('texel'), this.dims.map(d => 1 / d));
    for (let i = 0; i < 4; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_3D, this.textures[Math.min(i, this.textures.length - 1)] || null); gl.uniform1i(this.u(`vol${i}`), i); }
    const ch = i => channels[i] || { visible: false, color: [0, 0, 0], gain: 1, opacity: 1 };
    gl.uniform1i(this.u('nch'), Math.min(4, this.textures.length));
    gl.uniform3fv(this.u('color'), [0, 1, 2, 3].flatMap(i => ch(i).color));
    gl.uniform1fv(this.u('gain'), [0, 1, 2, 3].map(i => ch(i).gain ?? 1));
    gl.uniform1fv(this.u('opacity'), [0, 1, 2, 3].map(i => ch(i).opacity ?? 1));
    gl.uniform1iv(this.u('visible'), [0, 1, 2, 3].map(i => ch(i).visible ? 1 : 0));
    gl.uniform1i(this.u('mode'), RENDER_MODES[mode].id); gl.uniform1i(this.u('steps'), Math.max(8, Math.min(2048, Math.round(steps))));
    gl.uniform1f(this.u('iso'), iso); gl.uniform3fv(this.u('bg'), background);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return m;
  }

  readPixels() {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height, out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return { data: out, width: w, height: h }; // rows bottom to top, as WebGL returns them
  }

  dispose() { this.textures.forEach(t => this.gl.deleteTexture(t)); this.textures = []; }
}
