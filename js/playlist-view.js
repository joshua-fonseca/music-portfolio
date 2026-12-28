// FL-style playlist viewer: a pattern/sample/automation list on the left, and the
// playlist (track headers, bar ruler, clips) drawn on a canvas, with custom scrollbars. One arrangement shows at a
// time, chosen in the dropdown above the list.
// Click (shift+click for several) to select tracks, patterns, samples and automations; colours
// come from the shared colour state (colour-state.js), so edits show up here straight away.
import { DEFAULT_COLOUR } from './colour-state.js';

const HEAD_W = 96;   // track header column, px
const RULER_H = 22;  // bar-number ruler, px

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rgbCss = (c, k = 1, add = 0) =>
  `rgb(${[c.r, c.g, c.b].map((x) => clamp(Math.round(x * k + add), 0, 255)).join(',')})`;

// How FL draws a clip from its stored colour c. Measured pixel by pixel from FL 25
// screenshots of nine clips with known colours (title bar rows are within about 0-6
// of 255 on average, 12 at worst; the body is within about 5 for most colours):
//   body        = 0.477*c - 7.3  (so very dark colours come out almost black)
//   title bar   = 1px edge (0.77*c); 1px highlight (c + lift, capped at 255, where
//                 lift = 0.2*(brightness-45)); a gradient from min(0.911*c + 0.135*avg - 6.3, 228)
//                 down to min(0.926*c + 0.044*avg - 5.9, 221); a last row at min(c+10,255)-16; 1px edge
//                 (gradient refitted on 25 more clips from the att4 and Velvet label-test projects:
//                 rms error about 2 per channel, 5-7 at worst)
//   notes/waves = a lighter tint of c (about c+72)
// The saved file always gets the exact picked colour; this is only the preview.
export function shadeClip(c) {
  const avg = (c.r + c.g + c.b) / 3, lift = Math.max(0, 0.2 * (avg - 45));
  const bar = (a, b, g, max) => rgbCss({ r: Math.min(a * c.r + b * avg + g, max), g: Math.min(a * c.g + b * avg + g, max), b: Math.min(a * c.b + b * avg + g, max) });
  return {
    body: rgbCss(c, 0.477, -7.3), edge: rgbCss(c, 0.77), highlight: rgbCss(c, 1, lift),
    barTop: bar(0.911, 0.135, -6.3, 228), barBottom: bar(0.926, 0.044, -5.9, 221),
    last: rgbCss({ r: Math.min(c.r + 10, 255), g: Math.min(c.g + 10, 255), b: Math.min(c.b + 10, 255) }, 1, -16),
    mark: rgbCss(c, 1, 72),
    text: rgbCss(darkHue(c)),
  };
}
// hue (0..6) of a colour, and hue/saturation/value back to a colour
function hue6(c) {
  const mx = Math.max(c.r, c.g, c.b), d = mx - Math.min(c.r, c.g, c.b);
  if (!d) return 0;
  return mx === c.r ? ((c.g - c.b) / d + 6) % 6 : mx === c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4;
}
function hsv(h, sat, v) {
  const f = (n) => { const k = (n + h) % 6; return v * 255 * (1 - sat * Math.max(0, Math.min(k, 4 - k, 1))); };
  return { r: f(5), g: f(3), b: f(1) };
}
// label colour on bright clips: FL uses near-black with a faint tint of the clip's hue
function darkHue(c, v = 0.12) { return hsv(hue6(c), 1, v); }
const brightness = (c) => (c.r * 299 + c.g * 587 + c.b * 114) / 1000;
// FL clip and track-header labels: dark text on bright colours, light text on the rest. Fitted to 23
// colours seen in FL 25. Green counts for far more than in the usual brightness formula: a pink such as
// #e65f91 keeps white text while a green or purple of the same ordinary brightness gets dark text.
// With these weights the white-text samples reach 132 and the dark-text ones start at 142.
const LABEL_CUTOFF = 137;
const isLight = (c) => 0.21 * c.r + 0.63 * c.g + 0.16 * c.b > LABEL_CUTOFF;
// Light label colour, measured in FL 25: white from brightness about 50 up. On darker
// clips FL tints the label with the clip's hue: a faint tint on patterns (up to saturation
// 0.22), a strong one on audio clips (about 0.6, e.g. a dark vocals clip gets a blue label).
function lightLabel(c, kind) {
  const b = brightness(c);
  const sat = kind === 'pattern' ? 0.22 * clamp((48 - b) / 8, 0, 1) : b < 48 ? 0.6 : 0;
  return sat ? rgbCss(hsv(hue6(c), sat, kind === 'pattern' ? 0.97 : 1)) : '#ffffff';
}

const ICONS = {
  patterns: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="3" y="5" width="18" height="14" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 5v14M12 5v14M16 5v14" stroke="currentColor" stroke-width="1.4"/><rect x="6.6" y="5" width="2.8" height="8" /><rect x="10.6" y="5" width="2.8" height="8"/><rect x="14.6" y="5" width="2.8" height="8"/></svg>',
  samples: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h1M6 8v8M9 4v16M12 7v10M15 9v6M18 6v12M21 12h-1"/></svg>',
  automations: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 19L19 5"/><circle cx="5" cy="19" r="2.2" fill="currentColor"/><circle cx="19" cy="5" r="2.2" fill="currentColor"/></svg>',
};
const TAB_LABEL = { patterns: 'patterns', samples: 'samples', automations: 'automations' };

