/* 轻量本地 360° 全景渲染器：WebGL 单四边形 + 等距柱状投影，无第三方依赖 */
const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform float uYaw;
uniform float uPitch;
uniform float uFov;
uniform float uAspect;
const float PI = 3.141592653589793;

void main() {
  float halfFov = tan(uFov * 0.5);
  vec3 dir = normalize(vec3(vUv.x * halfFov * uAspect, vUv.y * halfFov, -1.0));
  float cp = cos(uPitch), sp = sin(uPitch);
  dir = vec3(dir.x, dir.y * cp - dir.z * sp, dir.y * sp + dir.z * cp);
  float cy = cos(uYaw), sy = sin(uYaw);
  dir = vec3(dir.x * cy + dir.z * sy, dir.y, -dir.x * sy + dir.z * cy);
  float lon = atan(dir.x, -dir.z);
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  vec2 uv = vec2(fract(lon / (2.0 * PI) + 0.5), clamp(0.5 - lat / PI, 0.001, 0.999));
  gl_FragColor = texture2D(uTex, uv);
}`;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const normAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

export class PanoViewer {
  constructor(canvas, { onReady, onError, onHotspots, onProgress, onMode } = {}) {
    this.canvas = canvas;
    this.onReady = onReady || (() => {});
    this.onError = onError || (() => {});
    this.onHotspots = onHotspots || (() => {});
    this.onProgress = onProgress || (() => {});
    this.onMode = onMode || (() => {});
    this.yaw = 0;
    this.pitch = 0;
    this.fov = (78 * Math.PI) / 180;
    this.auto = false;
    this.dragging = false;
    this.pauseUntil = 0;
    this.anim = null;
    this.hotspots = [];
    this.destroyed = false;
    this.texture = null;
    this.image = null;
    this.mode = 'gl';
    this.token = 0;
    this.pending = 0;
    this.lastHot = '';
    this._pointers = new Map();
    this._bind();
    this._init();
  }

  _init() {
    const opts = { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' };
    const gl = this.canvas.getContext('webgl', opts) || this.canvas.getContext('experimental-webgl', opts);
    if (!gl) {
      this.gl = null;
      this.mode = '2d';
      this._initCompat();
      return;
    }
    this.gl = gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    try {
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      this.program = p;
      gl.useProgram(p);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(p, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      this.u = {
        tex: gl.getUniformLocation(p, 'uTex'),
        yaw: gl.getUniformLocation(p, 'uYaw'),
        pitch: gl.getUniformLocation(p, 'uPitch'),
        fov: gl.getUniformLocation(p, 'uFov'),
        aspect: gl.getUniformLocation(p, 'uAspect')
      };
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
      gl.clearColor(0.02, 0.06, 0.1, 1);
    } catch (e) {
      this.gl = null;
      this.onError(`全景渲染初始化失败：${e.message}`);
      return;
    }
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
  }

  /** 无 WebGL 时的 2D 兼容渲染：按经度逐列采样等距柱状图，保证全景仍可拖拽/缩放 */
  _initCompat() {
    this.ctx = this.canvas.getContext('2d');
    if (!this.ctx) {
      this.onError('当前浏览器不支持全景渲染');
      return;
    }
    this.onMode('2d');
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
  }

  _bind() {
    const c = this.canvas;
    this._onPointerDown = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.pointerType !== 'mouse') return;
      this.dragging = true;
      this._last = { x: e.clientX, y: e.clientY };
      c.setPointerCapture?.(e.pointerId);
      this.pauseUntil = performance.now() + 2200;
    };
    this._onPointerMove = (e) => {
      if (!this.dragging || e.pointerType !== 'mouse') return;
      const dx = e.clientX - this._last.x;
      const dy = e.clientY - this._last.y;
      this._last = { x: e.clientX, y: e.clientY };
      this._drag(dx, dy);
    };
    this._onPointerUp = (e) => {
      if (e.pointerType !== 'mouse') return;
      this.dragging = false;
      c.releasePointerCapture?.(e.pointerId);
    };
    this._onWheel = (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY > 0 ? 1 : -1);
    };
    this._onDbl = () => this.reset();
    this._onTouchStart = (e) => {
      this.pauseUntil = performance.now() + 2600;
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        this._pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), fov: this.fov };
      } else if (e.touches.length === 1) {
        this._last = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        this.dragging = true;
      }
    };
    this._onTouchMove = (e) => {
      e.preventDefault();
      if (e.touches.length === 2 && this._pinch) {
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (d > 0) this.fov = clamp(this._pinch.fov * (this._pinch.d / d), (35 * Math.PI) / 180, (100 * Math.PI) / 180);
        this._dirty();
        return;
      }
      if (e.touches.length === 1 && this.dragging) {
        const t = e.touches[0];
        const dx = t.clientX - this._last.x;
        const dy = t.clientY - this._last.y;
        this._last = { x: t.clientX, y: t.clientY };
        this._drag(dx, dy);
      }
    };
    this._onTouchEnd = () => {
      this.dragging = false;
      this._pinch = null;
    };
    c.addEventListener('pointerdown', this._onPointerDown);
    c.addEventListener('pointermove', this._onPointerMove);
    c.addEventListener('pointerup', this._onPointerUp);
    c.addEventListener('pointercancel', this._onPointerUp);
    c.addEventListener('wheel', this._onWheel, { passive: false });
    c.addEventListener('dblclick', this._onDbl);
    c.addEventListener('touchstart', this._onTouchStart, { passive: true });
    c.addEventListener('touchmove', this._onTouchMove, { passive: false });
    c.addEventListener('touchend', this._onTouchEnd, { passive: true });
  }

  _drag(dx, dy) {
    const k = this.fov / 1.3;
    this.yaw += dx * k * 0.0032;
    this.pitch = clamp(this.pitch + dy * k * 0.0026, -1.15, 1.15);
    this._dirty();
  }

  _dirty() {
    this.dirty = true;
  }

  resize() {
    if (this.destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    let w;
    let h;
    if (this.mode === '2d') {
      const scale = Math.min(1, 900 / rect.width);
      w = Math.round(rect.width * scale);
      h = Math.round(rect.height * scale);
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      w = Math.round(rect.width * dpr);
      h = Math.round(rect.height * dpr);
    }
    if (w === this.canvas.width && h === this.canvas.height) return;
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl) this.gl.viewport(0, 0, w, h);
    this._dirty();
  }

  setHotspots(list) {
    this.hotspots = list || [];
    this.lastHot = '';
    this._dirty();
  }

  setSource(url, { yaw = 0, pitch = 0, fov = 78, hotspots = [] } = {}) {
    if (!this.gl && this.mode !== '2d') return;
    const token = ++this.token;
    this.onProgress?.(true);
    this.yaw = yaw;
    this.pitch = pitch;
    this.fov = (fov * Math.PI) / 180;
    this.baseYaw = yaw;
    this.basePitch = pitch;
    this.setHotspots(hotspots);
    if (this.mode === '2d') {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (this.destroyed || token !== this.token) return;
        this.image = img;
        this.onProgress?.(false);
        this.onReady?.();
        this._dirty();
      };
      img.onerror = () => {
        if (token !== this.token) return;
        this.onProgress?.(false);
        this.onError('全景影像加载失败，请检查网络后重试');
      };
      img.src = url;
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (this.destroyed || token !== this.token) return;
      try {
        let src = img;
        if (img.width > this.maxTex || img.height > this.maxTex / 2) {
          const scale = Math.min(this.maxTex / img.width, this.maxTex / 2 / img.height);
          const cv = document.createElement('canvas');
          cv.width = Math.round(img.width * scale);
          cv.height = Math.round(img.height * scale);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          src = cv;
        }
        const gl = this.gl;
        if (this.texture) gl.deleteTexture(this.texture);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        this.texture = tex;
        this.onProgress?.(false);
        this.onReady?.();
        this._dirty();
      } catch (e) {
        this.onProgress?.(false);
        this.onError(`全景影像加载失败：${e.message}`);
      }
    };
    img.onerror = () => {
      if (token !== this.token) return;
      this.onProgress?.(false);
      this.onError('全景影像加载失败，请检查网络后重试');
    };
    img.src = url;
  }

  zoomBy(dir) {
    this.fov = clamp(this.fov + dir * 0.12, (35 * Math.PI) / 180, (100 * Math.PI) / 180);
    this.pauseUntil = performance.now() + 1600;
    this._dirty();
  }

  setAuto(on) {
    this.auto = !!on;
    this.pauseUntil = 0;
    this._dirty();
  }

  reset() {
    this.animateTo(this.baseYaw ?? 0, this.basePitch ?? 0, 78);
  }

  animateTo(yaw, pitch, fovDeg = (this.fov * 180) / Math.PI, ms = 620) {
    const start = { yaw: this.yaw, pitch: this.pitch, fov: this.fov };
    const targetYaw = this.yaw + normAngle(yaw - this.yaw);
    const target = { yaw: targetYaw, pitch, fov: (fovDeg * Math.PI) / 180 };
    this.anim = { start, target, t0: performance.now(), ms };
    this._dirty();
  }

  _loop(now) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this._loop);
    const ready = this.mode === '2d' ? !!this.image : !!(this.gl && this.texture);
    if (!ready) return;
    let draw = this.dirty;
    if (this.anim) {
      const k = clamp((now - this.anim.t0) / this.anim.ms, 0, 1);
      const e = 1 - (1 - k) ** 3;
      this.yaw = this.anim.start.yaw + (this.anim.target.yaw - this.anim.start.yaw) * e;
      this.pitch = this.anim.start.pitch + (this.anim.target.pitch - this.anim.start.pitch) * e;
      this.fov = this.anim.start.fov + (this.anim.target.fov - this.anim.start.fov) * e;
      if (k >= 1) this.anim = null;
      draw = true;
    }
    if (this.auto && !this.dragging && now > this.pauseUntil) {
      this.yaw += 0.000045 * Math.min(40, now - (this._lastT || now));
      draw = true;
    }
    this._lastT = now;
    if (!draw) return;
    if (this.mode === '2d' && !this.anim && now - (this._lastDraw || 0) < 30) return;
    this._lastDraw = now;
    this.dirty = false;
    this._draw();
  }

  _draw() {
    if (this.mode === '2d') return this._drawCompat();
    const gl = this.gl;
    const { width: w, height: h } = this.canvas;
    if (!w || !h) return;
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.u.tex, 0);
    gl.uniform1f(this.u.yaw, this.yaw);
    gl.uniform1f(this.u.pitch, this.pitch);
    gl.uniform1f(this.u.fov, this.fov);
    gl.uniform1f(this.u.aspect, w / h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this._projectHotspots();
  }

  _drawCompat() {
    const { width: w, height: h } = this.canvas;
    const img = this.image;
    if (!w || !h || !img) return;
    const ctx = this.ctx;
    const aspect = w / h;
    const fovX = 2 * Math.atan(Math.tan(this.fov / 2) * aspect);
    const srcW = img.width;
    const srcH = img.height;
    const vSpan = (this.fov / Math.PI) * srcH;
    let sy = srcH * (0.5 - this.pitch / Math.PI) - vSpan / 2;
    sy = Math.max(0, Math.min(srcH - vSpan, sy));
    ctx.fillStyle = '#07131c';
    ctx.fillRect(0, 0, w, h);
    const cols = Math.min(w, 820);
    const cw = w / cols;
    const sw = Math.max(1, (srcW / cols) * 1.6);
    for (let i = 0; i < cols; i++) {
      const t = ((i + 0.5) / cols) * 2 - 1;
      const lon = this.yaw + Math.atan(t * Math.tan(fovX / 2));
      const sx = ((((lon / (Math.PI * 2) + 0.5) % 1) + 1) % 1) * srcW;
      ctx.drawImage(img, sx, sy, Math.min(sw, srcW - sx), vSpan, i * cw, 0, cw + 0.8, h);
    }
    this._projectHotspots();
  }

  _projectHotspots() {
    if (!this.hotspots.length) {
      if (this.lastHot) {
        this.lastHot = '';
        this.onHotspots([]);
      }
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const aspect = rect.width / Math.max(1, rect.height);
    const fovY = this.fov;
    const fovX = 2 * Math.atan(Math.tan(fovY / 2) * aspect);
    const out = [];
    for (const h of this.hotspots) {
      const dx = normAngle(h.yaw - this.yaw);
      const dy = h.pitch - this.pitch;
      if (Math.abs(dx) > fovX * 0.6 || Math.abs(dy) > fovY * 0.62) continue;
      const x = (0.5 + Math.tan(dx) / (2 * Math.tan(fovX / 2))) * rect.width;
      const y = (0.5 - Math.tan(dy) / (2 * Math.tan(fovY / 2))) * rect.height;
      if (x < -20 || x > rect.width + 20 || y < -20 || y > rect.height + 20) continue;
      out.push({ ...h, x, y });
    }
    const sig = out.map((h) => `${h.label}:${Math.round(h.x)}:${Math.round(h.y)}`).join('|');
    if (sig !== this.lastHot) {
      this.lastHot = sig;
      this.onHotspots(out);
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    const c = this.canvas;
    c.removeEventListener('pointerdown', this._onPointerDown);
    c.removeEventListener('pointermove', this._onPointerMove);
    c.removeEventListener('pointerup', this._onPointerUp);
    c.removeEventListener('pointercancel', this._onPointerUp);
    c.removeEventListener('wheel', this._onWheel);
    c.removeEventListener('dblclick', this._onDbl);
    c.removeEventListener('touchstart', this._onTouchStart);
    c.removeEventListener('touchmove', this._onTouchMove);
    c.removeEventListener('touchend', this._onTouchEnd);
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.program) this.gl.deleteProgram(this.program);
    }
  }
}
