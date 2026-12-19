// 都市マップ（SVG）：描画、タップ選択、ドラッグでスクロール、ピンチ・ホイールで拡大

const NS = 'http://www.w3.org/2000/svg';
const MAP_W = 100, MAP_H = 100, PAD = 6;
const MAX_ZOOM = 3;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

export function createMap(svg, game, onSelect) {
  const full = { x: -PAD, y: -PAD, w: MAP_W + PAD * 2, h: MAP_H + PAD * 2 };
  let base = { ...full };   // 画面の縦横比に合わせた全体表示
  let view = { ...full };
  let selected = null;

  // ---------- 描画 ----------
  svg.innerHTML = '';
  el('rect', { x: -50, y: -50, width: 200, height: 200, fill: '#3d5236' }, svg);
  // 川（雰囲気づけの飾り）
  const rivers = el('g', { fill: 'none', stroke: '#4f86a8', 'stroke-width': 1.6, 'stroke-linecap': 'round', opacity: .75 }, svg);
  el('path', { d: 'M2 26 C14 20 22 24 32 22 S48 20 56 24 S74 22 96 22' }, rivers);                    // 黄河
  el('path', { d: 'M2 82 C10 84 20 76 30 84 S44 86 52 82 S64 86 72 84 S86 80 98 74' }, rivers);      // 長江
  el('path', { d: 'M22 48 C30 52 38 58 44 62 S52 74 52 82', 'stroke-width': 1 }, rivers);            // 漢水

  const roads = el('g', { stroke: '#c9b48a', 'stroke-width': .7, 'stroke-dasharray': '1.6 1', opacity: .8 }, svg);
  const done = new Set();
  for (const c of Object.values(game.cities)) {
    for (const n of c.neighbors) {
      const key = [c.id, n].sort().join('-');
      const d = game.cities[n];
      if (done.has(key) || !d) continue;
      done.add(key);
      el('line', { x1: c.x, y1: c.y, x2: d.x, y2: d.y, 'data-road': key }, roads);
    }
  }

  // 出陣中の部隊の矢印
  const marches = el('g', { 'stroke-width': 1.4, 'stroke-linecap': 'round', fill: 'none' }, svg);

  const layer = el('g', {}, svg);
  const nodes = {};
  for (const c of Object.values(game.cities)) {
    const g = el('g', { class: 'city', 'data-id': c.id, transform: `translate(${c.x} ${c.y})` }, layer);
    el('circle', { r: 6, fill: 'transparent' }, g);                       // 押しやすくする当たり範囲
    const ring = el('rect', { x: -4.2, y: -4.2, width: 8.4, height: 8.4, rx: 1.2, fill: 'none', stroke: '#fff', 'stroke-width': .8, opacity: 0 }, g);
    const body = el('rect', { x: -3, y: -3, width: 6, height: 6, rx: .8, stroke: '#1b1712', 'stroke-width': .6 }, g);
    const label = el('text', { y: 7.4, 'text-anchor': 'middle', 'font-size': 3.6 }, g);
    label.textContent = c.name;
    // 自勢力の都市の命令状況（未＝金の点、済＝印なし）
    const mark = el('circle', { cx: 3.4, cy: -3.4, r: 1.5, fill: '#f4d38a', stroke: '#1b1712', 'stroke-width': .5 }, g);
    nodes[c.id] = { g, ring, body, mark };
  }

  function refresh() {
    const nb = selected ? new Set(game.cities[selected].neighbors) : new Set();
    for (const id in nodes) {
      const c = game.cities[id], n = nodes[id];
      n.body.setAttribute('fill', c.owner ? game.factions[c.owner].color : '#888');
      n.ring.setAttribute('opacity', id === selected ? 1 : nb.has(id) ? .45 : 0);
      n.mark.setAttribute('visibility', c.owner === game.player && !game.acted[id] ? 'visible' : 'hidden');
    }
    marches.innerHTML = '';
    for (const a of game.armies) {
      const s = game.cities[a.from], t = game.cities[a.to];
      const len = Math.hypot(t.x - s.x, t.y - s.y), ux = (t.x - s.x) / len, uy = (t.y - s.y) / len;
      const col = game.factions[a.faction].color, ex = t.x - ux * 5.5, ey = t.y - uy * 5.5;
      el('line', { x1: s.x + ux * 5, y1: s.y + uy * 5, x2: ex - ux * 2, y2: ey - uy * 2, stroke: col }, marches);
      el('polygon', { points: `${ex},${ey} ${ex - ux * 3 - uy * 2},${ey - uy * 3 + ux * 2} ${ex - ux * 3 + uy * 2},${ey - uy * 3 - ux * 2}`,
        fill: col, stroke: '#1b1712', 'stroke-width': .4 }, marches);
    }
    for (const line of roads.children) {
      const [a, b] = line.dataset.road.split('-');
      const on = selected && (a === selected || b === selected);
      line.setAttribute('stroke', on ? '#ffe7a8' : '#c9b48a');
      line.setAttribute('stroke-width', on ? 1.1 : .7);
    }
  }

  // ---------- 表示範囲 ----------
  function apply() { svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`); }
  function clamp() {
    view.w = Math.min(base.w, Math.max(base.w / MAX_ZOOM, view.w));
    view.h = view.w * base.h / base.w;
    view.x = Math.min(base.x + base.w - view.w, Math.max(base.x, view.x));
    view.y = Math.min(base.y + base.h - view.h, Math.max(base.y, view.y));
  }
  function fit() {
    const r = svg.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const zoom = base.w / view.w, cx = view.x + view.w / 2, cy = view.y + view.h / 2;
    // 地図全体が収まるよう、余った方向に余白を足す
    const aspect = r.width / r.height;
    base = { ...full };
    if (aspect > full.w / full.h) { base.w = full.h * aspect; base.x = full.x - (base.w - full.w) / 2; }
    else { base.h = full.w / aspect; base.y = full.y - (base.h - full.h) / 2; }
    view.w = base.w / zoom; view.h = base.h / zoom;
    view.x = cx - view.w / 2; view.y = cy - view.h / 2;
    clamp(); apply();
  }
  function toMap(clientX, clientY) {
    const r = svg.getBoundingClientRect();
    return { x: view.x + (clientX - r.left) / r.width * view.w, y: view.y + (clientY - r.top) / r.height * view.h };
  }
  function zoomAt(clientX, clientY, factor) {
    const p = toMap(clientX, clientY);
    const w = Math.min(base.w, Math.max(base.w / MAX_ZOOM, view.w / factor));
    const k = w / view.w;
    view.x = p.x - (p.x - view.x) * k; view.y = p.y - (p.y - view.y) * k;
    view.w = w; clamp(); apply();
  }

  // ---------- 操作 ----------
  const ptrs = new Map();
  let moved = 0, pinch = null;
  svg.addEventListener('pointerdown', e => {
    svg.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) moved = 0;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      moved = 99;
    }
  });
  svg.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      const r = svg.getBoundingClientRect();
      view.x -= dx / r.width * view.w; view.y -= dy / r.height * view.h;
      clamp(); apply();
    } else if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
      pinch.d = d;
    }
  });
  const up = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0 && moved < 8 && e.type === 'pointerup') {
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.city');
      select(hit ? hit.dataset.id : null);
    }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  new ResizeObserver(fit).observe(svg);

  function select(id) {
    selected = id;
    refresh();
    onSelect(id);
  }

  refresh();
  fit();
  return { select, refresh };
}
