// 3-D view, animation and recording panel for Image Studio.

import { VolumeRenderer, RENDER_MODES } from './viewer3d.js?v=723e263f72';
import { downsampleFactors, channelTexture, boxExtent, orthoSlice, defaultCamera, cameraMatrices, lerpCamera, niceLength, VOLUME_LIMITS } from './volume.js?v=7b6f2785dd';
import { hexToRgb, mapValue } from './display.js?v=62d025bec9';
import { encodeGif } from './gif.js?v=73ec4b2162';
import { SOFTWARE, plural } from './stack.js?v=80ede77285';

const html = String.raw;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIDEO_TYPES = [['video/mp4;codecs=avc1', 'MP4 (H.264)', 'mp4'], ['video/webm;codecs=vp9', 'WebM (VP9)', 'webm'], ['video/webm;codecs=vp8', 'WebM (VP8)', 'webm'], ['video/webm', 'WebM', 'webm']];

export function mount(studio, root) {
  const st = {
    renderer: null, glCanvas: null, built: null, cam: defaultCamera(), mode: 'mip', steps: 256, iso: 0.35, bg: '#000000', crop: { lo: [0, 0, 0], hi: [1, 1, 1] },
    channels: [], scaleBar: true, axes: true, t: 0, dirty: true, anim: null, keyframes: [], rec: null, gifFrames: null, lastBlob: null,
    // Internal render scale while moving. Slow graphics drop it so the page stays responsive.
    scale: 1, wasMoving: false,
  };
  const q = s => root.querySelector(s);
  const videoTypes = typeof MediaRecorder === 'undefined' ? [] : VIDEO_TYPES.filter(([t]) => MediaRecorder.isTypeSupported(t));

  root.innerHTML = html`
    <p class="ws-muted">Renders the Z-stack as a volume on your graphics card. Rotate, zoom, crop, look at orthogonal slices, animate and record. Everything stays in this tab.</p>
    <div id="v3Empty" class="st-note">Open an image first.</div>
    <div id="v3Need" class="st-note" hidden></div>
    <div id="v3Body" hidden>
      <div class="st-row">
        <button class="ws-btn small" type="button" id="v3Build">Build 3-D view</button>
        <span class="ws-muted" id="v3Info"></span>
      </div>
      <div id="v3Main" hidden>
        <div class="v3-wrap"><canvas id="v3View" width="800" height="560" tabindex="0" aria-label="3-D view. Drag to rotate, shift-drag or right-drag to pan, scroll to zoom."></canvas></div>
        <p class="ws-fine" id="v3Label"></p>
        <div class="st-ops">
          <div class="st-op">
            <h3>Rendering</h3>
            <div class="st-row"><label>Mode <select id="v3Mode">${Object.entries(RENDER_MODES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label></div>
            <p class="ws-muted" id="v3ModeHelp"></p>
            <div class="st-row">
              <label>Projection <select id="v3Proj"><option value="perspective">Perspective</option><option value="orthographic">Orthographic (true scale)</option></select></label>
              <label>Quality <select id="v3Steps"><option value="128">Fast</option><option value="256" selected>Standard</option><option value="512">Fine</option><option value="1024">Very fine</option></select></label>
            </div>
            <div class="st-row" id="v3IsoRow" hidden><label>Surface level <input id="v3Iso" type="range" min="0.02" max="0.98" step="0.01" value="0.35"></label></div>
            <div class="st-row">
              <label>Background <input id="v3Bg" type="color" value="#000000"></label>
              <label><input type="checkbox" id="v3Bar" checked> Scale bar</label>
              <label><input type="checkbox" id="v3Axes" checked> Axes</label>
            </div>
            <div class="st-row">
              <button class="ws-btn ghost small" type="button" data-view="xy">Top (XY)</button>
              <button class="ws-btn ghost small" type="button" data-view="xz">Front (XZ)</button>
              <button class="ws-btn ghost small" type="button" data-view="yz">Side (YZ)</button>
              <button class="ws-btn ghost small" type="button" id="v3Reset">Reset camera</button>
            </div>
            <div class="st-row" id="v3TRow" hidden><label>Time point <input id="v3T" type="range" min="0" value="0"></label><output id="v3TOut"></output></div>
          </div>
          <div class="st-op">
            <h3>Channels</h3>
            <div id="v3Channels"></div>
            <button class="ws-btn ghost small" type="button" id="v3Refresh">Use current channel display ranges</button>
          </div>
          <div class="st-op">
            <h3>Crop</h3>
            <div id="v3Crop"></div>
            <button class="ws-btn ghost small" type="button" id="v3CropReset">Show whole volume</button>
          </div>
        </div>

        <h3>Orthogonal slices</h3>
        <p class="ws-muted">Slices through the original data at full resolution, with the channel display settings.</p>
        <div class="v3-ortho">
          <figure><canvas id="v3XY"></canvas><figcaption>XY at Z <input id="v3Z" type="range" min="0" value="0"> <output id="v3ZOut"></output></figcaption></figure>
          <figure><canvas id="v3XZ"></canvas><figcaption>XZ at Y <input id="v3Y" type="range" min="0" value="0"> <output id="v3YOut"></output></figcaption></figure>
          <figure><canvas id="v3YZ"></canvas><figcaption>YZ at X <input id="v3X" type="range" min="0" value="0"> <output id="v3XOut"></output></figcaption></figure>
        </div>

        <div class="st-ops">
          <div class="st-op">
            <h3>Animation</h3>
            <div class="st-row">
              <label>Rotate about <select id="anAxis"><option value="yaw">Y (turntable)</option><option value="pitch">X (tumble)</option><option value="roll">Z (spin in plane)</option></select></label>
              <label>Speed (degrees per second) <input id="anSpeed" type="number" min="1" max="360" value="30"></label>
              <button class="ws-btn ghost small" type="button" id="anRotate">Rotate</button>
            </div>
            <div class="st-row">
              <label>Z sweep slab (planes) <input id="anSlab" type="number" min="1" value="3"></label>
              <label>Seconds <input id="anSweepS" type="number" min="1" max="120" value="6"></label>
              <button class="ws-btn ghost small" type="button" id="anSweep">Play through Z</button>
              <button class="ws-btn ghost small" type="button" id="anTime" hidden>Play time series</button>
            </div>
            <div class="st-row">
              <button class="ws-btn ghost small" type="button" id="anKey">Add keyframe</button>
              <label>Seconds between keyframes <input id="anKeyS" type="number" min="0.5" max="60" step="0.5" value="3"></label>
              <button class="ws-btn ghost small" type="button" id="anPlayKeys" disabled>Play keyframes</button>
              <button class="ws-btn ghost small" type="button" id="anClearKeys" disabled>Clear keyframes</button>
            </div>
            <p class="ws-muted" id="anKeyInfo">Keyframes store the camera, crop and each channel's visibility, intensity and opacity. Playing them moves smoothly between them, so zoom, turns and channel fades can be combined.</p>
            <div class="st-row"><button class="ws-btn small" type="button" id="anStop" disabled>Stop animation</button></div>
          </div>
          <div class="st-op">
            <h3>Recording</h3>
            <div class="st-row">
              <label>Format <select id="recFmt">${videoTypes.map(([t, l]) => `<option value="${t}">${l}</option>`).join('')}<option value="gif">GIF (short previews, 256 colours)</option></select></label>
              <label>Size <select id="recSize"><option value="view">As shown</option><option value="1280x720">1280 x 720</option><option value="1920x1080">1920 x 1080</option></select></label>
              <label>Frames per second <select id="recFps"><option>24</option><option selected>30</option></select></label>
            </div>
            <div class="st-row">
              <button class="ws-btn small" type="button" id="recStart">Start recording</button>
              <button class="ws-btn ghost small" type="button" id="recPause" disabled>Pause</button>
              <button class="ws-btn ghost small" type="button" id="recStop" disabled>Stop</button>
              <span class="ws-muted" id="recState" aria-live="polite"></span>
            </div>
            <div class="st-row"><label><input type="checkbox" id="recAuto" checked> Stop recording when an animation ends (Z sweep, time series or keyframes)</label></div>
            <p class="ws-muted" id="recNote"></p>
            <div id="recResult" hidden>
              <video id="recVideo" controls playsinline></video><img id="recGif" alt="Recorded GIF" hidden>
              <div class="st-row">
                <button class="ws-btn small" type="button" id="recSave">Download recording</button>
                <button class="ws-btn ghost small" type="button" id="recMeta">Recording details (JSON)</button>
              </div>
            </div>
            <div class="st-row">
              <label>Screenshot scale <select id="shotScale"><option value="1">1x</option><option value="2" selected>2x</option><option value="4">4x</option></select></label>
              <button class="ws-btn ghost small" type="button" id="shotPng">Screenshot PNG</button>
            </div>
            <div class="st-row">
              <button class="ws-btn ghost small" type="button" id="camSave">Save camera and view (JSON)</button>
              <label class="ws-btn ghost small st-file">Load camera and view <input id="camLoad" type="file" accept=".json,application/json"></label>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  q('#recNote').textContent = videoTypes.length
    ? `This browser records ${videoTypes.map(v => v[1]).join(', ')}. Recording captures the 3-D view with its scale bar and axes. Pause and resume work in video formats.`
    : 'This browser cannot record video, so only GIF and screenshots are available.';

  const view = () => q('#v3View');

  // ---------- building the volume ----------
  function build() {
    const s = studio.stack; if (!s || s.sizeZ < 2) return;
    const visible = s.channels.map((_, c) => c).filter(c => studio.display[c]?.visible !== false).slice(0, VOLUME_LIMITS.maxChannels);
    if (!visible.length) { studio.message('Show at least one channel in the channel cards to build the 3-D view.', 'error'); return; }
    try {
      if (!st.renderer) {
        st.glCanvas = document.createElement('canvas');
        st.renderer = new VolumeRenderer(st.glCanvas);
        st.renderer.onLost = () => { studio.message('The graphics card reset the 3-D view, often from running out of memory. Crop the volume or show fewer channels, then build it again.', 'error'); st.built = null; q('#v3Main').hidden = true; };
      }
      const ext0 = boxExtent(s);
      const { factors, dims } = downsampleFactors(s.width, s.height, s.sizeZ, { maxDim: st.renderer.max3d, spacing: ext0.voxel });
      st.t = Math.min(studio.t, s.sizeT - 1);
      const t0 = performance.now();
      const textures = visible.map(c => channelTexture(s, c, st.t, studio.display[c], factors));
      st.renderer.setVolume(textures);
      const ext = boxExtent(s, factors);
      st.built = { stack: s, channels: visible, factors, dims, ext, ms: performance.now() - t0, windows: visible.map(c => ({ ...studio.display[c] })) };
      st.channels = visible.map(c => ({ c, name: s.channels[c].name || `Channel ${c + 1}`, visible: true, color: studio.display[c]?.color || '#ffffff', gain: 1, opacity: 1 }));
      const down = factors.some(f => f > 1);
      q('#v3Info').textContent = `${s.width} × ${s.height} × ${s.sizeZ} voxels, ${plural(visible.length, 'channel')}${s.sizeT > 1 ? `, time point ${st.t + 1}` : ''}. ${down ? `Shown downsampled to ${dims.join(' x ')} (factors ${factors.join(', ')}) to fit the graphics card. Slices below use the full data.` : 'Shown at full resolution.'}${ext.zAssumed ? ' The file has no Z step, so voxels are drawn as cubes.' : ''}`;
      q('#v3Main').hidden = false; buildChannels(); buildCrop(); syncOrthoRanges(); fitCanvas(); updateLabel(); st.dirty = true; drawOrtho();
      q('#v3TRow').hidden = s.sizeT < 2; q('#anTime').hidden = s.sizeT < 2; q('#v3T').max = s.sizeT - 1; q('#v3T').value = st.t; q('#v3TOut').textContent = `${st.t + 1} of ${s.sizeT}`;
      studio.message(`3-D view ready in ${st.built.ms.toFixed(0)} ms.`);
    } catch (e) { studio.message(e.message, 'error'); }
  }

  function updateLabel() {
    const b = st.built; if (!b) return;
    q('#v3Label').textContent = `${RENDER_MODES[st.mode].label} through ${b.stack.sizeZ} Z planes. ${st.cam.projection === 'orthographic' ? 'Orthographic projection: sizes are true at every depth.' : 'Perspective projection: near parts look larger, so the scale bar is hidden.'}`;
  }

  function fitCanvas() {
    const c = view(), w = Math.max(320, Math.min(1200, c.parentElement.clientWidth || 800)), h = Math.round(w * 0.66);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; st.dirty = true; }
  }

  // ---------- drawing ----------
  function renderTo(target, width, height, scale = 1) {
    const b = st.built, rw = Math.max(64, Math.round(width * scale)), rh = Math.max(48, Math.round(height * scale));
    st.renderer.render({
      camera: st.cam, boxNorm: b.ext.norm, mode: st.mode, steps: st.steps, iso: st.iso, crop: st.crop, background: hexToRgb(st.bg).map(v => v / 255), width: rw, height: rh,
      channels: st.channels.map(ch => ({ visible: ch.visible && ch.opacity > 0, color: hexToRgb(ch.color).map(v => v / 255), gain: ch.gain, opacity: ch.opacity })),
    });
    const ctx = target.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(st.glCanvas, 0, 0, rw, rh, 0, 0, width, height);
    drawOverlay(ctx, width, height);
  }

  function drawOverlay(ctx, W, H) {
    const b = st.built, unit = b.ext.unit, scale = Math.max(1, W / 800);
    const m = cameraMatrices(st.cam, W / H);
    if (st.axes) {
      const o = [56 * scale, H - 56 * scale], L = 34 * scale;
      // Image axes: X to the right, Y down the image rows, Z through the planes.
      const axes = [['X', [1, 0, 0], '#ff6b6b'], ['Y', [0, -1, 0], '#6bff8f'], ['Z', [0, 0, 1], '#6bb5ff']];
      ctx.save(); ctx.lineWidth = 2 * scale; ctx.font = `600 ${12 * scale}px Inter, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const [name, v, col] of axes) {
        const vx = m.view[0] * v[0] + m.view[4] * v[1] + m.view[8] * v[2], vy = m.view[1] * v[0] + m.view[5] * v[1] + m.view[9] * v[2];
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(...o); ctx.lineTo(o[0] + vx * L, o[1] - vy * L); ctx.stroke();
        ctx.fillText(name, o[0] + vx * (L + 10 * scale), o[1] - vy * (L + 10 * scale));
      }
      ctx.restore();
    }
    if (st.scaleBar && st.cam.projection === 'orthographic') {
      const half = st.cam.distance * Math.tan(st.cam.fov * Math.PI / 360);
      const worldPerPx = 2 * half / H, physPerWorld = Math.max(...b.ext.size);
      const len = niceLength(W * worldPerPx * physPerWorld), px = len / physPerWorld / worldPerPx;
      ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.6)';
      const x1 = W - 24 * scale, y = H - 24 * scale;
      ctx.fillRect(x1 - px, y - 4 * scale, px, 4 * scale);
      ctx.font = `600 ${13 * scale}px Inter, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.lineWidth = 3 * scale;
      const label = `${len} ${unit}`; ctx.strokeText(label, x1 - px / 2, y - 10 * scale); ctx.fillText(label, x1 - px / 2, y - 10 * scale);
      ctx.restore();
    }
  }

  function frame() {
    requestAnimationFrame(frame);
    // Wall-clock time: the requestAnimationFrame timestamp does not track real time in every browser.
    const now = performance.now();
    if (!st.built || q('#v3Main').hidden) return;
    if (st.anim) stepAnimation(now);
    const moving = !!(st.anim || st.rec || drag);
    if (!moving && st.wasMoving && st.scale < 1) st.dirty = true; // one full-resolution frame when motion stops
    st.wasMoving = moving;
    if (!st.dirty && !st.rec) return;
    st.dirty = false;
    const c = st.rec?.canvas || view(), scale = moving ? st.scale : 1, t0 = performance.now();
    renderTo(c, c.width, c.height, scale);
    if (moving) {
      const dt = performance.now() - t0;
      if (dt > 120) st.scale = Math.max(0.25, st.scale * 0.7); else if (dt < 40) st.scale = Math.min(1, st.scale * 1.2);
      if (st.rec) st.rec.meta.min_render_scale = Math.min(st.rec.meta.min_render_scale ?? 1, scale);
      q('#v3Label').dataset.scale = scale < 1 ? `Moving at ${Math.round(scale * 100)}% resolution to stay responsive.` : '';
    }
    if (st.rec && c !== view()) view().getContext('2d').drawImage(c, 0, 0, view().width, view().height);
    if (st.rec?.gif && !st.rec.paused && now - (st.rec.lastGif || 0) >= 1000 / st.rec.fps) {
      st.rec.lastGif = now;
      const g = st.rec.gifCanvas, gx = g.getContext('2d'); gx.drawImage(c, 0, 0, g.width, g.height);
      st.rec.gifFrames.push({ data: gx.getImageData(0, 0, g.width, g.height).data, width: g.width, height: g.height });
      q('#recState').textContent = `Recording GIF, ${st.rec.gifFrames.length} frames`;
      if (st.rec.gifFrames.length >= 600) stopRecording();
    }
  }
  requestAnimationFrame(frame);

  // ---------- channels and crop controls ----------
  function buildChannels() {
    q('#v3Channels').innerHTML = st.channels.map((ch, i) => `
      <div class="v3-ch" data-i="${i}">
        <label><input type="checkbox" data-k="visible" ${ch.visible ? 'checked' : ''}> ${esc(ch.name)}</label>
        <input type="color" data-k="color" value="${ch.color}" aria-label="${esc(ch.name)} colour">
        <label>Intensity <input type="range" data-k="gain" min="0.2" max="5" step="0.05" value="${ch.gain}"></label>
        <label>Opacity <input type="range" data-k="opacity" min="0" max="1" step="0.02" value="${ch.opacity}"></label>
      </div>`).join('');
    q('#v3Channels').querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => {
      const ch = st.channels[+inp.closest('.v3-ch').dataset.i], k = inp.dataset.k;
      ch[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'color' ? inp.value : +inp.value; st.dirty = true; drawOrtho();
    }));
  }
  function buildCrop() {
    const n = st.built.stack, axes = [['x', n.width], ['y', n.height], ['z', n.sizeZ]];
    q('#v3Crop').innerHTML = axes.map(([a, len], i) => `<div class="st-row v3-crop"><span>${a.toUpperCase()}</span>
      <label>from <input type="range" data-a="${i}" data-e="lo" min="0" max="${len - 1}" value="${Math.round(st.crop.lo[i] * len)}"></label>
      <label>to <input type="range" data-a="${i}" data-e="hi" min="1" max="${len}" value="${Math.round(st.crop.hi[i] * len)}"></label><output data-o="${i}"></output></div>`).join('');
    const out = () => axes.forEach(([, len], i) => { q(`[data-o="${i}"]`).textContent = `${Math.round(st.crop.lo[i] * len) + 1} to ${Math.round(st.crop.hi[i] * len)}`; });
    q('#v3Crop').querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => {
      const i = +inp.dataset.a, len = axes[i][1], v = +inp.value / len;
      if (inp.dataset.e === 'lo') st.crop.lo[i] = Math.min(v, st.crop.hi[i] - 1 / len); else st.crop.hi[i] = Math.max(v, st.crop.lo[i] + 1 / len);
      out(); st.dirty = true;
    }));
    out();
  }

  // ---------- orthogonal slices ----------
  function syncOrthoRanges() {
    const s = st.built.stack;
    [['#v3Z', s.sizeZ], ['#v3Y', s.height], ['#v3X', s.width]].forEach(([id, n]) => { const el = q(id); el.max = n - 1; if (+el.value > n - 1 || el.dataset.init !== '1') { el.value = Math.floor(n / 2); el.dataset.init = '1'; } });
  }
  function drawSlice(canvas, axis, index) {
    const s = st.built.stack, parts = st.channels.filter(ch => ch.visible).map(ch => ({ ch, sl: orthoSlice(s, ch.c, st.t, axis, index) }));
    if (!parts.length) return;
    const { width: w, height: h } = parts[0].sl;
    const ext = st.built.ext, sp = axis === 'xy' ? [ext.voxel[0], ext.voxel[1]] : axis === 'xz' ? [ext.voxel[0], ext.voxel[2]] : [ext.voxel[1], ext.voxel[2]];
    const f = st.built.factors, vy = sp[1] / (axis === 'xy' ? f[1] : f[2]), vx = sp[0] / (axis === 'yz' ? f[1] : f[0]);
    canvas.width = w; canvas.height = h;
    canvas.style.aspectRatio = `${w * vx} / ${h * vy}`; // true physical proportions
    const img = canvas.getContext('2d').createImageData(w, h), acc = new Float32Array(w * h * 3);
    for (const { ch, sl } of parts) {
      const rgb = hexToRgb(ch.color), win = studio.display[ch.c] || { min: 0, max: 1 };
      for (let i = 0; i < w * h; i++) { const v = mapValue(sl.data[i], win) * Math.min(1, ch.gain); acc[i * 3] += v * rgb[0]; acc[i * 3 + 1] += v * rgb[1]; acc[i * 3 + 2] += v * rgb[2]; }
    }
    for (let i = 0; i < w * h; i++) { img.data[i * 4] = Math.min(255, acc[i * 3]); img.data[i * 4 + 1] = Math.min(255, acc[i * 3 + 1]); img.data[i * 4 + 2] = Math.min(255, acc[i * 3 + 2]); img.data[i * 4 + 3] = 255; }
    canvas.getContext('2d').putImageData(img, 0, 0);
  }
  function drawOrtho() {
    if (!st.built) return;
    const z = +q('#v3Z').value, y = +q('#v3Y').value, x = +q('#v3X').value;
    q('#v3ZOut').textContent = z + 1; q('#v3YOut').textContent = y + 1; q('#v3XOut').textContent = x + 1;
    drawSlice(q('#v3XY'), 'xy', z); drawSlice(q('#v3XZ'), 'xz', y); drawSlice(q('#v3YZ'), 'yz', x);
  }

  // ---------- camera interaction ----------
  let drag = null;
  view().addEventListener('contextmenu', e => e.preventDefault());
  view().addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 }; view().setPointerCapture(e.pointerId); });
  view().addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) { const k = st.cam.distance / view().clientHeight; st.cam.panX -= dx * k; st.cam.panY += dy * k; }
    else { st.cam.yaw -= dx * 0.4; st.cam.pitch = Math.max(-89, Math.min(89, st.cam.pitch + dy * 0.4)); }
    st.dirty = true;
  });
  view().addEventListener('pointerup', () => { drag = null; });
  view().addEventListener('wheel', e => { e.preventDefault(); st.cam.distance = Math.max(0.3, Math.min(20, st.cam.distance * Math.exp(e.deltaY * 0.001))); st.dirty = true; }, { passive: false });
  view().addEventListener('keydown', e => {
    const k = { ArrowLeft: ['yaw', 5], ArrowRight: ['yaw', -5], ArrowUp: ['pitch', 5], ArrowDown: ['pitch', -5] }[e.key];
    if (k) { e.preventDefault(); st.cam[k[0]] = k[0] === 'pitch' ? Math.max(-89, Math.min(89, st.cam.pitch + k[1])) : st.cam.yaw + k[1]; st.dirty = true; }
    if (e.key === '+' || e.key === '=') { st.cam.distance *= 0.9; st.dirty = true; } if (e.key === '-') { st.cam.distance /= 0.9; st.dirty = true; }
  });

  // ---------- animation ----------
  const snapshot = () => ({ cam: { ...st.cam }, crop: { lo: [...st.crop.lo], hi: [...st.crop.hi] }, channels: st.channels.map(c => ({ visible: c.visible, gain: c.gain, opacity: c.opacity })) });
  function startAnim(a) {
    st.anim = { ...a, start: null }; q('#anStop').disabled = false;
    if (st.rec) (st.rec.meta.animations ||= []).push({ ...a, saved: undefined, at_s: +((performance.now() - (st.rec.t0 || st.rec.meta.t0 || performance.now())) / 1000).toFixed(2) });
  }
  function stopAnim() { st.anim = null; q('#anStop').disabled = true; st.dirty = true; }
  function stepAnimation(now) {
    const a = st.anim; if (a.start == null) a.start = now; const sec = (now - a.start) / 1000;
    if (a.kind === 'rotate') { st.cam[a.axis] = a.from + a.speed * sec; if (a.axis === 'pitch') st.cam.pitch = ((st.cam.pitch + 180) % 360 + 360) % 360 - 180; }
    else if (a.kind === 'sweep') {
      const d = st.built.stack.sizeZ, slab = Math.min(d, a.slab), span = d - slab, p = Math.min(1, sec / a.seconds), z0 = Math.round(p * span);
      st.crop.lo[2] = z0 / d; st.crop.hi[2] = (z0 + slab) / d;
      if (p >= 1) { st.crop.lo[2] = a.saved.lo; st.crop.hi[2] = a.saved.hi; stopAnim(); finishedAnimation(); }
    } else if (a.kind === 'time') {
      const n = st.built.stack.sizeT, t = Math.min(n - 1, Math.floor(sec * a.fps));
      if (t !== st.t) setTime(t);
      if (sec * a.fps >= n) { stopAnim(); finishedAnimation(); }
    } else if (a.kind === 'keys') {
      const K = st.keyframes, seg = Math.min(K.length - 2, Math.floor(sec / a.each)), s = Math.min(1, sec / a.each - seg);
      const A = K[seg], B = K[seg + 1], e = s * s * (3 - 2 * s); // smooth start and stop of each segment
      st.cam = lerpCamera(A.cam, B.cam, e);
      for (let i = 0; i < 3; i++) { st.crop.lo[i] = A.crop.lo[i] + (B.crop.lo[i] - A.crop.lo[i]) * e; st.crop.hi[i] = A.crop.hi[i] + (B.crop.hi[i] - A.crop.hi[i]) * e; }
      st.channels.forEach((ch, i) => {
        const a0 = A.channels[i], b0 = B.channels[i]; if (!a0 || !b0) return;
        const oa = a0.visible ? a0.opacity : 0, ob = b0.visible ? b0.opacity : 0; // visibility changes fade through opacity
        ch.opacity = oa + (ob - oa) * e; ch.gain = a0.gain + (b0.gain - a0.gain) * e; ch.visible = true;
      });
      if (sec >= a.each * (K.length - 1)) { const last = K.at(-1); st.channels.forEach((ch, i) => { if (last.channels[i]) Object.assign(ch, last.channels[i]); }); buildChannels(); stopAnim(); finishedAnimation(); }
    }
    st.dirty = true;
  }
  function finishedAnimation() { if (st.rec && q('#recAuto').checked) stopRecording(); }
  function setTime(t) {
    const b = st.built, s = b.stack;
    st.t = t;
    st.renderer.setVolume(b.channels.map(c => channelTexture(s, c, t, b.windows[b.channels.indexOf(c)], b.factors)));
    q('#v3T').value = t; q('#v3TOut').textContent = `${t + 1} of ${s.sizeT}`; st.dirty = true; drawOrtho();
  }

  q('#anRotate').addEventListener('click', () => { const axis = q('#anAxis').value; startAnim({ kind: 'rotate', axis, from: st.cam[axis] || 0, speed: Math.max(1, +q('#anSpeed').value || 30) }); });
  q('#anSweep').addEventListener('click', () => startAnim({ kind: 'sweep', slab: Math.max(1, +q('#anSlab').value || 3), seconds: Math.max(1, +q('#anSweepS').value || 6), saved: { lo: st.crop.lo[2], hi: st.crop.hi[2] } }));
  q('#anTime').addEventListener('click', () => startAnim({ kind: 'time', fps: 2 }));
  q('#anKey').addEventListener('click', () => {
    st.keyframes.push(snapshot());
    q('#anKeyInfo').textContent = `${plural(st.keyframes.length, 'keyframe')}. ${st.keyframes.length < 2 ? 'Add at least two to play.' : 'Play moves smoothly between them.'}`;
    q('#anPlayKeys').disabled = st.keyframes.length < 2; q('#anClearKeys').disabled = false;
  });
  q('#anClearKeys').addEventListener('click', () => { st.keyframes = []; q('#anPlayKeys').disabled = true; q('#anClearKeys').disabled = true; q('#anKeyInfo').textContent = 'Keyframes cleared.'; });
  q('#anPlayKeys').addEventListener('click', () => startAnim({ kind: 'keys', each: Math.max(0.5, +q('#anKeyS').value || 3) }));
  q('#anStop').addEventListener('click', stopAnim);

  // ---------- recording ----------
  function recordCanvas() {
    const v = q('#recSize').value;
    if (v === 'view') return view();
    const [w, h] = v.split('x').map(Number), c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  function startRecording() {
    if (!st.built) return;
    const fmt = q('#recFmt').value, fps = +q('#recFps').value, canvas = recordCanvas();
    const meta = { started: new Date().toISOString(), t0: performance.now(), format: fmt, fps, width: canvas.width, height: canvas.height, state_at_start: snapshot(), mode: st.mode, animations: st.anim ? [{ ...st.anim, start: undefined, saved: undefined, at_s: 0 }] : [], keyframes: st.keyframes.length ? st.keyframes : null };
    if (fmt === 'gif') {
      const g = document.createElement('canvas'), k = Math.min(1, 480 / canvas.width); g.width = Math.round(canvas.width * k); g.height = Math.round(canvas.height * k);
      st.rec = { gif: true, canvas, gifCanvas: g, gifFrames: [], fps: Math.min(fps, 15), meta, paused: false };
      q('#recPause').disabled = true;
    } else {
      const stream = canvas.captureStream(fps), chunks = [];
      const rec = new MediaRecorder(stream, { mimeType: fmt, videoBitsPerSecond: canvas.width * canvas.height * fps * 0.15 });
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => finishVideo(new Blob(chunks, { type: fmt.split(';')[0] }));
      rec.start(500);
      st.rec = { recorder: rec, canvas, meta, paused: false, t0: performance.now() };
      q('#recPause').disabled = false;
    }
    q('#recStart').disabled = true; q('#recStop').disabled = false; q('#recResult').hidden = true;
    q('#recState').textContent = q('#recAuto').checked ? 'Recording. Start an animation, and recording stops when it ends, or press Stop.' : 'Recording. Press Stop to finish.';
    st.dirty = true;
  }
  function stopRecording() {
    const r = st.rec; if (!r) return;
    q('#recStart').disabled = false; q('#recStop').disabled = true; q('#recPause').disabled = true; q('#recPause').textContent = 'Pause';
    if (r.gif) {
      q('#recState').textContent = `Encoding ${r.gifFrames.length} frames.`;
      setTimeout(() => {
        try {
          const bytes = encodeGif(r.gifFrames, { delayMs: 1000 / r.fps });
          r.meta.frames = r.gifFrames.length; r.meta.duration_s = +(r.gifFrames.length / r.fps).toFixed(2); r.meta.width = r.gifCanvas.width; r.meta.height = r.gifCanvas.height;
          showResult(new Blob([bytes], { type: 'image/gif' }), 'gif', r.meta);
        } catch (e) { studio.message(`GIF encoding failed: ${e.message}`, 'error'); }
      }, 20);
    } else { r.meta.duration_s = +((performance.now() - r.t0) / 1000).toFixed(2); r.recorder.stop(); }
    st.rec = r.gif ? null : st.rec; st.dirty = true;
  }
  function finishVideo(blob) { const r = st.rec; st.rec = null; showResult(blob, VIDEO_TYPES.find(v => v[0] === r.meta.format)?.[2] || 'webm', r.meta); }
  function showResult(blob, ext, meta) {
    const { t0, ...clean } = meta;
    st.lastBlob = { blob, ext, meta: { ...clean, bytes: blob.size } };
    const url = URL.createObjectURL(blob);
    q('#recResult').hidden = false;
    q('#recVideo').hidden = ext === 'gif'; q('#recGif').hidden = ext !== 'gif';
    if (ext === 'gif') q('#recGif').src = url; else q('#recVideo').src = url;
    q('#recState').textContent = `Recorded ${(blob.size / 2 ** 20).toFixed(2)} MiB${meta.frames ? `, ${meta.frames} frames` : ''}${meta.duration_s ? `, ${meta.duration_s} s` : ''}.`;
  }
  function details(extra = {}) {
    const b = st.built, s = b.stack;
    return {
      software: SOFTWARE, created: new Date().toISOString(),
      image: { name: s.source?.name, sha256: s.source?.sha256, size_xyz: [s.width, s.height, s.sizeZ], time_points: s.sizeT, time_point_shown: st.t + 1, calibration: s.calibration, processing_steps: s.history.map(h => h.operation) },
      rendering: { method: RENDER_MODES[st.mode].label, genuine_volume: true, note: 'Ray cast through the 3-D voxel data from the current viewpoint, not a rotated 2-D projection.', projection: st.cam.projection, samples_per_ray: st.steps, iso_level: st.mode === 'iso' ? st.iso : null, background: st.bg, downsample_factors: b.factors, rendered_dims: b.dims, voxel_size: b.ext.voxel, unit: b.ext.unit, z_step_assumed: b.ext.zAssumed },
      channels: st.channels.map((ch, i) => ({ channel: ch.c + 1, name: ch.name, colour: ch.color, display_min: b.windows[i]?.min, display_max: b.windows[i]?.max, gamma: b.windows[i]?.gamma ?? 1, intensity: ch.gain, opacity: ch.opacity, visible: ch.visible })),
      camera: { ...st.cam }, crop_fraction: st.crop, scale_bar: st.scaleBar && st.cam.projection === 'orthographic', axes: st.axes,
      ...extra,
    };
  }
  q('#recStart').addEventListener('click', startRecording);
  q('#recStop').addEventListener('click', stopRecording);
  q('#recPause').addEventListener('click', () => {
    const r = st.rec; if (!r || r.gif) return;
    if (r.paused) { r.recorder.resume(); r.paused = false; q('#recPause').textContent = 'Pause'; q('#recState').textContent = 'Recording.'; }
    else { r.recorder.pause(); r.paused = true; q('#recPause').textContent = 'Resume'; q('#recState').textContent = 'Paused.'; }
  });
  const base = () => (studio.stack?.source?.name || 'volume').replace(/\.[^.]+$/, '');
  q('#recSave').addEventListener('click', () => { const r = st.lastBlob; if (r) studio.download(`${base()}_3d_${st.mode}.${r.ext}`, r.blob, r.blob.type); });
  q('#recMeta').addEventListener('click', () => { const r = st.lastBlob; if (r) studio.download(`${base()}_3d_recording.json`, JSON.stringify(details({ recording: r.meta }), null, 2) + '\n', 'application/json'); });
  q('#shotPng').addEventListener('click', () => {
    if (!st.built) return;
    const k = +q('#shotScale').value, c = document.createElement('canvas'); c.width = view().width * k; c.height = view().height * k;
    renderTo(c, c.width, c.height); st.dirty = true;
    c.toBlob(b => studio.download(`${base()}_3d_${st.mode}_${k}x.png`, b, 'image/png'), 'image/png');
  });
  q('#camSave').addEventListener('click', () => st.built && studio.download(`${base()}_3d_view.json`, JSON.stringify({ kind: 'bionuclei_3d_view', ...details(), keyframes: st.keyframes }, null, 2) + '\n', 'application/json'));
  q('#camLoad').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !st.built) return;
    try {
      const d = JSON.parse(await f.text()); if (d.kind !== 'bionuclei_3d_view' || !d.camera) throw new Error('This is not a saved 3-D view.');
      st.cam = { ...defaultCamera(), ...d.camera }; if (d.crop_fraction) st.crop = d.crop_fraction;
      if (Array.isArray(d.keyframes)) { st.keyframes = d.keyframes; q('#anPlayKeys').disabled = st.keyframes.length < 2; q('#anClearKeys').disabled = !st.keyframes.length; }
      if (d.rendering?.projection) q('#v3Proj').value = st.cam.projection;
      buildCrop(); updateLabel(); st.dirty = true; studio.message('View loaded.');
    } catch (err) { studio.message(`The view could not be loaded: ${err.message}`, 'error'); }
  });

  // ---------- wiring ----------
  const modeHelp = () => { q('#v3ModeHelp').textContent = RENDER_MODES[st.mode].help; q('#v3IsoRow').hidden = st.mode !== 'iso'; };
  q('#v3Build').addEventListener('click', build);
  q('#v3Refresh').addEventListener('click', build);
  q('#v3Mode').addEventListener('change', e => { st.mode = e.target.value; modeHelp(); updateLabel(); st.dirty = true; });
  q('#v3Proj').addEventListener('change', e => { st.cam.projection = e.target.value; updateLabel(); st.dirty = true; });
  q('#v3Steps').addEventListener('change', e => { st.steps = +e.target.value; st.dirty = true; });
  q('#v3Iso').addEventListener('input', e => { st.iso = +e.target.value; st.dirty = true; });
  q('#v3Bg').addEventListener('input', e => { st.bg = e.target.value; st.dirty = true; });
  q('#v3Bar').addEventListener('change', e => { st.scaleBar = e.target.checked; st.dirty = true; });
  q('#v3Axes').addEventListener('change', e => { st.axes = e.target.checked; st.dirty = true; });
  q('#v3Reset').addEventListener('click', () => { st.cam = { ...defaultCamera(), projection: st.cam.projection }; st.dirty = true; });
  root.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
    const v = { xy: [0, 0], xz: [0, 89], yz: [90, 0] }[b.dataset.view];
    st.cam = { ...st.cam, yaw: v[0], pitch: v[1], roll: 0, panX: 0, panY: 0 }; st.dirty = true;
  }));
  q('#v3CropReset').addEventListener('click', () => { st.crop = { lo: [0, 0, 0], hi: [1, 1, 1] }; buildCrop(); st.dirty = true; });
  q('#v3T').addEventListener('input', e => setTime(+e.target.value));
  ['#v3Z', '#v3Y', '#v3X'].forEach(id => q(id).addEventListener('input', drawOrtho));
  window.addEventListener('resize', () => { if (st.built) fitCanvas(); });
  modeHelp();

  // When the image cannot be shown in 3-D as read, offer the conversions that would make it 3-D or 4-D.
  function renderNeed(s) {
    const box = q('#v3Need');
    const n = s.planes.length, C = s.sizeC;
    const perC = n / C;
    const parts = [`<p>The 3-D view needs a Z-stack. This image is read as ${s.sizeZ} Z plane, ${s.sizeT} time point${s.sizeT === 1 ? '' : 's'} and ${C} channel${C === 1 ? '' : 's'}.</p>`];
    const opts = [];
    if (s.sizeT > 1) opts.push(`<button class="ws-btn small" type="button" data-v3conv="t2z">Use the ${s.sizeT} time points as Z planes (3-D)</button>`);
    if (s.sizeT === 1 && C > 1) opts.push(`<button class="ws-btn small" type="button" data-v3conv="c2z">Use the ${C} channels as Z planes (3-D)</button>`);
    if (perC >= 4) opts.push(`<span class="v3-split"><label>Z planes per time point <input id="v3Zper" type="number" min="2" max="${perC}" step="1" value="${Math.max(2, Math.round(Math.sqrt(perC)))}"></label> <button class="ws-btn small" type="button" data-v3conv="zt">Split into Z and time (4-D)</button></span>`);
    if (opts.length) parts.push(`<p>Convert it here. Each change is recorded and can be undone.</p><div class="v3-conv">${opts.join('')}</div><p class="v3-convmsg" role="status"></p>`);
    else parts.push('<p>A single 2-D plane has no depth to show. Open a Z-stack (TIFF or OME-TIFF with several planes) to view it in 3-D.</p>');
    box.innerHTML = parts.join('');
    box.querySelectorAll('[data-v3conv]').forEach(b => b.addEventListener('click', () => convert(b.dataset.v3conv)));
  }

  async function convert(kind) {
    const s = studio.stack; if (!s) return;
    const n = s.planes.length, C = s.sizeC, say = t => { const m = q('.v3-convmsg'); if (m) m.textContent = t; };
    const { reinterpretPages } = await import('./ops.js?v=6f50852205');
    let sizes;
    if (kind === 't2z') sizes = { sizeC: C, sizeZ: s.sizeT * s.sizeZ, sizeT: 1 };
    else if (kind === 'c2z') sizes = { sizeC: 1, sizeZ: C * s.sizeZ, sizeT: 1 };
    else {
      const z = Math.round(+q('#v3Zper').value), per = n / C;
      if (!(z >= 2) || per % z) { say(`${per} planes per channel do not split evenly into ${z || '?'} Z planes. Choose a number that divides ${per}.`); return; }
      sizes = { sizeC: C, sizeZ: z, sizeT: per / z };
    }
    await studio.apply('Converting axes…', () => reinterpretPages(s, { ...sizes, order: 'CZT' }));
  }

  let last = null;
  studio.onChange(s => {
    q('#v3Empty').hidden = !!s;
    const ok = s && s.sizeZ > 1;
    q('#v3Need').hidden = !s || ok;
    if (s && !ok) renderNeed(s);
    q('#v3Body').hidden = !ok;
    if (s !== last) {
      if (st.built && st.built.stack !== s) { stopAnim(); if (st.rec) stopRecording(); st.built = null; q('#v3Main').hidden = true; q('#v3Info').textContent = 'The image changed. Build the 3-D view again to show it.'; }
      last = s;
    }
  });
  // For tests and scripting: render state and a synchronous redraw.
  studio.view3d = { state: st, redraw: () => { if (st.built) renderTo(view(), view().width, view().height); } };
}