// small deterministic random so placeholder "notes" don't change between redraws
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// custom scrollbar: `el` holds one .pv-thumb. get() -> {pos, view, total} in px.
function scrollbar(el, axis, get, set, signal) {
  const thumb = el.querySelector('.pv-thumb');
  const horiz = axis === 'x';
  const metrics = () => {
    const { pos, view, total } = get();
    const track = horiz ? el.clientWidth : el.clientHeight;
    const len = clamp((view / Math.max(total, 1)) * track, 28, track);
    const max = Math.max(total - view, 0);
    return { pos, view, total, track, len, max, free: track - len };
  };
  const update = () => {
    const m = metrics();
    const off = m.max ? (m.pos / m.max) * m.free : 0;
    thumb.style[horiz ? 'width' : 'height'] = m.len + 'px';
    thumb.style[horiz ? 'left' : 'top'] = off + 'px';
    el.classList.toggle('is-idle', m.max <= 0);
  };
  thumb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    thumb.setPointerCapture(e.pointerId);
    const start = horiz ? e.clientX : e.clientY, m = metrics(), p0 = m.pos;
    const move = (ev) => {
      const d = (horiz ? ev.clientX : ev.clientY) - start;
      set(clamp(p0 + (m.free ? (d / m.free) * m.max : 0), 0, m.max));
    };
    const up = () => { thumb.removeEventListener('pointermove', move); thumb.removeEventListener('pointerup', up); };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', up);
  }, { signal });
  el.addEventListener('pointerdown', (e) => { // click on the empty track: jump a page
    if (e.target !== el) return;
    const m = metrics(), r = el.getBoundingClientRect();
    const click = horiz ? e.clientX - r.left : e.clientY - r.top;
    const off = m.max ? (m.pos / m.max) * m.free : 0;
    set(clamp(m.pos + (click < off ? -m.view : m.view) * 0.9, 0, m.max));
  }, { signal });
  return update;
}

