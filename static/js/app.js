/* RoomActor project page: builds the result sections from window.RA_MANIFEST (static/data/manifest.js). */
(function () {
  'use strict';
  var M = window.RA_MANIFEST || {};
  var V = window.RAViewer;

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function $(id) { return document.getElementById(id); }
  function setHTML(id, html) { var e = $(id); if (e && html) e.innerHTML = html; }
  function hide(id) { var e = $(id); if (e) e.style.display = 'none'; }
  function quote(s) { return '“' + s + '”'; }

  /* videos load and play only while they are on screen; a click pauses or resumes one */
  var vio = window.IntersectionObserver ? new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      var v = e.target;
      if (e.isIntersecting) {
        if (!v.getAttribute('src') && v.dataset.src) v.setAttribute('src', v.dataset.src);
        if (!v.dataset.held) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      } else v.pause();
    });
  }, {rootMargin: '200px'}) : null;
  function video(src, poster) {
    var v = el('video', {muted: '', loop: '', playsinline: '', preload: 'none'});
    v.muted = true;
    if (poster) v.setAttribute('poster', poster);
    if (vio) { v.dataset.src = src; vio.observe(v); } else { v.setAttribute('src', src); v.autoplay = true; }
    v.addEventListener('click', function () {
      if (v.paused) { delete v.dataset.held; v.play(); } else { v.dataset.held = '1'; v.pause(); }
    });
    return v;
  }

  function videoCard(c) {
    var pair = c.pair ? el('div', {class: 'pair-labels'}, [el('span', {text: c.pair[0]}), el('span', {text: c.pair[1]})]) : null;
    return el('div', {class: 'card'}, [pair, video(c.video, c.poster), el('div', {class: 'body'}, [
      el('div', {class: 'sent', text: c.sentence ? quote(c.sentence) : (c.title || '')}),
      c.note ? el('div', {class: 'meta', text: c.note}) : null])]);
  }

  /* ---------- motions in photographs ---------- */
  function buildPhotos() {
    var P = M.photos; if (!P || !P.items || !P.items.length) { hide('photos'); return; }
    setHTML('photos-lead', P.lead);
    var tabs = $('photos-tabs'), grid = $('photos-grid'), groups = ['All'];
    P.items.forEach(function (c) { if (groups.indexOf(c.group) < 0) groups.push(c.group); });
    function show(g) {
      Array.prototype.forEach.call(tabs.children, function (b) { b.classList.toggle('on', b.textContent === g); });
      Array.prototype.forEach.call(grid.children, function (card, i) {
        card.style.display = (g === 'All' || P.items[i].group === g) ? '' : 'none';
      });
    }
    groups.forEach(function (g) { var b = el('button', {type: 'button', text: g}); b.onclick = function () { show(g); }; tabs.appendChild(b); });
    P.items.forEach(function (c) { grid.appendChild(videoCard(c)); });
    show('All');
  }

  /* ---------- viewer controls ---------- */
  function controls(viewer, box, opts) {
    opts = opts || {};
    box.innerHTML = '';
    var play = el('button', {type: 'button', text: '❚❚ Pause'});
    var replay = el('button', {type: 'button', text: '↺ Replay'});
    var time = el('input', {type: 'range', class: 'time', min: '0', max: '1000', value: '0', 'aria-label': 'Time'});
    var clock = el('span', {class: 'clock'});
    function chk(key, label, on) {
      var i = el('input', {type: 'checkbox'}); i.checked = on; i.onchange = function () { viewer.setFlag(key, i.checked); };
      viewer.setFlag(key, on);
      return el('label', null, [i, document.createTextNode(' ' + label)]);
    }
    var size = el('input', {type: 'range', min: '1', max: '6', step: '0.25', value: String(viewer.px), 'aria-label': 'Point size'});
    size.oninput = function () { viewer.setPointSize(parseFloat(size.value)); };
    var reset = el('button', {type: 'button', text: 'Reset view'}); reset.onclick = function () { viewer.resetView(); };
    play.onclick = function () {
      viewer.play(!viewer.playing); play.textContent = viewer.playing ? '❚❚ Pause' : '▶ Play';
    };
    replay.onclick = function () { viewer.restart(); viewer.play(true); play.textContent = '❚❚ Pause'; };
    var dragging = false;
    time.oninput = function () {
      dragging = true; viewer.play(false); play.textContent = '▶ Play';
      viewer.setTime(parseFloat(time.value) / 1000 * viewer.duration());
    };
    time.onchange = function () { dragging = false; };
    viewer.onTick = function (t, d) {
      if (!dragging) time.value = String(Math.round(t / d * 1000));
      var T = viewer.frames() / (viewer.scene ? viewer.scene.fps : 16);
      clock.textContent = Math.min(t, T).toFixed(1) + ' s / ' + T.toFixed(1) + ' s';
    };
    [play, replay, time, clock,
      chk('path', 'Pelvis path', true), chk('start', 'Starting pose', true),
      opts.noRegion ? null : chk('region', 'Target region', true), chk('grid', '0.5 m grid', false),
      el('label', null, [document.createTextNode('Point size '), size]), reset].forEach(function (c) { if (c) box.appendChild(c); });
  }

  /* ---------- interactive gallery ---------- */
  function buildGallery() {
    var G = M.interactive; if (!G || !G.items || !G.items.length || !V) { hide('interactive'); return; }
    setHTML('interactive-lead', G.lead);
    var viewer = new V.Viewer($('gal-viewer'), {cols: 1, aspect: 16 / 9});
    if (!viewer.gl) { $('gal-thumbs').style.display = 'none'; return; }
    controls(viewer, $('gal-controls'));
    var th = $('gal-thumbs');
    function open(i) {
      var c = G.items[i];
      Array.prototype.forEach.call(th.children, function (b, j) { b.classList.toggle('on', j === i); });
      V.getScene(c.scene).then(function (sc) {
        // one photograph, several sentences: one panel per sentence, side by side as in the video (stacked on narrow screens),
        // so that motions that stay in place do not overlap
        var n = sc.bodies.length, narrow = $('gal-viewer').clientWidth < 640;
        viewer.cols = n > 1 && !narrow ? n : 1;
        viewer.aspect = n > 1 ? 4 / 3 : 16 / 9;
        viewer.show(sc, n > 1 ? sc.bodies.map(function (b, k) { return {body: k, label: quote(b.label)}; })
          : [{bodies: [0], label: quote(c.sentence)}]);
      }).catch(function (e) { if (window.console) console.error(e); });
    }
    G.items.forEach(function (c, i) {
      var b = el('button', {type: 'button', title: c.sentence}, [el('img', {src: c.thumb, alt: c.sentence, loading: 'lazy'}), el('span', {text: c.label || c.sentence})]);
      b.onclick = function () { open(i); }; th.appendChild(b);
    });
    open(0);
  }

  /* ---------- one photograph, several sentences ---------- */
  function buildMulti() {
    var X = M.multi; if (!X || !X.items || !X.items.length) { hide('multi'); return; }
    setHTML('multi-lead', X.lead);
    var list = $('multi-list');
    X.items.forEach(function (r) {
      var ul = el('ul', {class: 'sents'});
      r.sentences.forEach(function (s) {
        ul.appendChild(el('li', null, [el('span', {class: 'sw', style: 'background:' + s.color}), document.createTextNode(quote(s.text))]));
      });
      list.appendChild(el('div', {class: 'row'}, [
        el('div', {class: 'photo'}, [el('img', {src: r.photo, alt: 'input photograph', loading: 'lazy'}), el('div', {class: 'meta', text: r.meta || ''}), ul]),
        el('div', null, [video(r.video, r.poster)])]));
    });
  }

  /* ---------- comparison ---------- */
  function cell(label, media, cls) {
    return el('div', {class: 'cmp-cell'}, [el('div', {class: 'cmp-label' + (cls ? ' ' + cls : ''), text: label}), media]);
  }
  function syncGroup(vids) {                             // the method videos have one length: play, pause and loop them together
    if (!vids.length) return;
    var lead = vids[0];
    var io = window.IntersectionObserver ? new IntersectionObserver(function (es) {
      var on = es[0].isIntersecting;
      vids.forEach(function (v) { if (on && !lead.dataset.held) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } else v.pause(); });
    }) : null;
    if (io) io.observe(lead); else vids.forEach(function (v) { v.play(); });
    lead.addEventListener('timeupdate', function () {
      vids.forEach(function (v) { if (v !== lead && Math.abs(v.currentTime - lead.currentTime) > 0.12) v.currentTime = lead.currentTime; });
    });
    vids.forEach(function (v) { v.addEventListener('click', function () {
      var paused = lead.paused;
      if (paused) delete lead.dataset.held; else lead.dataset.held = '1';
      vids.forEach(function (w) { if (paused) w.play(); else w.pause(); });
    }); });
  }
  function buildCompare() {
    var C = M.compare; if (!C || !C.groups || !C.groups.length) { hide('compare'); return; }
    setHTML('compare-lead', C.lead);
    var gt = $('cmp-groups'), ct = $('cmp-clips'), vw = $('cmp-video-wrap');
    function openClip(g, k) {
      var clip = C.groups[g].clips[k];
      Array.prototype.forEach.call(ct.children, function (b, j) { b.classList.toggle('on', j === k); });
      vw.innerHTML = '';
      var grid = el('div', {class: 'cmp-grid'}), vids = [];
      grid.appendChild(cell('Input photograph', el('img', {src: clip.input, alt: 'input photograph'}), 'input'));
      clip.panels.forEach(function (p) {
        var v = el('video', {muted: '', loop: '', playsinline: '', preload: 'auto', poster: p.poster});
        v.muted = true; v.setAttribute('src', p.video); vids.push(v);
        grid.appendChild(cell(p.label, v, p.ours ? 'ours' : ''));
      });
      vw.appendChild(grid);
      if (C.video_caption) vw.appendChild(el('p', {class: 'caption', html: C.video_caption}));
      syncGroup(vids);
    }
    function openGroup(g) {
      Array.prototype.forEach.call(gt.children, function (b, j) { b.classList.toggle('on', j === g); });
      ct.innerHTML = '';
      C.groups[g].clips.forEach(function (c, k) {
        var b = el('button', {type: 'button', text: quote(c.sentence)}); b.onclick = function () { openClip(g, k); }; ct.appendChild(b);
      });
      openClip(g, 0);
    }
    C.groups.forEach(function (G, g) { var b = el('button', {type: 'button', text: G.title}); b.onclick = function () { openGroup(g); }; gt.appendChild(b); });
    openGroup(0);
  }

  /* ---------- training data ---------- */
  function buildEngine() {
    var E = M.engine; if (!E || !E.items || !E.items.length) { hide('engine'); return; }
    setHTML('engine-lead', E.lead);
    var list = $('engine-list');
    E.items.forEach(function (r) {
      if (r.heading) list.appendChild(el('h3', {text: r.heading}));
      if (r.text) list.appendChild(el('p', {class: 'lead', html: r.text}));
      var grid = el('div', {class: 'grid engine'});
      if (r.photo) grid.appendChild(el('div', {class: 'card photo-card'}, [el('img', {src: r.photo, alt: 'input photograph', loading: 'lazy'}),
        el('div', {class: 'body'}, [el('div', {class: 'sent', text: 'Input photograph'}), el('div', {class: 'meta', html: r.meta || ''})])]));
      r.clips.forEach(function (c) { grid.appendChild(videoCard(c)); });
      list.appendChild(grid);
    });
  }

  function buildMethod() {
    var H = M.method; if (!H) { hide('method'); return; }
    var img = $('method-img'); img.setAttribute('src', H.img);
    var a = el('a', {href: H.img, title: 'Open the figure at full size'});   // readable on phones
    img.parentNode.insertBefore(a, img); a.appendChild(img);
    (H.cards || []).forEach(function (c) {
      $('method-cards').appendChild(el('div', {class: 'card'}, [el('h3', {text: c.title}), el('p', {html: c.text})]));
    });
  }

  function buildBibtex() {
    var b = $('bib-copy'), t = $('bib-text'); if (!b || !t) return;
    b.onclick = function () {
      var done = function () { b.innerHTML = '<i class="fas fa-check"></i> Copied'; setTimeout(function () { b.innerHTML = '<i class="far fa-copy"></i> Copy'; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.textContent).then(done, function () {});
      else { var r = document.createRange(); r.selectNodeContents(t); var s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
    };
  }

  buildPhotos(); buildGallery(); buildMulti(); buildCompare(); buildEngine(); buildMethod(); buildBibtex();
})();
