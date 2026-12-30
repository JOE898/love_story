/* ============================================================
   2026 · 我们走过的地方 —— 旅行地图页脚本
   数据：
     data/content.json      主站唯一数据源（文字/照片），筛出 2026 年的页面
     data/travel-2026.json  只存地图坐标，按页面 id（退而按 title）匹配
   地图：Leaflet 1.9.4（vendor 本地）+ 高德底图（GCJ-02）
   原生 JS，ES2019 及以下，无模块；动态内容一律 textContent
   ============================================================ */
(function () {
  'use strict';

  var YEAR = 2026;
  var TILE_URL = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
  var FOCUS_ZOOM = 9;              // 点卡片后飞到的缩放级别（城市级）
  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];

  var map = null;
  var markers = {};                // n -> L.marker
  var items = [];
  var activeN = 0;
  var scrollLockUntil = 0;         // 程序滚动期间不让滚动监听抢高亮

  /* ---------------- 小工具 ---------------- */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text !== undefined && text !== null) { node.textContent = text; }
    return node;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isDesktop() {
    return window.matchMedia && window.matchMedia('(min-width: 900px)').matches;
  }
  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // "2026.1.2" / "2026-01-02" / "2026/1/2" -> {y,m,d,key}
  function parseDate(str) {
    var m = /^\s*(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})/.exec(str || '');
    if (!m) { return null; }
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) { return null; }
    return { y: y, m: mo, d: d, key: y * 10000 + mo * 100 + d };
  }
  function fmtDate(p) {
    var wd = new Date(p.y, p.m - 1, p.d).getDay();
    return p.y + '.' + pad2(p.m) + '.' + pad2(p.d) + ' · 周' + WEEK[wd];
  }

  // 两点球面直线距离（公里）
  function haversine(a, b) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  function getJSON(url) {
    return fetch(url + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) { throw new Error(url + ' HTTP ' + r.status); }
      return r.json();
    });
  }

  /* ---------------- 数据：筛 2026 + 匹配坐标 ---------------- */
  function collect(content, travel) {
    var byId = {}, byTitle = {};
    (travel.places || []).forEach(function (p) {
      if (p.id) { byId[p.id] = p; }
      if (p.title) { byTitle[p.title] = p; }
    });

    var list = [];
    (content.pages || []).forEach(function (page, idx) {
      var d = parseDate(page.date);
      if (!d || d.y !== YEAR) { return; }
      var loc = byId[page.id] || byTitle[page.title] || null;
      var ok = loc && isFinite(loc.lat) && isFinite(loc.lng) &&
        Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180;
      list.push({
        page: page,
        date: d,
        order: idx,
        loc: ok ? { lat: +loc.lat, lng: +loc.lng } : null,
        place: (loc && loc.place) || page.title || ''
      });
    });
    list.sort(function (a, b) { return (a.date.key - b.date.key) || (a.order - b.order); });
    list.forEach(function (it, i) { it.n = i + 1; });
    return list;
  }

  /* ---------------- 顶部统计 ---------------- */
  function renderStats(list) {
    var box = document.getElementById('t-stats');
    while (box.firstChild) { box.removeChild(box.firstChild); }

    var placeSet = {}, monthSet = {}, km = 0, prev = null, placeCount = 0, monthCount = 0;
    list.forEach(function (it) {
      if (!monthSet[it.date.m]) { monthSet[it.date.m] = 1; monthCount++; }
      if (!it.loc) { return; }
      if (!placeSet[it.place]) { placeSet[it.place] = 1; placeCount++; }
      if (prev) { km += haversine(prev, it.loc); }
      prev = it.loc;
    });

    function stat(num, label) {
      var s = el('div', 't-stat');
      s.appendChild(el('b', null, num));
      s.appendChild(el('span', null, label));
      box.appendChild(s);
    }
    stat(String(list.length), '段旅程');
    stat(String(placeCount), '个地方');
    stat(String(monthCount), '个月份');
    stat(Math.round(km).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','), '公里·直线');
  }

  /* ---------------- 时间线 ---------------- */
  function buildCard(it) {
    var page = it.page;
    var card = el('article', 't-card');
    card.id = 'trip-' + it.n;
    card.tabIndex = 0;
    card.setAttribute('data-n', String(it.n));
    card.setAttribute('aria-label', '第 ' + it.n + ' 站：' + (page.title || it.place));

    card.appendChild(el('div', 't-card-num', String(it.n)));

    if (page.image) {
      var ph = el('div', 't-card-photo');
      var img = el('img');
      img.src = page.image;
      img.alt = page.title || it.place;
      img.loading = 'lazy';
      img.decoding = 'async';
      ph.appendChild(img);
      if (it.place) { ph.appendChild(el('div', 't-card-place', '📍 ' + it.place)); }
      card.appendChild(ph);
    }

    var body = el('div', 't-card-body');
    body.appendChild(el('div', 't-card-date', fmtDate(it.date)));
    body.appendChild(el('h2', 't-card-title', page.title || it.place));
    if (page.text) { body.appendChild(el('p', 't-card-text', page.text)); }
    if (!it.loc) { body.appendChild(el('div', 't-card-nomap', '（这一站还没在地图上标注）')); }
    card.appendChild(body);

    card.addEventListener('click', function () { focusTrip(it.n, 'card'); });
    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusTrip(it.n, 'card'); }
    });
    return card;
  }

  function renderTimeline(list) {
    var root = document.getElementById('t-timeline');
    while (root.firstChild) { root.removeChild(root.firstChild); }

    if (!list.length) {
      var empty = el('div', 't-error');
      empty.appendChild(el('p', null, YEAR + ' 年还没有旅行记录，去后台添加日期为 ' + YEAR + '.x.x 的页面吧'));
      root.appendChild(empty);
      return;
    }

    var curMonth = 0, ul = null;
    list.forEach(function (it) {
      if (it.date.m !== curMonth) {
        curMonth = it.date.m;
        root.appendChild(el('h3', 't-month', curMonth + ' 月'));
        ul = el('div', 't-list');
        root.appendChild(ul);
      }
      ul.appendChild(buildCard(it));
    });

    // 卡片入场动效
    var cards = root.querySelectorAll('.t-card');
    if (!('IntersectionObserver' in window) || reducedMotion()) {
      Array.prototype.forEach.call(cards, function (c) { c.classList.add('is-in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    Array.prototype.forEach.call(cards, function (c) { io.observe(c); });
  }

  /* ---------------- 地图 ---------------- */
  function pinIcon(n) {
    var pin = el('div', 't-pin', String(n));
    return L.divIcon({ className: 't-marker', html: pin, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
  }

  function popupContent(it) {
    var box = el('div', 't-pop');
    if (it.page.image) {
      var img = el('img');
      img.src = it.page.image;
      img.alt = '';
      box.appendChild(img);
    }
    box.appendChild(el('div', 't-pop-date', fmtDate(it.date)));
    box.appendChild(el('div', 't-pop-title', it.n + ' · ' + (it.page.title || it.place)));
    box.appendChild(el('div', 't-pop-more', '查看这一站 ↓'));
    box.addEventListener('click', function () { scrollToCard(it.n); });
    return box;
  }

  function locatedItems() {
    return items.filter(function (it) { return !!it.loc; });
  }

  function fitAll(animate) {
    var pts = locatedItems().map(function (it) { return [it.loc.lat, it.loc.lng]; });
    if (!map || !pts.length) { return; }
    if (pts.length === 1) { map.setView(pts[0], FOCUS_ZOOM, { animate: !!animate }); return; }
    map.fitBounds(pts, { padding: [36, 36], maxZoom: FOCUS_ZOOM, animate: !!animate });
  }

  function initMap() {
    var wrap = document.querySelector('.t-map-wrap');
    if (!window.L) { wrap.hidden = true; return; }       // Leaflet 加载失败：只留时间线

    var pts = locatedItems();
    if (!pts.length) { wrap.hidden = true; return; }

    map = L.map('map', {
      zoomControl: true,
      scrollWheelZoom: isDesktop(),
      worldCopyJump: false,
      minZoom: 3,
      maxZoom: 18
    });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');

    // 底图 + 失败提示
    var loaded = 0, failed = 0;
    var tiles = L.tileLayer(TILE_URL, { subdomains: '1234', maxZoom: 18, attribution: '© 高德地图' });
    tiles.on('tileload', function () { loaded++; });
    tiles.on('tileerror', function () { failed++; });
    tiles.addTo(map);
    setTimeout(function () {
      if (loaded === 0 && failed > 0) { document.getElementById('t-map-note').hidden = false; }
    }, 8000);

    // 路线：白色描边 + 粉色虚线，按时间顺序连线
    var line = pts.map(function (it) { return [it.loc.lat, it.loc.lng]; });
    if (line.length > 1) {
      L.polyline(line, { color: '#ffffff', weight: 7, opacity: 0.75, interactive: false }).addTo(map);
      L.polyline(line, { color: '#d6589c', weight: 3, opacity: 0.95, dashArray: '7 9', interactive: false }).addTo(map);
    }

    // 编号标记（后面的站在上层）
    pts.forEach(function (it) {
      var mk = L.marker([it.loc.lat, it.loc.lng], {
        icon: pinIcon(it.n),
        title: it.n + ' · ' + (it.page.title || it.place),
        riseOnHover: true,
        zIndexOffset: it.n
      });
      mk.bindPopup(popupContent(it), { closeButton: false, autoPanPadding: [24, 24], maxWidth: 200 });
      mk.on('click', function () {
        setActive(it.n);
        scrollToCard(it.n);
      });
      mk.addTo(map);
      markers[it.n] = mk;
    });

    // 「看全部」按钮
    var FitCtl = L.Control.extend({
      options: { position: 'topright' },
      onAdd: function () {
        var b = L.DomUtil.create('button', 't-fit-btn');
        b.type = 'button';
        b.textContent = '看全部';
        L.DomEvent.disableClickPropagation(b);
        L.DomEvent.on(b, 'click', function (e) {
          L.DomEvent.preventDefault(e);
          map.closePopup();
          fitAll(true);
        });
        return b;
      }
    });
    map.addControl(new FitCtl());

    fitAll(false);
  }

  /* ---------------- 联动 ---------------- */
  function setActive(n) {
    if (n === activeN) { return; }
    var old = document.getElementById('trip-' + activeN);
    if (old) { old.classList.remove('is-active'); }
    if (markers[activeN]) {
      var oi = markers[activeN].getElement();
      if (oi) { oi.classList.remove('is-active'); }
    }
    activeN = n;
    var card = document.getElementById('trip-' + n);
    if (card) { card.classList.add('is-active'); }
    if (markers[n]) {
      var ni = markers[n].getElement();
      if (ni) { ni.classList.add('is-active'); }
    }
  }

  // 点卡片：地图飞过去并打开弹窗
  function focusTrip(n, from) {
    setActive(n);
    var mk = markers[n];
    if (!map || !mk) { return; }
    var ll = mk.getLatLng();
    var zoom = Math.max(map.getZoom(), FOCUS_ZOOM);
    if (reducedMotion()) {
      map.setView(ll, zoom, { animate: false });
      mk.openPopup();
      return;
    }
    map.once('moveend', function () { mk.openPopup(); });
    map.flyTo(ll, zoom, { duration: 0.9 });
    if (from === 'card' && !isDesktop()) {
      // 手机上确保这张卡片不被吸顶地图挡住
      var r = document.getElementById('trip-' + n).getBoundingClientRect();
      var mapBottom = document.querySelector('.t-map-wrap').getBoundingClientRect().bottom;
      if (r.top < mapBottom) { scrollToCard(n); }
    }
  }

  // 文档内绝对位置（用 offsetTop 链，避开入场动效 transform 的干扰）
  function absTop(node) {
    var y = 0;
    while (node) { y += node.offsetTop; node = node.offsetParent; }
    return y;
  }

  function scrollToCard(n) {
    var card = document.getElementById('trip-' + n);
    if (!card) { return; }
    card.classList.add('is-in');
    var offset = 16;
    if (!isDesktop()) {
      var wrap = document.querySelector('.t-map-wrap');
      if (wrap && !wrap.hidden) { offset += wrap.offsetHeight; }
    }
    var top = absTop(card) - offset;
    scrollLockUntil = Date.now() + 1000;
    window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // 滚动时：找「视线焦点线」所在的卡片，高亮对应标记；标记不在视野内就平移过去
  function onScroll() {
    if (Date.now() < scrollLockUntil) { return; }
    var cards = document.querySelectorAll('.t-card');
    if (!cards.length) { return; }
    var top = 0;
    if (!isDesktop()) {
      var wrap = document.querySelector('.t-map-wrap');
      if (wrap && !wrap.hidden) { top = wrap.getBoundingClientRect().bottom; }
    }
    var focusY = top + (window.innerHeight - top) * 0.35;
    var hit = 0;
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].getBoundingClientRect();
      if (r.top <= focusY && r.bottom >= focusY) { hit = +cards[i].getAttribute('data-n'); break; }
    }
    if (!hit || hit === activeN) { return; }
    setActive(hit);
    var mk = markers[hit];
    if (map && mk && !map.getBounds().pad(-0.1).contains(mk.getLatLng())) {
      map.panTo(mk.getLatLng(), { animate: !reducedMotion() });
    }
  }

  function bindScroll() {
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) { return; }
      ticking = true;
      setTimeout(function () { ticking = false; onScroll(); }, 80);
    }, { passive: true });
  }

  /* ---------------- 失败卡 ---------------- */
  function showError(err) {
    if (window.console) { console.error(err); }
    var root = document.getElementById('t-timeline');
    while (root.firstChild) { root.removeChild(root.firstChild); }
    var box = el('div', 't-error');
    box.appendChild(el('p', null, '旅行记录没加载出来，可能是网络开小差了'));
    var btn = el('button', 't-retry', '再试一次');
    btn.type = 'button';
    btn.addEventListener('click', function () { window.location.reload(); });
    box.appendChild(btn);
    root.appendChild(box);
    document.querySelector('.t-map-wrap').hidden = true;
  }

  /* ---------------- 启动 ---------------- */
  function start() {
    Promise.all([getJSON('data/content.json'), getJSON('data/travel-2026.json')])
      .then(function (res) {
        var content = res[0], travel = res[1] || {};
        if (travel.title) {
          document.getElementById('t-title').textContent = travel.title;
          document.title = travel.title;
        }
        if (travel.subtitle) { document.getElementById('t-subtitle').textContent = travel.subtitle; }

        items = collect(content, travel);
        renderStats(items);
        renderTimeline(items);
        initMap();
        bindScroll();
      })
      .catch(showError);
  }

  start();
})();