export function mountViewer(host, model, opts) {
  const ac = new AbortController();
  const { signal } = ac;
  const tpb = model.ticksPerBar || 384;

  // ----- what to show: one arrangement, set by useArrangement below
  let arrIndex, arr, items, rows, endTick;
  const padTicks = tpb * 8;
  // a track's key in the colour state counts on through every arrangement's tracks; its number starts again in each
  const trackKey = (n) => arr.trackOffset + n, trackNo = (key) => key - arr.trackOffset;
  const chanOf = (i) => model.channels.get(i.ref);
  const kindOf = (it) => (it.kind === 'pattern' ? 'pattern' : chanOf(it)?.type === 5 ? 'automation' : 'sample');
  const { state, onSelect = () => {}, onArrangement = () => {} } = opts;
  const entityKind = (it) => (it.kind === 'pattern' ? 'pattern' : 'channel'); // which colour an item uses
  const colourOf = (it) => state.get(entityKind(it), it.ref);
  // names come from the editing state, so a rename shows straight away; FL's default when there is none
  // (spelt as FL does for tracks, so the header, the rename box and the left panel agree)
  const displayName = (kind, key) => state.getName(kind, key) || (kind === 'track' ? 'Track ' + trackNo(key) : (kind === 'pattern' ? 'pattern ' : 'channel ') + key);
  const nameOf = (it) => displayName(entityKind(it), it.ref);

  // list pane entries: only things placed on a track (unplaced ones stay hidden)
  let lists;
  function useArrangement(i) {
    arrIndex = i; arr = model.arrangements[i]; items = arr.items;
    const lastRow = Math.max(...items.map((it) => it.track), ...arr.tracks.filter((t) => t.name).map((t) => t.index), 1);
    rows = Math.max(Math.min(lastRow + 1, arr.tracks.length), 10);
    endTick = Math.max(...items.map((it) => it.start + it.length), tpb * 4);
    lists = { patterns: new Map(), samples: new Map(), automations: new Map() };
    for (const it of items) {
      const k = kindOf(it);
      const tab = k === 'pattern' ? 'patterns' : k === 'automation' ? 'automations' : 'samples';
      if (!lists[tab].has(it.ref)) lists[tab].set(it.ref, { ref: it.ref, kind: entityKind(it), type: k });
    }
  }
  useArrangement(model.current);

  // ----- selection: what is selected is a set of "things with a colour" (a track, a pattern, a channel)
  const selected = new Map(); // "kind:key" -> { kind, key, type, name }, in the order they were picked
  const selKey = (kind, key) => `${kind}:${key}`;
  const isSel = (kind, key) => selected.has(selKey(kind, key));
  const entityOf = (it) => ({ kind: entityKind(it), key: it.ref, type: kindOf(it) });
  const trackEntity = (n) => ({ kind: 'track', key: trackKey(n), type: 'track' });
  const withName = (ent) => ({ ...ent, name: displayName(ent.kind, ent.key) }); // names are looked up when read, so a rename shows
  function changeSelection(fn) {
    fn();
    onSelect();
    refresh();
  }
  function select(ent, additive) {
    changeSelection(() => {
      const k = selKey(ent.kind, ent.key);
      if (additive) { if (!selected.delete(k)) selected.set(k, ent); }
      else { selected.clear(); selected.set(k, ent); }
    });
  }
  const clearSelection = () => { if (selected.size) changeSelection(() => selected.clear()); };

  // ----- box select: drag on the empty grid (or on a clip) to pick every clip the box touches
  let marquee = null; // { a, b } corners in content coordinates (they stay put when the view scrolls), px = pointer's x on the canvas
  const marqueeBox = () => ({ x0: Math.min(marquee.a.cx, marquee.b.cx), x1: Math.max(marquee.a.cx, marquee.b.cx), y0: Math.min(marquee.a.cy, marquee.b.cy), y1: Math.max(marquee.a.cy, marquee.b.cy) });
  const tracksInBox = (m) => { // track numbers whose rows the box touches
    const out = [];
    const lastShown = Math.min(rows, arr.tracks.length); // never a track the playlist doesn't draw
    for (let n = Math.max(1, Math.floor(m.y0 / rowH) + 1); n <= Math.min(lastShown, Math.floor(m.y1 / rowH) + 1); n++) out.push(n);
    return out;
  };
  const clipRect = (it) => ({ x: it.start * ppt, y: (it.track - 1) * rowH + 1, w: Math.max(2, it.length * ppt), h: rowH - 2 }); // content space
  const clipsInBox = (m) => items.filter((it) => {
    if (it.track < 1 || it.track > rows) return false;
    const c = clipRect(it);
    return c.x < m.x1 && c.x + c.w > m.x0 && c.y < m.y1 && c.y + c.h > m.y0;
  });

  // ----- DOM
  host.innerHTML = `
    <div class="pv">
      <div class="pv-list">
        <div class="pv-arr"><select class="pv-arr__select" aria-label="arrangement"></select></div>
        <div class="pv-tabs" role="tablist" aria-label="project items">
          ${Object.keys(ICONS).map((k) => `<button type="button" role="tab" class="pv-tab" data-tab="${k}" aria-label="${TAB_LABEL[k]}" title="${TAB_LABEL[k]}">${ICONS[k]}</button>`).join('')}
        </div>
        <div class="pv-listbody">
          <ul class="pv-items" role="listbox" tabindex="0"></ul>
          <div class="pv-vscroll pv-lscroll" aria-hidden="true"><div class="pv-thumb"></div></div>
        </div>
      </div>
      <div class="pv-resize" role="separator" aria-orientation="vertical" aria-label="resize the list panel (drag, or use the left and right arrow keys)" tabindex="0"></div>
      <div class="pv-main">
        <div class="pv-top">
          <div class="pv-hscroll" aria-hidden="true"><div class="pv-thumb"></div></div>
          <button type="button" class="pv-vtheme"></button>
        </div>
        <div class="pv-playlist">
          <canvas class="pv-canvas" role="img" aria-label="playlist"></canvas>
          <div class="pv-rail">
            <button type="button" class="pv-full"></button>
            <div class="pv-vscroll" aria-hidden="true"><div class="pv-thumb"></div></div>
          </div>
        </div>
      </div>
    </div>`;
  const $ = (s) => host.querySelector(s);
  const canvas = $('.pv-canvas'), ctx = canvas.getContext('2d');
  const listEl = $('.pv-items');

  const arrSelect = $('.pv-arr__select');
  model.arrangements.forEach((a, i) => arrSelect.add(new Option(a.name || `arrangement ${i + 1}`, i))); // names come from the file: set as text
  const showArrName = () => { arrSelect.value = String(arrIndex); arrSelect.title = 'arrangement: ' + arrSelect.selectedOptions[0].text; }; // the full name on hover, as a long one is cut off
  showArrName();
  arrSelect.addEventListener('change', () => showArrangement(+arrSelect.value), { signal });

  let tab = 'patterns';
  // tile height in px per tab (alt+wheel over the list changes the current tab only)
  const tileSizes = { patterns: 32, samples: 32, automations: 32 };
  const tabScroll = { patterns: 0, samples: 0, automations: 0 };
  const tileH = () => tileSizes[tab];
  const MIN_TILE = 22, MAX_TILE = 130, TILE_GAP = 3;
  // same title-bar rule as the playlist clips, with a slightly smaller share of the tile
  const tileBar = (h) => Math.max(8, Math.min(Math.round(h * 0.47), Math.round(17.3 + 0.027 * h)));
  let updateList = () => {};
  function renderList(keepScroll = false) {
    const keep = listEl.scrollTop;
    host.querySelectorAll('.pv-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    const entries = [...lists[tab].values()].sort((a, b) => a.ref - b.ref);
    listEl.innerHTML = entries.length ? '' : `<li class="pv-empty">none placed on a track</li>`;
    const bar = tileBar(tileH()), font = Math.max(9, Math.round(bar * 0.62));
    for (const e of entries) {
      const colour = state.get(e.kind, e.ref), s = shadeClip(colour), li = document.createElement('li');
      const on = isSel(e.kind, e.ref);
      li.className = 'pv-item' + (on ? ' is-selected' : ''); li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(on)); li.dataset.ref = e.ref;
      li.style.background = s.body; li.style.height = tileH() + 'px';
      li.innerHTML = `<span class="pv-item__bar" style="height:${bar}px;line-height:${bar}px;font-size:${font}px;background:linear-gradient(${s.barTop},${s.barBottom});color:${isLight(colour) ? s.text : lightLabel(colour, tab === 'patterns' ? 'pattern' : 'sample')}"></span>`;
      li.firstChild.textContent = displayName(e.kind, e.ref);
      listEl.append(li);
    }
    listEl.scrollTop = keepScroll ? keep : 0;
    updateList();
  }
  host.querySelectorAll('.pv-tab').forEach((b) => b.addEventListener('click', () => { tabScroll[tab] = listEl.scrollTop; tab = b.dataset.tab; renderList(); listEl.scrollTop = tabScroll[tab]; updateList(); }, { signal }));
  renderList();
  updateList = scrollbar($('.pv-lscroll'), 'y',
    () => ({ pos: listEl.scrollTop, view: listEl.clientHeight, total: listEl.scrollHeight }),
    (v) => { listEl.scrollTop = v; }, signal);
  listEl.addEventListener('scroll', () => updateList(), { signal });
  const listRO = new ResizeObserver(() => updateList());
  listRO.observe(listEl);
  updateList();
  listEl.addEventListener('click', (e) => {
    const li = e.target.closest('.pv-item'); if (!li) return;
    const ent = lists[tab].get(+li.dataset.ref); if (!ent) return;
    select({ kind: ent.kind, key: ent.ref, type: ent.type }, e.shiftKey);
  }, { signal });
  // alt+wheel over the list resizes the tiles (keeping the tile under the pointer in place)
  listEl.addEventListener('wheel', (e) => {
    if (!e.altKey) return; // plain wheel scrolls the list natively
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY, d = dy || e.deltaX;
    const my = e.clientY - listEl.getBoundingClientRect().top;
    const anchor = (listEl.scrollTop + my) / (tileH() + TILE_GAP);
    tileSizes[tab] = clamp(tileH() * Math.exp(-d * 0.002), MIN_TILE, MAX_TILE);
    renderList(true);
    listEl.scrollTop = anchor * (tileH() + TILE_GAP) - my;
    updateList();
  }, { passive: false, signal });

  // ----- resizable list panel: drag the handle, or focus it and use the arrow keys
  const pv = $('.pv'), handle = $('.pv-resize');
  // the canvas colours come from the --pv-* variables in tools.css, so the viewer follows the light / dark theme
  // (the page calls retheme() when it changes)
  const readPal = () => {
    const cs = getComputedStyle(pv), v = (n) => cs.getPropertyValue('--pv-' + n).trim();
    return { bg: v('bg'), grid: v('panel'), gridAlt: v('panel-alt'), line: v('line'), lineStrong: v('line-strong'), markFill: v('mark-fill'), markLine: v('mark-line') };
  };
  let pal = readPal();
  const MIN_LIST = 112;
  let listW = clamp(Math.round(pv.clientWidth * 0.34), MIN_LIST, 168); // roomy on wide screens, slimmer when the window is narrow
  let wantedW = listW; // the width last chosen, kept for when there is room for it again
  const showListW = () => pv.style.setProperty('--pv-list-w', listW + 'px');
  const setListW = (w) => {
    listW = clamp(w, MIN_LIST, Math.max(MIN_LIST, pv.clientWidth * 0.5));
    wantedW = listW; showListW();
  };
  setListW(listW);
  // the viewer also changes width on its own (full screen, the controls column): fit the list to it again
  const pvRO = new ResizeObserver(() => { if (pv.clientWidth) { listW = clamp(wantedW, MIN_LIST, Math.max(MIN_LIST, pv.clientWidth * 0.5)); showListW(); } });
  pvRO.observe(pv);
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w0 = listW;
    const move = (ev) => setListW(w0 + ev.clientX - x0);
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.classList.remove('is-dragging'); };
    handle.classList.add('is-dragging');
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }, { signal });
  handle.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setListW(listW + (e.key === 'ArrowRight' ? 16 : -16)); }
  }, { signal });

  // ----- view state
  let W = 0, H = 0, dpr = 1;
  let scrollX = 0, scrollY = 0;
  let ppt = 0.3;       // pixels per tick
  const ROW_H = 44;
  let rowH = ROW_H;    // pixels per track
  const MIN_PPT = 0.01, MAX_PPT = 2.5, MIN_ROW = 14, MAX_ROW = 160;
  let fitted = false;

  const gridW = () => Math.max(W - HEAD_W, 1);
  const gridH = () => Math.max(H - RULER_H, 1);
  const totalW = () => (endTick + padTicks) * ppt;
  const totalH = () => rows * rowH;
  const clampScroll = () => {
    scrollX = clamp(scrollX, 0, Math.max(totalW() - gridW(), 0));
    scrollY = clamp(scrollY, 0, Math.max(totalH() - gridH(), 0));
  };

  const updateH = scrollbar($('.pv-hscroll'), 'x', () => ({ pos: scrollX, view: gridW(), total: totalW() }), (v) => { scrollX = v; redraw(); }, signal);
  const updateV = scrollbar($('.pv-playlist .pv-vscroll'), 'y', () => ({ pos: scrollY, view: gridH(), total: totalH() }), (v) => { scrollY = v; redraw(); }, signal);

  // ----- drawing
  function draw() {
    const g = ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = pal.grid; g.fillRect(0, 0, W, H);
    g.textBaseline = 'middle';

    const barPx = tpb * ppt;
    const step = [1, 2, 4, 8, 16, 32, 64, 128].find((n) => n * barPx >= 34) || 256;
    const t0 = scrollX / ppt, t1 = (scrollX + gridW()) / ppt;
    const b0 = Math.floor(t0 / tpb), b1 = Math.ceil(t1 / tpb);
    const r0 = Math.max(0, Math.floor(scrollY / rowH)), r1 = Math.min(rows, Math.ceil((scrollY + gridH()) / rowH));

    // grid (clipped to the area right of the headers and under the ruler)
    g.save();
    g.beginPath(); g.rect(HEAD_W, RULER_H, gridW(), gridH()); g.clip();
    for (let r = r0; r < r1; r++) {
      const y = RULER_H + r * rowH - scrollY;
      if (r % 2) { g.fillStyle = pal.gridAlt; g.fillRect(HEAD_W, y, gridW(), rowH); }
      g.fillStyle = pal.line; g.fillRect(HEAD_W, y + rowH - 1, gridW(), 1);
    }
    for (let b = Math.floor(b0 / step) * step; b <= b1; b += step) {
      g.fillStyle = b % (step * 4) === 0 ? pal.lineStrong : pal.line;
      g.fillRect(Math.round(HEAD_W + b * barPx - scrollX), RULER_H, 1, gridH());
    }
    // clips
    for (const it of items) {
      if (it.track < 1 || it.track > rows) continue;
      const r = it.track - 1;
      if (r < r0 || r >= r1) continue;
      const x = HEAD_W + it.start * ppt - scrollX, w = Math.max(2, it.length * ppt);
      if (x + w < HEAD_W || x > W) continue;
      drawClip(g, it, x, RULER_H + r * rowH - scrollY + 1, w, rowH - 2);
    }
    if (marquee?.clips) { // the box being dragged, with the clips it would pick outlined
      const m = marqueeBox();
      for (const it of clipsInBox(m)) { const c = clipRect(it); outline(g, HEAD_W + c.x - scrollX, RULER_H + c.y - scrollY, c.w, c.h); }
      const bx = HEAD_W + m.x0 - scrollX, by = RULER_H + m.y0 - scrollY;
      g.fillStyle = pal.markFill; g.fillRect(bx, by, m.x1 - m.x0, m.y1 - m.y0);
      g.lineWidth = 1; g.strokeStyle = pal.markLine; g.strokeRect(bx + .5, by + .5, m.x1 - m.x0 - 1, m.y1 - m.y0 - 1);
    }
    g.restore();

    // ruler: near-black in both themes, as in FL (measured from a screenshot)
    g.save(); g.beginPath(); g.rect(HEAD_W, 0, gridW(), RULER_H); g.clip();
    const dark = g.createLinearGradient(0, 0, 0, RULER_H - 3);
    dark.addColorStop(0, '#0a050a'); dark.addColorStop(1, '#060106');
    g.fillStyle = dark; g.fillRect(HEAD_W, 0, gridW(), RULER_H - 3);
    ['#0b060b', '#120d12', '#060106'].forEach((c, i) => { g.fillStyle = c; g.fillRect(HEAD_W, RULER_H - 3 + i, gridW(), 1); }); // its bottom edge
    g.font = '11px "Cascadia Mono", ui-monospace, Consolas, monospace'; g.fillStyle = '#8a868b';
    for (let b = Math.floor(b0 / step) * step; b <= b1; b += step) g.fillText(String(b + 1), Math.round(HEAD_W + b * barPx - scrollX) + 2, RULER_H / 2);
    g.restore();

    // track headers
    g.save();
    g.beginPath(); g.rect(0, RULER_H, HEAD_W, gridH()); g.clip();
    for (let r = r0; r < r1; r++) {
      const y = RULER_H + r * rowH - scrollY, has = r < arr.tracks.length, key = trackKey(r + 1);
      const c = has ? state.get('track', key) : DEFAULT_COLOUR;
      g.fillStyle = rgbCss(c); rightRounded(g, 0, y, HEAD_W - 4, rowH - 1); g.fill();
      g.fillStyle = isLight(c) ? '#1d1a1d' : '#ffffff';
      g.font = '11px "Cascadia Mono", ui-monospace, Consolas, monospace';
      g.fillText(clipText(g, has ? displayName('track', key) : `Track ${r + 1}`, HEAD_W - 14), 6, y + Math.min(rowH / 2, 12));
      if (rowH >= 24) { // a small track number in the bottom-right corner (skipped when the rows are squashed)
        g.save();
        g.font = '10px "Cascadia Mono", ui-monospace, Consolas, monospace'; g.textAlign = 'right'; g.textBaseline = 'bottom'; g.globalAlpha = 0.7;
        g.fillText(String(r + 1), HEAD_W - 10, y + rowH - 3);
        g.restore();
      }
      if (has && isSel('track', key)) outline(g, 0, y, HEAD_W - 4, rowH - 1, true);
    }
    if (marquee?.heads) { // the box is over the track headers: it started there, or was dragged in from the playlist
      const m = marqueeBox();
      const left = marquee.tracks ? 0 : Math.max(0, Math.min(marquee.px, HEAD_W - 4)); // from the playlist, only as far as the pointer reaches
      for (const n of tracksInBox(m)) outline(g, 0, RULER_H + (n - 1) * rowH - scrollY, HEAD_W - 4, rowH - 1, true);
      const by = RULER_H + m.y0 - scrollY;
      const bw = (marquee.clips ? HEAD_W : HEAD_W - 4) - left; // joins the box in the playlist when there is one
      g.fillStyle = pal.markFill; g.fillRect(left, by, bw, m.y1 - m.y0);
      g.lineWidth = 1; g.strokeStyle = pal.markLine; g.strokeRect(left + .5, by + .5, bw - 1, m.y1 - m.y0 - 1);
    }
    g.restore();
    g.fillStyle = pal.bg; g.fillRect(0, 0, HEAD_W, RULER_H);
  }

  // a rectangle path with the two right-hand corners rounded (track headers)
  const HEAD_RADIUS = 4;
  function rightRounded(g, x, y, w, h, inset = 0) {
    const r = Math.max(0, Math.min(HEAD_RADIUS - inset, (h - 2 * inset) / 2)), l = x + inset, t = y + inset, rt = x + w - inset, b = y + h - inset;
    g.beginPath();
    g.moveTo(l, t); g.lineTo(rt - r, t); g.arcTo(rt, t, rt, t + r, r);
    g.lineTo(rt, b - r); g.arcTo(rt, b, rt - r, b, r); g.lineTo(l, b); g.closePath();
  }

  // selection outline: white, with a thin dark line inside it so it also shows on light colours
  function outline(g, x, y, w, h, rounded = false) {
    g.save();
    if (rounded) {
      g.lineWidth = 2; g.strokeStyle = '#ffffff'; rightRounded(g, x, y, w, h, 1); g.stroke();
      g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.6)'; rightRounded(g, x, y, w, h, 2.5); g.stroke();
    } else {
      g.lineWidth = 2; g.strokeStyle = '#ffffff'; g.strokeRect(x + 1, y + 1, w - 2, h - 2);
      g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.6)'; g.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
    }
    g.restore();
  }

  function clipText(g, text, maxW) {
    if (g.measureText(text).width <= maxW) return text;
    while (text.length > 1 && g.measureText(text + '…').width > maxW) text = text.slice(0, -1);
    return text + '…';
  }

  function drawClip(g, it, x, y, w, h) {
    const kind = kindOf(it), c = colourOf(it), s = shadeClip(c);
    // In FL the body of a clip (patterns, samples and automations alike) takes the TRACK's colour,
    // shaded; the title bar and the notes/waveform/line use the clip's own colour. (Checked on a
    // track with two differently coloured patterns: both bodies were the same shade of the track colour.)
    g.fillStyle = shadeClip(state.get('track', trackKey(it.track))).body; g.fillRect(x, y, w, h);
    const bar = Math.max(6, Math.min(Math.round(h * 0.55), Math.round(17.3 + 0.027 * h))); // title bar height incl. both edges: 19px at 50px rows, 23px at 218px rows (measured)
    if (bar >= 10 && w >= 3) {
      g.fillStyle = s.edge; g.fillRect(x, y, w, 1); g.fillRect(x, y + bar - 1, w, 1);
      g.fillStyle = s.highlight; g.fillRect(x, y + 1, w, 1);
      const grad = g.createLinearGradient(0, y + 2, 0, y + bar - 2);
      grad.addColorStop(0, s.barTop); grad.addColorStop(1, s.barBottom);
      g.fillStyle = grad; g.fillRect(x, y + 2, w, bar - 4);
      g.fillStyle = s.last; g.fillRect(x, y + bar - 2, w, 1);
    } else { g.fillStyle = s.barTop; g.fillRect(x, y, w, bar); }
    if (it.disabled) { // switched off in FL: a dark grey title bar (measured from FL) over the usual body
      g.fillStyle = '#2b252a'; g.fillRect(x, y, w, bar);
      const grad = g.createLinearGradient(0, y + 1, 0, y + bar - 1);
      grad.addColorStop(0, '#362f35'); grad.addColorStop(1, '#322b31');
      g.fillStyle = grad; g.fillRect(x, y + 1, w, bar - 2);
    }
    // placeholder contents (simple on purpose)
    if (h >= 28 && w >= 8) {
      g.save(); g.beginPath(); g.rect(x, y + bar, w, h - bar); g.clip();
      // switched off: the notes / waveform / line turn grey (the notes fainter, as in FL)
      const mark = it.disabled ? '#8a868b' : s.mark;
      if (it.disabled && kind === 'pattern') g.globalAlpha = 0.45;
      g.fillStyle = mark; g.strokeStyle = mark; g.lineWidth = 1;
      const rnd = seeded(it.ref * 7919 + (kind === 'pattern' ? 1 : 2)), top = y + bar + 3, ph = h - bar - 6;
      if (kind === 'pattern') {
        for (let n = 0, xx = x + 2; xx < x + w && n < 400; n++) {
          const nw = 3 + rnd() * 14; g.fillRect(xx, top + Math.floor(rnd() * 6) * (ph / 6), Math.min(nw, x + w - xx), 2);
          xx += nw + 2 + rnd() * 10;
        }
      } else if (kind === 'sample') {
        g.beginPath();
        for (let xx = x; xx < x + w; xx += 3) { const a = (0.35 + 0.5 * rnd()) * ph / 2; g.moveTo(xx, top + ph / 2 - a); g.lineTo(xx, top + ph / 2 + a); }
        g.stroke();
      } else {
        g.beginPath(); g.moveTo(x, top + ph); g.lineTo(x + w, top); g.stroke();
      }
      g.restore();
    }
    if (w > 36 && h >= 20) {
      g.save(); g.beginPath(); g.rect(x, y, w, bar); g.clip();
      g.font = `${Math.max(9, Math.round(bar * 0.58))}px "Cascadia Mono", ui-monospace, Consolas, monospace`;
      g.fillStyle = it.disabled ? '#928d91' : isLight(c) ? s.text : lightLabel(c, kind);
      g.fillText(it.disabled ? '× ' + nameOf(it) : nameOf(it), x + 4, y + bar / 2 + 1);
      g.restore();
    }
    if (isSel(entityKind(it), it.ref)) outline(g, x, y, w, h);
  }

  let raf = 0;
  function redraw() {
    clampScroll(); updateH(); updateV();
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
  }

  // ----- sizing
  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = window.devicePixelRatio || 1;
    W = Math.round(r.width); H = Math.round(r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (!fitted) { fitted = true; fitView(); } // first layout
    redraw();
  }
  // from the start, showing about the first 48 bars (or the whole song if shorter)
  function fitView() {
    const bars = clamp(Math.ceil((endTick + tpb) / tpb), 8, 48);
    ppt = clamp(gridW() / (bars * tpb), MIN_PPT, MAX_PPT);
    rowH = ROW_H; scrollX = scrollY = 0;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  addEventListener('resize', resize, { signal });

  // ----- switching arrangement: each keeps its own zoom and scroll, as in FL. The selection goes, since the tracks are others
  const views = new Map(); // arrangement index -> its view while another one shows
  function showArrangement(i) {
    if (i === arrIndex || !model.arrangements[i]) return;
    closeRename();
    views.set(arrIndex, { scrollX, scrollY, ppt, rowH });
    selected.clear();
    useArrangement(i); showArrName();
    if (views.has(i)) ({ scrollX, scrollY, ppt, rowH } = views.get(i)); else fitView();
    for (const k of Object.keys(tabScroll)) tabScroll[k] = 0;
    renderList(); redraw();
    onSelect(); onArrangement();
  }

  // ----- wheel: plain = scroll, ctrl = horizontal zoom, alt = vertical zoom, shift = sideways
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left - HEAD_W, my = e.clientY - rect.top - RULER_H;
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY, dx = e.deltaMode === 1 ? e.deltaX * 32 : e.deltaX;
    if (e.ctrlKey) {
      const tick = (scrollX + Math.max(mx, 0)) / ppt;
      ppt = clamp(ppt * Math.exp(-dy * 0.002), MIN_PPT, MAX_PPT);
      scrollX = tick * ppt - Math.max(mx, 0);
    } else if (e.altKey) {
      const row = (scrollY + Math.max(my, 0)) / rowH;
      rowH = clamp(rowH * Math.exp(-(dy || dx) * 0.002), MIN_ROW, MAX_ROW);
      scrollY = row * rowH - Math.max(my, 0);
    } else if (e.shiftKey) {
      scrollX += dy || dx;
    } else {
      scrollY += dy; scrollX += dx;
    }
    redraw();
  }, { passive: false, signal });

  // dragging a box over the grid picks clips, and tracks too if it is pulled onto their headers; a drag that
  // starts on the headers picks tracks, and clips too if it is pulled into the playlist. Nothing happens until the pointer has really moved, so plain clicks still work
  let boxDragged = false; // a drag ends with a click event that must not change the selection again
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r0 = canvas.getBoundingClientRect();
    if (e.clientY - r0.top < RULER_H) return; // the ruler
    boxDragged = false;
    const onTracks = e.clientX - r0.left < HEAD_W;
    const id = e.pointerId, additive = e.shiftKey, ac = new AbortController();
    const toContent = (ev, r = canvas.getBoundingClientRect()) => ({ cx: ev.clientX - r.left - HEAD_W + scrollX, cy: ev.clientY - r.top - RULER_H + scrollY });
    const start = toContent(e, r0);
    if (onTracks) start.cx = scrollX; // from the headers, clips are picked from the playlist's left edge onwards
    const anchorTick = start.cx / ppt, anchorRow = start.cy / rowH; // survives zooming mid-drag
    let moved = false, last = e, scrollRaf = 0;
    canvas.setPointerCapture(id);
    const overHeads = (r) => last.clientX - r.left < HEAD_W;
    const update = (r = canvas.getBoundingClientRect()) => {
      // Tracks are picked while the box reaches the headers, clips while it reaches the playlist; either way
      // round works (start on the headers and pull into the playlist, or the other way).
      const b = toContent(last, r), over = overHeads(r), heads = onTracks || over, clips = !onTracks || !over;
      // over the headers the box stops at the playlist's left edge: it must not pick clips scrolled out of sight
      if (over) b.cx = scrollX;
      marquee = { a: { cx: anchorTick * ppt, cy: anchorRow * rowH }, b, tracks: onTracks, heads, clips, px: last.clientX - r.left };
      redraw();
    };
    // Edge scrolling: with the pointer near (or past) an edge of the grid the view keeps scrolling, faster the
    // closer to / further past the edge, and the box keeps growing with it.
    const EDGE = 28, MAX_V = 20;
    const edgeV = (pos, lo, hi) => (pos < lo + EDGE ? -Math.min(MAX_V, ((lo + EDGE - pos) / EDGE) * MAX_V) : pos > hi - EDGE ? Math.min(MAX_V, ((pos - (hi - EDGE)) / EDGE) * MAX_V) : 0);
    const tick = () => {
      scrollRaf = 0;
      const r = canvas.getBoundingClientRect();
      // over the headers there is no sideways scrolling; and a drag that started on them never scrolls left
      // (its box starts at the playlist's left edge as it was, so it must not reach clips scrolled out of view)
      const vxRaw = overHeads(r) ? 0 : edgeV(last.clientX, r.left + HEAD_W, r.right);
      const vx = onTracks ? Math.max(0, vxRaw) : vxRaw, vy = edgeV(last.clientY, r.top + RULER_H, r.bottom);
      if (!vx && !vy) return;
      scrollX += vx; scrollY += vy; clampScroll(); // keep the scroll inside the project before the box is measured
      update(r);
      scrollRaf = requestAnimationFrame(tick);
    };
    const stop = () => { ac.abort(); canvas.style.cursor = ''; cancelAnimationFrame(scrollRaf); };
    signal.addEventListener('abort', () => { stop(); marquee = null; }, { signal: ac.signal }); // the viewer is being replaced
    // the wheel scrolls or zooms under a still pointer: measure the box again once that has happened
    addEventListener('wheel', () => requestAnimationFrame(() => { if (moved && !ac.signal.aborted) update(); }), { passive: true, signal: ac.signal });
    const end = (ev) => {
      if (ev.pointerId !== id) return;
      if (moved && ev.type === 'pointerup') { last = ev; update(); }
      stop();
      if (!moved) return;
      const cancelled = ev.type === 'pointercancel';
      let hits = null;
      if (!cancelled) { // tracks first, so the picker shows the colour of a clip when there are both
        const m = marqueeBox();
        hits = [...(marquee.heads ? tracksInBox(m).map(trackEntity) : []), ...(marquee.clips ? clipsInBox(m).map(entityOf) : [])];
      }
      marquee = null; boxDragged = !cancelled; // a cancelled gesture sends no click, so there is nothing to swallow
      if (hits) changeSelection(() => { if (!additive) selected.clear(); for (const ent of hits) selected.set(selKey(ent.kind, ent.key), ent); });
      redraw();
    };
    canvas.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== id) return;
      if (!moved) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        moved = true; canvas.style.cursor = 'crosshair';
      }
      last = ev; update();
      if (!scrollRaf) scrollRaf = requestAnimationFrame(tick);
    }, { signal: ac.signal });
    canvas.addEventListener('pointerup', end, { signal: ac.signal });
    canvas.addEventListener('pointercancel', end, { signal: ac.signal });
  }, { signal });

  // ----- clicking: a track header selects the track, a clip selects its pattern or channel
  // what is under a point of the canvas: a track (its header) or the pattern / channel of a clip
  function hitAt(clientX, clientY) {
    const r = canvas.getBoundingClientRect(), x = clientX - r.left, y = clientY - r.top;
    if (y < RULER_H) return null;
    const row = Math.floor((y - RULER_H + scrollY) / rowH);
    if (row < 0 || row >= rows) return null;
    if (x < HEAD_W) return row < arr.tracks.length ? trackEntity(row + 1) : null;
    const inRow = (y - RULER_H + scrollY) - row * rowH;
    if (inRow < 1 || inRow >= rowH - 1) return null;
    for (let i = items.length - 1; i >= 0; i--) { // the last one is drawn on top
      const it = items[i];
      if (it.track - 1 !== row) continue;
      const x0 = HEAD_W + it.start * ppt - scrollX;
      if (x >= x0 && x < x0 + Math.max(2, it.length * ppt)) return entityOf(it);
    }
    return null;
  }
  canvas.addEventListener('click', (e) => {
    if (boxDragged) { boxDragged = false; return; }
    const hit = hitAt(e.clientX, e.clientY);
    if (hit) select(hit, e.shiftKey);
    else if (!e.shiftKey) clearSelection();
  }, { signal });

  // ----- renaming: right-click a track header, a clip or a tile in the list. A small box opens there with the
  // name already selected, so typing replaces it; enter or the tick saves, escape or a click elsewhere cancels.
  const renamer = document.createElement('form');
  renamer.className = 'pv-rename'; renamer.hidden = true;
  renamer.innerHTML = `<input type="text" maxlength="128" spellcheck="false" autocomplete="off" aria-label="new name">
    <button type="submit" class="pv-rename__ok" aria-label="save name" title="save name (enter)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`;
  pv.append(renamer);
  const renameInput = renamer.querySelector('input'), renameOk = renamer.querySelector('button');
  let renaming = null; // { kind, key } being renamed
  const closeRename = () => { renaming = null; renamer.hidden = true; };
  function openRename(ent, clientX, clientY) {
    renaming = { kind: ent.kind, key: ent.key };
    renameInput.value = state.getName(ent.kind, ent.key);
    renameInput.placeholder = displayName(ent.kind, ent.key);
    renameOk.disabled = false;
    renamer.hidden = false;
    // next to the pointer, kept inside the viewer
    const pr = pv.getBoundingClientRect();
    const x = clamp(clientX - pr.left, 4, pv.clientWidth - renamer.offsetWidth - 4), y = clamp(clientY - pr.top, 4, pv.clientHeight - renamer.offsetHeight - 4);
    renamer.style.left = x + 'px'; renamer.style.top = y + 'px';
    renameInput.focus(); renameInput.select(); renameInput.scrollLeft = 0;
  }
  // a channel (sample or automation) always needs a name of its own; a track or pattern may go back to FL's default
  renameInput.addEventListener('input', () => { renameOk.disabled = renaming?.kind === 'channel' && !renameInput.value.trim(); }, { signal });
  renamer.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!renaming || renameOk.disabled) return;
    const { kind, key } = renaming;
    closeRename();
    state.setName(kind, key, renameInput.value.trim());
  }, { signal });
  // escape anywhere in the box (the field or the tick) closes it, and goes no further (it would clear the selection)
  renamer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRename(); }
  }, { signal });
  addEventListener('pointerdown', (e) => { if (renaming && !renamer.contains(e.target)) closeRename(); }, { capture: true, signal });
  // the box belongs to the spot it was opened on: once the view moves under it, it closes
  pv.addEventListener('wheel', () => { if (renaming) closeRename(); }, { capture: true, passive: true, signal });
  listEl.addEventListener('scroll', () => { if (renaming) closeRename(); }, { signal });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault(); // FL-style: right-click belongs to the viewer, not the browser menu
    const hit = hitAt(e.clientX, e.clientY);
    if (hit) openRename(hit, e.clientX, e.clientY);
  }, { signal });
  listEl.addEventListener('contextmenu', (e) => {
    const li = e.target.closest('.pv-item'); if (!li) return;
    const ent = lists[tab].get(+li.dataset.ref); if (!ent) return;
    e.preventDefault();
    openRename({ kind: ent.kind, key: ent.ref }, e.clientX, e.clientY);
  }, { signal });
  pv.addEventListener('keydown', (e) => { if (e.key === 'Escape') clearSelection(); }, { signal });

  // colours changed (picker, reset...) or the selection changed: rebuild the list tiles and redraw
  let rf = 0;
  function refresh() {
    if (rf) return;
    rf = requestAnimationFrame(() => { rf = 0; renderList(true); redraw(); });
  }
  const unsubscribe = state.subscribe(refresh);

  return {
    destroy() { ac.abort(); unsubscribe(); ro.disconnect(); listRO.disconnect(); pvRO.disconnect(); cancelAnimationFrame(raf); cancelAnimationFrame(rf); host.innerHTML = ''; },
    redraw, refresh, clearSelection, showArrangement,
    getArrangement: () => arr,
    getSelection: () => [...selected.values()].map(withName),
    retheme() { pal = readPal(); refresh(); }, // the theme changed: read the canvas colours again
  };
}
