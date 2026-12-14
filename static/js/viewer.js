/* RoomActor project page: a small WebGL viewer for human motions in rooms recovered from one image.
   Classic script, no modules, no external libraries. Each example is a JavaScript file,
   static/scenes/<id>.js, that registers base64 data in window.RA_SCENES: the room as colored points (with the target region
   of the grounder as a per-point weight) and one or more bodies, each a mesh with one vertex array per frame.
   One canvas holds one or more panels that share one orbit camera and one clock. Rotate: left drag; pan: right drag or
   shift + drag; zoom: wheel or pinch; reset the view: double click. */
(function () {
  'use strict';

  window.RA_SCENES = window.RA_SCENES || {};
  var scripts = {};

  function loadScript(src) {
    if (scripts[src]) return scripts[src];
    scripts[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('cannot load ' + src)); };
      document.head.appendChild(s);
    });
    return scripts[src];
  }

  function b64(str) {
    var bin = atob(str), n = bin.length, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function u16(str) { var b = b64(str); return new Uint16Array(b.buffer, 0, b.byteLength >> 1); }

  /* Decode a scene once. Positions are uint16 in the box [box[0..2], box[0..2] + box[3..5]]. */
  function getScene(id) {
    return loadScript('static/scenes/' + id + '.js').then(function () {
      var d = window.RA_SCENES[id];
      if (!d) throw new Error('no data in ' + id);
      if (!d._ready) {
        d._pos = u16(d.points.pos);
        d._col = b64(d.points.col);
        d._reg = d.points.region ? b64(d.points.region) : null;
        d._faces = u16(d.faces);
        d.bodies.forEach(function (b) {
          b._v = u16(b.verts);
          b._pel = b.pelvis ? u16(b.pelvis) : null;
          b.verts = b.pelvis = null;
        });
        d.points.pos = d.points.col = d.points.region = d.faces = null;
        d._ready = true;
      }
      return d;
    });
  }

  /* ---------- vectors and column-major 4x4 matrices ---------- */
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function norm(a) { var l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function perp(u) {                                     // a unit vector perpendicular to u
    var a = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    return norm(sub(a, mul(u, dot(a, u))));
  }
  function lookAt(eye, target, up) {
    var f = norm(sub(target, eye)), s = norm(cross(f, up)), u = cross(s, f);
    return [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1];
  }
  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function hexRgb(h) {
    h = h.replace('#', '');
    return [parseInt(h.substr(0, 2), 16) / 255, parseInt(h.substr(2, 2), 16) / 255, parseInt(h.substr(4, 2), 16) / 255];
  }

  /* ---------- orbit camera around a target, about a given up axis ---------- */
  function OrbitCamera() {}
  OrbitCamera.prototype.set = function (v) {
    this.home = JSON.parse(JSON.stringify(v));
    this.target = v.target.slice();
    this.up = norm(v.up || [0, -1, 0]);
    this.fov = (v.fov || 40) * Math.PI / 180;
    var off = sub(v.eye, v.target);
    this.r = len(off) || 1; this.r0 = this.r;
    var f = norm(off);
    this.ax = perp(this.up); this.bx = cross(this.up, this.ax);
    this.el = Math.asin(clamp(dot(f, this.up), -1, 1));
    var hor = sub(f, mul(this.up, dot(f, this.up)));
    this.az = Math.atan2(dot(hor, this.bx), dot(hor, this.ax));
  };
  OrbitCamera.prototype.reset = function () { this.set(this.home); };
  OrbitCamera.prototype.dir = function () {
    var ce = Math.cos(this.el), se = Math.sin(this.el);
    return add(add(mul(this.ax, ce * Math.cos(this.az)), mul(this.bx, ce * Math.sin(this.az))), mul(this.up, se));
  };
  OrbitCamera.prototype.eye = function () { return add(this.target, mul(this.dir(), this.r)); };
  OrbitCamera.prototype.rotate = function (dx, dy) {
    this.az -= dx * 0.006;
    this.el = clamp(this.el + dy * 0.006, -1.45, 1.45);
  };
  OrbitCamera.prototype.pan = function (dx, dy, h) {
    var e = this.eye(), f = norm(sub(this.target, e)), s = norm(cross(f, this.up)), u = cross(s, f);
    var k = 2 * this.r * Math.tan(this.fov / 2) / Math.max(h, 1);
    this.target = add(this.target, add(mul(s, -dx * k), mul(u, dy * k)));
  };
  OrbitCamera.prototype.zoom = function (f) { this.r = clamp(this.r * f, this.r0 * 0.05, this.r0 * 10); };

  /* ---------- shaders ---------- */
  var VS_PTS = [
    'attribute vec3 aPos; attribute vec3 aCol; attribute float aReg;',
    'uniform vec3 uMin; uniform vec3 uExt; uniform mat4 uMV; uniform mat4 uP; uniform float uPx; uniform float uRef;',
    'uniform float uRegion; uniform vec3 uRegCol;',
    'varying vec3 vCol;',
    'void main() {',
    '  vec4 mv = uMV * vec4(uMin + aPos * uExt, 1.0);',
    '  gl_Position = uP * mv;',
    '  gl_PointSize = clamp(uPx * uRef / max(-mv.z, 0.05), 1.0, 40.0);',
    '  float w = uRegion * aReg;',
    '  vCol = mix(aCol, uRegCol, 0.75 * w);',
    '}'].join('\n');
  var FS_PTS = [
    'precision mediump float; varying vec3 vCol;',
    'void main() { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; gl_FragColor = vec4(vCol, 1.0); }'].join('\n');
  var VS_MESH = [
    'attribute vec3 aPos; attribute vec3 aNrm;',
    'uniform mat4 uMV; uniform mat4 uP; uniform mat3 uNM;',
    'varying vec3 vN; varying vec3 vV;',
    'void main() { vec4 mv = uMV * vec4(aPos, 1.0); vV = mv.xyz; vN = uNM * aNrm; gl_Position = uP * mv; }'].join('\n');
  var FS_MESH = [
    'precision mediump float; varying vec3 vN; varying vec3 vV; uniform vec3 uCol; uniform float uAlpha;',
    'void main() {',
    '  vec3 n = normalize(vN); vec3 v = normalize(-vV); if (dot(n, v) < 0.0) n = -n;',
    '  vec3 L = normalize(vec3(0.35, 0.75, 0.55));',
    '  float d = max(dot(n, L), 0.0); float hemi = 0.5 + 0.5 * n.y;',
    '  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);',
    '  vec3 c = uCol * (0.32 + 0.58 * d + 0.18 * hemi) + vec3(0.10) * rim;',
    '  gl_FragColor = vec4(c, uAlpha);',
    '}'].join('\n');
  var VS_DOT = [                                          // screen-size dots (paths, markers) and lines (grid)
    'attribute vec3 aPos; uniform mat4 uMV; uniform mat4 uP; uniform float uSize;',
    'void main() { gl_Position = uP * uMV * vec4(aPos, 1.0); gl_PointSize = uSize; }'].join('\n');
  var FS_DOT = [
    'precision mediump float; uniform vec4 uCol; uniform float uRound;',
    'void main() { vec2 d = gl_PointCoord - 0.5; if (uRound > 0.5 && dot(d, d) > 0.25) discard; gl_FragColor = uCol; }'].join('\n');

  function program(gl, vs, fs, attrs, unis) {
    function sh(type, src) {
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var loc = {p: p};
    attrs.forEach(function (n) { loc[n] = gl.getAttribLocation(p, n); });
    unis.forEach(function (n) { loc[n] = gl.getUniformLocation(p, n); });
    return loc;
  }

  function nmat(M) { return [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]]; }   // rigid view: rotation part

  /* ---------- the viewer ---------- */
  function Viewer(container, opts) {
    opts = opts || {};
    var self = this;
    this.container = container;
    this.cols = opts.cols || 1;
    this.aspect = opts.aspect || 1.5;                   // panel width / height
    this.canvas = document.createElement('canvas');
    container.appendChild(this.canvas);
    this.labels = document.createElement('div'); this.labels.className = 'panel-labels';
    container.appendChild(this.labels);
    var gl = this.canvas.getContext('webgl', {antialias: true, alpha: false}) ||
      this.canvas.getContext('experimental-webgl');
    if (!gl) {
      container.innerHTML = '<p class="nogl">This browser does not provide WebGL, so the interactive view is not available. ' +
        'The videos below show the same results.</p>';
      this.gl = null; return;
    }
    this.gl = gl;
    this.pP = program(gl, VS_PTS, FS_PTS, ['aPos', 'aCol', 'aReg'],
      ['uMin', 'uExt', 'uMV', 'uP', 'uPx', 'uRef', 'uRegion', 'uRegCol']);
    this.pM = program(gl, VS_MESH, FS_MESH, ['aPos', 'aNrm'], ['uMV', 'uP', 'uNM', 'uCol', 'uAlpha']);
    this.pD = program(gl, VS_DOT, FS_DOT, ['aPos'], ['uMV', 'uP', 'uSize', 'uCol', 'uRound']);
    this.cam = new OrbitCamera();
    this.px = opts.pointSize || 3.5;
    this.flags = {region: true, path: true, start: true, grid: false};
    this.scene = null; this.panels = [];
    this.t = 0; this.playing = true; this.speed = 1; this.last = null;
    this.visible = true; this.dirty = true; this.onTick = null;
    this.bufs = null;
    this._events();
    if (window.ResizeObserver) new ResizeObserver(function () { self.dirty = true; }).observe(container);
    window.addEventListener('resize', function () { self.dirty = true; });
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (es) { self.visible = es[0].isIntersecting; self.last = null; }).observe(container);
    }
    function loop(now) {
      requestAnimationFrame(loop);
      if (!self.visible || !self.scene) { self.last = null; return; }
      if (self.playing) {
        if (self.last !== null) self.t += Math.min(0.1, (now - self.last) / 1000) * self.speed;
        self.last = now;
        if (self.t > self.duration()) self.t = 0;
        self.dirty = true;
      } else self.last = null;
      if (self.dirty) { self.dirty = false; self._draw(); if (self.onTick) self.onTick(self.t, self.duration()); }
    }
    requestAnimationFrame(loop);
  }

  Viewer.prototype.frames = function () {             // the longest body of any panel
    var T = 1;
    this.panels.forEach(function (p) { p.bodies.forEach(function (b) { T = Math.max(T, b.T); }); });
    return T;
  };
  Viewer.prototype.duration = function () {           // then 0.75 s on the last frame
    return this.scene ? this.frames() / this.scene.fps + 0.75 : 1;
  };
  Viewer.prototype.setTime = function (t) { this.t = clamp(t, 0, this.duration()); this.dirty = true; };
  Viewer.prototype.play = function (on) { this.playing = on; this.last = null; this.dirty = true; };
  Viewer.prototype.restart = function () { this.t = 0; this.dirty = true; };
  Viewer.prototype.setPointSize = function (px) { this.px = px; this.dirty = true; };
  Viewer.prototype.setFlag = function (k, on) { this.flags[k] = on; this.dirty = true; };
  Viewer.prototype.resetView = function () { this.cam.reset(); this.dirty = true; };

  Viewer.prototype._events = function () {
    var self = this, c = this.canvas, ptrs = {}, lastPinch = null;
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    c.addEventListener('pointerdown', function (e) {
      c.setPointerCapture(e.pointerId);
      ptrs[e.pointerId] = {x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey};
      lastPinch = null;
    });
    c.addEventListener('pointermove', function (e) {
      var p = ptrs[e.pointerId]; if (!p) return;
      var ids = Object.keys(ptrs);
      if (ids.length === 2) {                         // pinch zoom
        var a = ptrs[ids[0]], b = ptrs[ids[1]];
        p.x = e.clientX; p.y = e.clientY;
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (lastPinch) self.cam.zoom(lastPinch / Math.max(d, 1));
        lastPinch = d; self.dirty = true; return;
      }
      var dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (p.pan || e.shiftKey) self.cam.pan(dx, dy, self._panelH());
      else self.cam.rotate(dx, dy);
      self.dirty = true;
    });
    function up(e) { delete ptrs[e.pointerId]; lastPinch = null; }
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    // the wheel zooms only after a click into the view (or with Ctrl held), so that scrolling the page over it still scrolls
    c.addEventListener('pointerdown', function () { self.active = true; self.container.classList.add('active'); });
    c.addEventListener('pointerleave', function () { self.active = false; self.container.classList.remove('active'); });
    c.addEventListener('wheel', function (e) {
      if (!self.active && !e.ctrlKey) return;
      e.preventDefault(); self.cam.zoom(Math.exp(e.deltaY * 0.0012)); self.dirty = true;
    }, {passive: false});
    c.addEventListener('dblclick', function () { self.resetView(); });
  };

  Viewer.prototype._layout = function () {
    var n = Math.max(this.panels.length, 1), cols = Math.min(this.cols, n), rows = Math.ceil(n / cols);
    var w = this.container.clientWidth, h = Math.round(w / cols / this.aspect) * rows;
    return {n: n, cols: cols, rows: rows, w: w, h: h};
  };
  Viewer.prototype._panelH = function () { var L = this._layout(); return L.h / L.rows; };

  /* panels: [{body: index into scene.bodies} or {bodies: [indices]}, label: string] */
  Viewer.prototype.show = function (scene, panels, view) {
    if (!this.gl) return;
    var gl = this.gl, self = this;
    this._free();
    this.scene = scene;
    this.panels = panels.map(function (p) {
      var idx = p.bodies || (p.body >= 0 ? [p.body] : []);
      return {bodies: idx.map(function (i) { return scene.bodies[i]; }), label: p.label || ''};
    });
    var nv = scene.nv, box = scene.box;
    var B = {pos: gl.createBuffer(), col: gl.createBuffer(), reg: gl.createBuffer(), idx: gl.createBuffer(), n: scene.points.n,
      nf: scene._faces.length, bodies: []};
    gl.bindBuffer(gl.ARRAY_BUFFER, B.pos); gl.bufferData(gl.ARRAY_BUFFER, scene._pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, B.col); gl.bufferData(gl.ARRAY_BUFFER, scene._col, gl.STATIC_DRAW);
    var reg = scene._reg || new Uint8Array(scene.points.n);
    gl.bindBuffer(gl.ARRAY_BUFFER, B.reg); gl.bufferData(gl.ARRAY_BUFFER, reg, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, scene._faces, gl.STATIC_DRAW);
    this.panels.forEach(function (p) {
      B.bodies.push(p.bodies.map(function (body) {
        var pb = {pos: gl.createBuffer(), nrm: gl.createBuffer(), gpos: gl.createBuffer(), gnrm: gl.createBuffer(),
          path: gl.createBuffer(), ticks: gl.createBuffer(), np: 0, nt: 0, frame: -1, body: body,
          v: new Float32Array(nv * 3), n: new Float32Array(nv * 3)};
        self._pose(body, 0, pb.v, pb.n);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.gpos); gl.bufferData(gl.ARRAY_BUFFER, pb.v, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.gnrm); gl.bufferData(gl.ARRAY_BUFFER, pb.n, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.pos); gl.bufferData(gl.ARRAY_BUFFER, pb.v, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.nrm); gl.bufferData(gl.ARRAY_BUFFER, pb.n, gl.DYNAMIC_DRAW);
        var path = self._path(body, scene);
        pb.np = path.pts.length / 3; pb.tickFrames = path.tickFrames;
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.path); gl.bufferData(gl.ARRAY_BUFFER, path.pts, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.ticks); gl.bufferData(gl.ARRAY_BUFFER, path.ticks, gl.STATIC_DRAW);
        pb.nt = path.ticks.length / 3;
        return pb;
      }));
    });
    if (scene.ghost !== undefined && scene.ghost !== null) {   // the input's initial pose, shared by every panel (methods may start elsewhere)
      var gv = new Float32Array(nv * 3), gn = new Float32Array(nv * 3);
      self._pose(scene.bodies[scene.ghost], 0, gv, gn);
      B.ghost = {gpos: gl.createBuffer(), gnrm: gl.createBuffer()};
      gl.bindBuffer(gl.ARRAY_BUFFER, B.ghost.gpos); gl.bufferData(gl.ARRAY_BUFFER, gv, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.ghost.gnrm); gl.bufferData(gl.ARRAY_BUFFER, gn, gl.STATIC_DRAW);
    }
    if (scene.target) {
      B.tgt = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, B.tgt);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(scene.target), gl.STATIC_DRAW);
    }
    var g = this._grid(scene); B.grid = gl.createBuffer(); B.ng = g.length / 3;
    gl.bindBuffer(gl.ARRAY_BUFFER, B.grid); gl.bufferData(gl.ARRAY_BUFFER, g, gl.STATIC_DRAW);
    this.bufs = B;
    this.cam.set(view || scene.view);
    this.t = 0; this.last = null; this.dirty = true;
    this.labels.innerHTML = '';
    this.panels.forEach(function (p) {
      var d = document.createElement('div'); d.className = 'panel-label';
      if (p.bodies.length > 1) {                       // a legend: one line per body in its color
        d.className = 'panel-label legend';
        p.bodies.forEach(function (b) {
          var r = document.createElement('div'); r.style.borderLeftColor = b.color; r.textContent = b.label; d.appendChild(r);
        });
      } else {
        if (p.bodies[0] && p.bodies[0].color) d.style.borderLeftColor = p.bodies[0].color;
        d.textContent = p.label || (p.bodies[0] ? p.bodies[0].label : '');
      }
      self.labels.appendChild(d); p.el = d;
    });
  };

  Viewer.prototype._free = function () {
    var gl = this.gl, B = this.bufs; if (!B) return;
    [B.pos, B.col, B.reg, B.idx, B.tgt, B.grid].forEach(function (b) { if (b) gl.deleteBuffer(b); });
    if (B.ghost) { gl.deleteBuffer(B.ghost.gpos); gl.deleteBuffer(B.ghost.gnrm); }
    B.bodies.forEach(function (list) {
      list.forEach(function (pb) {
        [pb.pos, pb.nrm, pb.gpos, pb.gnrm, pb.path, pb.ticks].forEach(function (b) { gl.deleteBuffer(b); });
      });
    });
    this.bufs = null;
  };

  /* vertex positions and normals of one body at frame f */
  Viewer.prototype._pose = function (body, f, V, N) {
    var sc = this.scene, box = sc.box, nv = sc.nv, q = body._v, F = sc._faces, i, k;
    var k0 = box[3] / 65535, k1 = box[4] / 65535, k2 = box[5] / 65535;
    // bodies stored every `step` frames (step 1: every frame) are interpolated linearly to the frame rate of the scene
    var step = body.step || 1, ns = q.length / (nv * 3), u = f / step, i0 = Math.min(Math.floor(u), ns - 1);
    var i1 = Math.min(i0 + 1, ns - 1), w = step > 1 ? Math.min(u - i0, 1) : 0;
    if (f >= body.T - 1) { i0 = i1 = ns - 1; w = 0; }                  // the last stored frame is the motion's last frame
    var o0 = i0 * nv * 3, o1 = i1 * nv * 3;
    for (i = 0; i < nv * 3; i += 3) {
      V[i] = box[0] + ((1 - w) * q[o0 + i] + w * q[o1 + i]) * k0;
      V[i + 1] = box[1] + ((1 - w) * q[o0 + i + 1] + w * q[o1 + i + 1]) * k1;
      V[i + 2] = box[2] + ((1 - w) * q[o0 + i + 2] + w * q[o1 + i + 2]) * k2;
    }
    N.fill(0);
    for (k = 0; k < F.length; k += 3) {
      var a = 3 * F[k], b = 3 * F[k + 1], c = 3 * F[k + 2];
      var ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
      var vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz; N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
      N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (i = 0; i < nv * 3; i += 3) {
      var l = Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1;
      N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
    }
  };

  /* the pelvis path on the floor, with a tick every 0.5 m of path length */
  Viewer.prototype._path = function (body, sc) {
    var T = body.T, box = sc.box, pts = new Float32Array(T * 3), ticks = [], tickFrames = [], acc = 0, fl = sc.floor || 0;
    for (var f = 0; f < T; f++) {
      var x, z;
      if (body._pel) {
        x = box[0] + body._pel[3 * f] * box[3] / 65535; z = box[2] + body._pel[3 * f + 2] * box[5] / 65535;
      } else { x = 0; z = 0; }
      pts[3 * f] = x; pts[3 * f + 1] = fl - 0.005; pts[3 * f + 2] = z;
      if (f > 0) {
        var d = Math.hypot(x - pts[3 * f - 3], z - pts[3 * f - 1]);
        var before = Math.floor(acc / 0.5); acc += d;
        if (Math.floor(acc / 0.5) > before) { ticks.push(x, fl - 0.006, z); tickFrames.push(f); }
      }
    }
    return {pts: pts, ticks: new Float32Array(ticks), tickFrames: tickFrames};
  };

  /* a 0.5 m grid on the floor under the room */
  Viewer.prototype._grid = function (sc) {
    var b = sc.box, fl = sc.floor || 0, s = 0.5, out = [];
    var x0 = Math.floor(b[0] / s) * s, x1 = Math.ceil((b[0] + b[3]) / s) * s;
    var z0 = Math.floor(b[2] / s) * s, z1 = Math.ceil((b[2] + b[5]) / s) * s;
    for (var x = x0; x <= x1 + 1e-6; x += s) out.push(x, fl, z0, x, fl, z1);
    for (var z = z0; z <= z1 + 1e-6; z += s) out.push(x0, fl, z, x1, fl, z);
    return new Float32Array(out);
  };

  Viewer.prototype.frameAt = function (t) { return Math.floor(t * (this.scene ? this.scene.fps : 16)); };

  Viewer.prototype._draw = function () {
    var gl = this.gl, sc = this.scene, B = this.bufs; if (!gl || !sc || !B) return;
    var L = this._layout(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    var W = Math.round(L.w * dpr), H = Math.round(L.h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W; this.canvas.height = H;
      this.canvas.style.width = L.w + 'px'; this.canvas.style.height = L.h + 'px';
    }
    var pw = W / L.cols, ph = H / L.rows, self = this;
    var eye = this.cam.eye(), MV = lookAt(eye, this.cam.target, this.cam.up);
    var P = perspective(this.cam.fov, pw / ph, 0.03, 200), NM = nmat(MV);
    var f = this.frameAt(this.t), box = sc.box;
    gl.enable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST);
    gl.clearColor(1, 1, 1, 1);
    gl.scissor(0, 0, W, H); gl.viewport(0, 0, W, H); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.panels.forEach(function (p, i) {
      var cx = i % L.cols, cy = Math.floor(i / L.cols);
      var x = Math.round(cx * pw), y = Math.round(H - (cy + 1) * ph), w = Math.round(pw), h = Math.round(ph);
      gl.viewport(x, y, w, h); gl.scissor(x, y, w, h);
      gl.clearColor(0.985, 0.985, 0.98, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (p.el) {
        p.el.style.left = (cx * L.w / L.cols + 8) + 'px'; p.el.style.top = (cy * L.h / L.rows + 8) + 'px';
      }
      var list = B.bodies[i];
      // room points
      var pp = self.pP; gl.useProgram(pp.p);
      gl.uniform3f(pp.uMin, box[0], box[1], box[2]); gl.uniform3f(pp.uExt, box[3], box[4], box[5]);
      gl.uniformMatrix4fv(pp.uMV, false, MV); gl.uniformMatrix4fv(pp.uP, false, P);
      gl.uniform1f(pp.uPx, self.px * dpr * 0.012); gl.uniform1f(pp.uRef, h);
      gl.uniform1f(pp.uRegion, self.flags.region ? 1 : 0); gl.uniform3f(pp.uRegCol, 0.93, 0.62, 0.10);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.pos); gl.enableVertexAttribArray(pp.aPos);
      gl.vertexAttribPointer(pp.aPos, 3, gl.UNSIGNED_SHORT, true, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.col); gl.enableVertexAttribArray(pp.aCol);
      gl.vertexAttribPointer(pp.aCol, 3, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.reg); gl.enableVertexAttribArray(pp.aReg);
      gl.vertexAttribPointer(pp.aReg, 1, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.drawArrays(gl.POINTS, 0, B.n);
      gl.disableVertexAttribArray(pp.aCol); gl.disableVertexAttribArray(pp.aReg);
      // grid, path, target
      var pd = self.pD; gl.useProgram(pd.p);
      gl.uniformMatrix4fv(pd.uMV, false, MV); gl.uniformMatrix4fv(pd.uP, false, P);
      gl.enableVertexAttribArray(pd.aPos);
      if (self.flags.grid) {
        gl.uniform4f(pd.uCol, 0.55, 0.57, 0.60, 1); gl.uniform1f(pd.uSize, 1); gl.uniform1f(pd.uRound, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, B.grid); gl.vertexAttribPointer(pd.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, B.ng);
      }
      if (self.flags.path) list.forEach(function (pb) {
        var col = hexRgb(pb.body.color || '#2966AD'), nf = Math.min(f + 1, pb.np);
        gl.disable(gl.DEPTH_TEST);
        gl.uniform4f(pd.uCol, col[0], col[1], col[2], 1); gl.uniform1f(pd.uSize, 3.0 * dpr); gl.uniform1f(pd.uRound, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, pb.path); gl.vertexAttribPointer(pd.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.POINTS, 0, nf);
        var nt = 0; while (nt < pb.tickFrames.length && pb.tickFrames[nt] <= f) nt++;
        if (nt > 0) {
          gl.uniform1f(pd.uSize, 8.0 * dpr);
          gl.bindBuffer(gl.ARRAY_BUFFER, pb.ticks); gl.vertexAttribPointer(pd.aPos, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.POINTS, 0, nt);
        }
        gl.enable(gl.DEPTH_TEST);
      });
      if (B.tgt && self.flags.region) {
        gl.disable(gl.DEPTH_TEST);
        gl.uniform4f(pd.uCol, 0.85, 0.45, 0.05, 1); gl.uniform1f(pd.uSize, 11.0 * dpr); gl.uniform1f(pd.uRound, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, B.tgt); gl.vertexAttribPointer(pd.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.uniform4f(pd.uCol, 1, 1, 1, 1); gl.uniform1f(pd.uSize, 5.0 * dpr);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.enable(gl.DEPTH_TEST);
      }
      gl.disableVertexAttribArray(pd.aPos);
      // bodies
      if (list.length) {
        var pm = self.pM; gl.useProgram(pm.p);
        gl.uniformMatrix4fv(pm.uMV, false, MV); gl.uniformMatrix4fv(pm.uP, false, P); gl.uniformMatrix3fv(pm.uNM, false, NM);
        gl.enableVertexAttribArray(pm.aPos); gl.enableVertexAttribArray(pm.aNrm);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.idx);
        var moved = false;
        list.forEach(function (pb) {
          var fb = Math.min(f, pb.body.T - 1), col = hexRgb(pb.body.color || '#2966AD');
          if (fb > 0) moved = true;
          if (pb.frame !== fb) {
            self._pose(pb.body, fb, pb.v, pb.n); pb.frame = fb;
            gl.bindBuffer(gl.ARRAY_BUFFER, pb.pos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pb.v);
            gl.bindBuffer(gl.ARRAY_BUFFER, pb.nrm); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pb.n);
          }
          gl.uniform3f(pm.uCol, col[0], col[1], col[2]); gl.uniform1f(pm.uAlpha, 1);
          gl.bindBuffer(gl.ARRAY_BUFFER, pb.pos); gl.vertexAttribPointer(pm.aPos, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, pb.nrm); gl.vertexAttribPointer(pm.aNrm, 3, gl.FLOAT, false, 0, 0);
          gl.drawElements(gl.TRIANGLES, B.nf, gl.UNSIGNED_SHORT, 0);
        });
        if (self.flags.start && moved) {                 // the initial pose (the person in the image) as a light ghost
          var g = B.ghost || list[0];
          gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
          gl.uniform3f(pm.uCol, 0.62, 0.64, 0.68); gl.uniform1f(pm.uAlpha, 0.45);
          gl.bindBuffer(gl.ARRAY_BUFFER, g.gpos); gl.vertexAttribPointer(pm.aPos, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, g.gnrm); gl.vertexAttribPointer(pm.aNrm, 3, gl.FLOAT, false, 0, 0);
          gl.drawElements(gl.TRIANGLES, B.nf, gl.UNSIGNED_SHORT, 0);
          gl.depthMask(true); gl.disable(gl.BLEND);
        }
        gl.disableVertexAttribArray(pm.aPos); gl.disableVertexAttribArray(pm.aNrm);
      }
    });
    gl.disable(gl.SCISSOR_TEST);
  };

  window.RAViewer = {Viewer: Viewer, getScene: getScene};
})();
