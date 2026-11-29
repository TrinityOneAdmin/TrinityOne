(function () {
  var deck = document.getElementById('deck');
  var slides = Array.prototype.slice.call(deck.querySelectorAll('.slide'));
  var prev = document.getElementById('prev');
  var next = document.getElementById('next');
  var count = document.getElementById('count');
  var nav = document.querySelector('.nav');
  var wordmark = document.getElementById('wordmark');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function current() { return Math.max(0, Math.min(slides.length - 1, Math.round(deck.scrollLeft / deck.clientWidth))); }
  function go(i) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    deck.scrollTo({ left: i * deck.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  }
  function update() {
    var i = current();
    count.textContent = (i + 1) + ' / ' + slides.length;
    prev.disabled = i === 0;
    next.disabled = i === slides.length - 1;
    var night = slides[i].classList.contains('night');
    nav.classList.toggle('on-night', night);
    wordmark.classList.toggle('on-night', night);
  }
  prev.addEventListener('click', function () { go(current() - 1); });
  next.addEventListener('click', function () { go(current() + 1); });
  deck.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', function () { deck.scrollTo({ left: current() * deck.clientWidth, behavior: 'auto' }); update(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(current() + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(current() - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1); }
  });
  update();

  /* Network diagrams on slide 5 */
  var NS = 'http://www.w3.org/2000/svg';
  function el(name, attrs) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  var hub = document.querySelector('.diagram.hub svg');
  var web = document.querySelector('.diagram.web svg');
  if (hub) {
    var cx = 120, cy = 100, r = 76, n = 8, pts = [];
    for (var i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / n - Math.PI / 2;
      pts.push([cx + r * 1.3 * Math.cos(a), cy + r * Math.sin(a)]);
    }
    pts.forEach(function (p) { hub.appendChild(el('line', { class: 'edge', x1: cx, y1: cy, x2: p[0], y2: p[1] })); });
    pts.forEach(function (p) { hub.appendChild(el('circle', { class: 'node', cx: p[0], cy: p[1], r: 7 })); });
    hub.appendChild(el('circle', { class: 'node core', cx: cx, cy: cy, r: 12 }));
  }
  if (web) {
    var w = [[40,50],[105,28],[178,44],[210,104],[170,160],[100,172],[38,138],[72,98],[148,98]];
    var links = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,0],[0,7],[7,6],[7,1],[7,8],[8,2],[8,3],[8,4],[8,5],[7,5]];
    links.forEach(function (l) { web.appendChild(el('line', { class: 'edge', x1: w[l[0]][0], y1: w[l[0]][1], x2: w[l[1]][0], y2: w[l[1]][1] })); });
    w.forEach(function (p) { web.appendChild(el('circle', { class: 'node', cx: p[0], cy: p[1], r: 7 })); });
  }

  /* Constellation behind the title and closing slides */
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function isDark() {
    var root = document.documentElement;
    var t = root.getAttribute('data-theme');
    if (t) return t === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function drawNet(canvas) {
    var rect = canvas.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    var W = Math.max(1, rect.width), H = Math.max(1, rect.height);
    canvas.width = W * dpr; canvas.height = H * dpr;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var dark = canvas.getAttribute('data-tone') === 'night' || isDark();
    var line = dark ? '232,174,85' : '60,94,71';
    var dot = dark ? '232,174,85' : '168,103,14';
    var rand = rng(parseInt(canvas.getAttribute('data-seed'), 10) || 1);
    var count = Math.round(Math.min(46, Math.max(18, (W * H) / 26000)));
    var pts = [];
    for (var i = 0; i < count; i++) pts.push([rand() * W, rand() * H]);
    var maxD = Math.min(W, H) * 0.34 + 40;
    ctx.lineWidth = 1;
    for (var a = 0; a < pts.length; a++) {
      for (var b = a + 1; b < pts.length; b++) {
        var dx = pts[a][0] - pts[b][0], dy = pts[a][1] - pts[b][1];
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < maxD) {
          ctx.strokeStyle = 'rgba(' + line + ',' + (0.2 * (1 - d / maxD)).toFixed(3) + ')';
          ctx.beginPath(); ctx.moveTo(pts[a][0], pts[a][1]); ctx.lineTo(pts[b][0], pts[b][1]); ctx.stroke();
        }
      }
    }
    pts.forEach(function (p, idx) {
      ctx.fillStyle = 'rgba(' + dot + ',' + (idx % 7 === 0 ? '0.85' : '0.35') + ')';
      ctx.beginPath(); ctx.arc(p[0], p[1], idx % 7 === 0 ? 3.2 : 2, 0, Math.PI * 2); ctx.fill();
    });
  }
  var canvases = Array.prototype.slice.call(document.querySelectorAll('canvas.net'));
  function drawAll() { canvases.forEach(drawNet); }
  drawAll();
  window.addEventListener('resize', drawAll);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawAll);
})();
