// thumbnail maker: a 1920x1080 canvas with a background, a dark diagonal overlay, three lines of pixel text,
// an optional arrow and an optional icon beside the red text. All client-side.

import { initViewerTheme, initFullScreen, seg } from './viewer-chrome.js';
import { youtubeId, thumbUrl } from './youtube.js';
import { initRecentImages, DRAG_TYPE } from './recent-images.js';

const $ = (id) => document.getElementById(id);
const W = 1920, H = 1080;

// layout, measured against the reference thumbnails (1920 wide): text ink starts at x 128, capitals are 104 px tall,
// and the three baselines sit 180 px apart
const L = {
  x: 122,            // pen position (the font's own side bearing puts the ink at 128)
  mainY: 299,        // baselines
  subY: 479,
  redY: 839,
  arrowGap: 53,      // end of the main text to the arrow
  arrowSize: 111,    // the arrow is square
  arrowRise: 99,     // arrow top, above the main baseline
  iconGap: 75,       // end of the red text to the icon
  iconRise: 75,      // icon centre, above the red baseline
};
const FONT = '150px "Lowres Pixel"'; // all three lines
// the dark overlay, measured from a thumbnail and its picture before the overlay: 90% black on the left, then a
// straight fade to 5% along a tilted line, so the dark part reaches about 600 px further right at the top than at
// the bottom. The slider sets the left side's darkness; the far end stays the same fraction of it
const SHADE = { x0: 1217, y0: -78, x1: 1925, y1: 343, stops: [[0, 1], [1, 0.05 / 0.9]] };

// the arrow: a white up-left arrow image, drawn as it is (trimmed to its edges, square)
const arrowImg = new Image();
arrowImg.src = 'assets/images/tools/arrow.png';

const DEFAULTS = { main: 'main text', sub: 'sub text', red: 'red sub text', arrow: true, shade: 90, fit: 'crop' };
const ICON_H = 240; // a new icon's height; its width follows the picture's shape

const canvas = $('canvas'), ctx = canvas.getContext('2d'), viewFrame = document.querySelector('.thumb-frame');
const inputs = { main: $('t-main'), sub: $('t-sub'), red: $('t-red') };
const shade = $('shade'), arrowToggle = $('arrow-toggle');
const arrowOn = () => arrowToggle.getAttribute('aria-pressed') === 'true';

const state = { bg: null, icon: null, iconBox: null /* { x, y, w, h }, once moved or resized by hand */ };

function textWidth(text) { ctx.font = FONT; return ctx.measureText(text).width; }

// the icon's box: beside the red text, centred on its capitals, until it is moved or resized by hand
function iconRect() {
  if (!state.icon) return null;
  return state.iconBox || defaultSpot(Math.round(ICON_H * state.icon.width / state.icon.height));
}
// where a new icon goes (w wide, ICON_H tall); with no icon yet, a square there marks the spot
function defaultSpot(w = ICON_H) {
  const h = ICON_H, red = inputs.red.value, x = L.x + (red ? textWidth(red) + L.iconGap : 0);
  return inside({ x: Math.round(x), y: Math.round(L.redY - L.iconRise - h / 2), w, h });
}
// the icon always stays whole inside the thumbnail: too big, it shrinks (keeping its shape); past an edge, it slides back in
function inside(r) {
  const k = Math.min(1, W / r.w, H / r.h), w = r.w * k, h = r.h * k;
  return { x: Math.min(Math.max(r.x, 0), W - w), y: Math.min(Math.max(r.y, 0), H - h), w, h };
}
// every hand-made move or resize goes through here; null puts the icon back in its own spot
function setIconBox(r) { state.iconBox = r && inside(r); }

// the background and the overlay only change when a picture is picked or the slider moves, so they are drawn once
// into their own canvas and copied in on each redraw (dragging the icon doesn't rescale a big photo every frame)
const base = Object.assign(document.createElement('canvas'), { width: W, height: H }), bctx = base.getContext('2d');
function paintBase() {
  bctx.fillStyle = '#5a5266'; bctx.fillRect(0, 0, W, H); // solid underneath, so a picture with see-through parts can't show the one before it
  if (state.bg) {
    const img = state.bg;
    if (fitSeg.value() === 'fit') bctx.drawImage(img, 0, 0, W, H); // fit: stretched or squeezed to the thumbnail's shape
    else { // crop: fill the frame keeping the picture's shape, trimming the overflow
      const s = Math.max(W / img.width, H / img.height), w = img.width * s, h = img.height * s;
      bctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    }
  }
  const a = +shade.value / 100;
  if (a > 0) {
    const g = bctx.createLinearGradient(SHADE.x0, SHADE.y0, SHADE.x1, SHADE.y1);
    SHADE.stops.forEach(([at, k]) => g.addColorStop(at, `rgba(0,0,0,${a * k})`));
    bctx.fillStyle = g; bctx.fillRect(0, 0, W, H);
  }
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(base, 0, 0);
  ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff'; ctx.font = FONT;
  const main = inputs.main.value;
  ctx.fillText(main, L.x, L.mainY);
  if (arrowOn() && arrowImg.complete && arrowImg.naturalWidth) { // still loading: the decode below redraws
    const ax = Math.round(L.x + (main ? ctx.measureText(main).width + L.arrowGap : 0));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(arrowImg, ax, L.mainY - L.arrowRise, L.arrowSize, L.arrowSize);
  }
  ctx.fillText(inputs.sub.value, L.x, L.subY);
  ctx.fillStyle = '#ff0000'; ctx.fillText(inputs.red.value, L.x, L.redY);

  const r = iconRect();
  if (r) ctx.drawImage(state.icon, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h));
  placeSel(); // the box follows the icon
}
// pointer moves can come faster than the screen refreshes: draw at most once a frame
let frame = 0;
const drawSoon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };

// ----- the text and settings are remembered between visits (the images are kept separately, under 'recent')
const SAVE_KEY = 'kkura-thumbnail';
function saveSettings() {
  const s = { main: inputs.main.value, sub: inputs.sub.value, red: inputs.red.value, arrow: arrowOn(), shade: +shade.value, fit: fitSeg.value() };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* private mode or storage full */ }
}
// fill the controls from saved settings or the defaults (anything missing or the wrong type is left as it is)
function applySettings(s) {
  for (const k of ['main', 'sub', 'red']) if (typeof s[k] === 'string') inputs[k].value = s[k];
  if (typeof s.arrow === 'boolean') arrowToggle.setAttribute('aria-pressed', String(s.arrow));
  if (Number.isFinite(s.shade)) shade.value = s.shade;
  if (s.fit === 'crop' || s.fit === 'fit') fitSeg.set(s.fit);
  paintShade();
}
function restoreSettings() {
  let s; try { s = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return; }
  if (s && typeof s === 'object') applySettings(s);
}

// ----- controls
function paintShade() { shade.style.setProperty('--pct', `${shade.value}%`); $('shade-val').textContent = `${shade.value}%`; }
// a settings change: redraw, and remember it for the next visit (moving the icon only redraws)
const changed = () => { draw(); saveSettings(); };
shade.addEventListener('input', () => { paintShade(); paintBase(); changed(); });
const fitSeg = seg($('fit-seg'), () => { paintBase(); changed(); });
Object.values(inputs).forEach((el) => el.addEventListener('input', changed));
arrowToggle.addEventListener('click', () => { arrowToggle.setAttribute('aria-pressed', String(!arrowOn())); changed(); });

function loadImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) { reject(new Error('not an image')); return; }
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { // the url is kept: the canvas redraws from this image
      if (img.naturalWidth && img.naturalHeight) { resolve(img); return; }
      URL.revokeObjectURL(url); reject(new Error('image has no size')); // e.g. an svg with only a viewBox
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('could not read image')); };
    img.src = url;
  });
}
const swap = (key, img) => { if (state[key]) URL.revokeObjectURL(state[key].src); state[key] = img; };
// each pick, remove or reset counts as a newer request, so a slow image that finishes later doesn't win
const latest = { bg: 0, icon: 0 };
async function pick(key, file) {
  const ticket = ++latest[key];
  let img; try { img = await loadImage(file); } catch { return false; } // not an image: keep the old one
  if (ticket !== latest[key]) { URL.revokeObjectURL(img.src); return null; } // a newer pick took over
  swap(key, img); return true;
}
const clear = (key) => { latest[key]++; swap(key, null); };

async function setBackground(file) { const ok = await pick('bg', file); if (ok) { paintBase(); draw(); } return ok; } // true if it took, false if it was not an image, null if a newer pick took over
const SETTERS = { bg: setBackground, icon: setIcon }, LABEL = { bg: 'background', icon: 'icon' };

// every image added is kept under the preview, to be dragged back onto it
const recent = initRecentImages($('recent'));
// sets a newly added image and keeps it, even when a newer pick overtook it
async function useAndKeep(file, key) {
  const ok = await SETTERS[key](file);
  if (ok !== false) recent.keep(file);
  return ok;
}

// ----- where the background comes from: a file from the device, an existing YouTube thumbnail by link, or any image
// by link or paste. One message line serves all three
function setMode(mode) {
  document.querySelectorAll('.thumb-src').forEach((p) => { p.hidden = p.id !== `src-${mode}`; });
  document.querySelectorAll('.thumb-mode').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  ytTicket++; msg(''); // a check still running for the old tab must not write here
}
document.querySelectorAll('.thumb-mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
function msg(text, isError) { const el = $('src-msg'); el.hidden = !text; el.textContent = text; el.classList.toggle('is-error', !!isError); }

// a link as a URL: a scheme is optional, but it must have a real host and no spaces
function asUrl(text) {
  try { const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); return !/\s/.test(text) && u.hostname.includes('.') ? u : null; } catch { return null; }
}
// the video id out of a YouTube link, or the 11 character id on its own
const videoId = (text) => { text = text.trim(); return /^[\w-]{11}$/.test(text) ? text : youtubeId(asUrl(text)?.href); };
// every size YouTube keeps of a thumbnail, biggest first. The 4:3 ones carry black bars top and bottom: the
// 'crop' background fit trims them off again, 'fit' stretches them in with the picture
const YT_SIZES = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault', 'default'];
// loads one size to learn whether it exists and how big it is (null if not). YouTube answers a missing video or size
// with a 404 that still carries a 120 × 90 grey stand-in, which an <img> loads happily. So every size but the smallest
// counts only when it is bigger than that; the smallest is real only if the video has a bigger size too
const probe = (id, size) => new Promise((resolve) => {
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => resolve({ size, w: img.naturalWidth, h: img.naturalHeight });
  img.onerror = () => resolve(null);
  img.src = thumbUrl(id, size);
});
// an image from a link, as a file. Fails with a TypeError when the site doesn't let other pages read it
async function fetchImage(url) {
  const res = await fetch(url); if (!res.ok) throw new Error('status');
  const blob = await res.blob(); if (!blob.type.startsWith('image/')) throw new Error('not an image');
  return new File([blob], 'image', { type: blob.type });
}
// fetch a link and use it as the background or the icon (key), saying how it went
async function loadFrom(url, key, done, failed) {
  msg('loading…');
  const ticket = ++latest[key]; // taken before the download, so anything chosen while it runs wins
  const overtaken = () => { if ($('src-msg').textContent === 'loading…') msg(''); };
  try {
    const file = await fetchImage(url);
    if (latest[key] !== ticket) { recent.keep(file); overtaken(); return; } // too late to use, still worth keeping
    const ok = await useAndKeep(file, key);
    if (ok === false) throw new Error('not an image');
    if (ok) msg(done); else overtaken();
  } catch (err) { if (latest[key] === ticket || latest[key] === ticket + 1) msg(failed(err), true); else overtaken(); }
}

let ytTicket = 0;
async function checkSizes() {
  const text = $('yt-link').value, id = videoId(text), ticket = ++ytTicket;
  $('yt-sizes').hidden = true;
  if (!id) { msg(text.trim() ? "that doesn't look like a youtube link" : 'paste a youtube link first', true); return; }
  msg('checking…');
  const all = (await Promise.all(YT_SIZES.map((size) => probe(id, size)))).filter(Boolean);
  const found = all.some((f) => f.w > 120) ? all.filter((f) => f.w > 120 || f.size === 'default') : [];
  if (ticket !== ytTicket) return;
  if (!found.length) { msg(/^[\w-]{11}$/.test(text.trim()) ? "couldn't find a video with that id" : "couldn't find thumbnails for that video. is the link right, and the video public?", true); return; }
  msg('');
  const list = $('yt-list'); list.textContent = '';
  found.forEach((f, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tool-dl__link'; b.textContent = `${f.w} × ${f.h}`;
    b.addEventListener('click', () => loadFrom(thumbUrl(id, f.size), 'bg', `background set to ${f.w} × ${f.h}`, () => "couldn't load that size. check your connection and try again"));
    if (i) list.append(', ');
    list.append(b);
  });
  $('yt-sizes').hidden = false;
}
$('yt-check').addEventListener('click', checkSizes);
$('yt-link').addEventListener('keydown', (e) => { if (e.key === 'Enter') checkSizes(); });

// ----- a link to any image, or an image pasted from the clipboard (copy image, then ctrl + v). Many sites don't let other
// pages read their images, so a link can fail where a paste always works. The switch says what it becomes
const useAs = seg($('paste-target'));
function useLink() {
  const text = $('paste-link').value.trim();
  if (!text) { msg('paste an image link first', true); return; }
  const url = asUrl(text); if (!url) { msg("that doesn't look like a link", true); return; }
  const key = useAs.value();
  loadFrom(url.href, key, `${LABEL[key]} set from the link`, (err) => err instanceof TypeError
    ? "that site doesn't let other pages read its images. right click the image, choose copy image, then press ctrl + v here"
    : err.message === 'status' ? "couldn't load that link" : "that link isn't an image");
}
$('paste-use').addEventListener('click', useLink);
$('paste-link').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) useLink(); }); // not while an input method is still composing
let pointerX = -1, pointerY = -1; // where the mouse last was, to tell whether a paste is meant for the icon
addEventListener('pointermove', (e) => { pointerX = e.clientX; pointerY = e.clientY; }, { passive: true });
addEventListener('paste', async (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) { // plain text goes to whatever box is focused; a link pasted into the link box loads at once
    if (e.target === $('paste-link') && asUrl((e.clipboardData?.getData('text') || '').trim())) {
      e.target.select(); // the pasted link replaces what was there, instead of gluing onto it
      setTimeout(useLink, 0); // after the text has landed in the box
    }
    return;
  }
  e.preventDefault();
  // a copied image carries where it came from: show that link in the box, on its own tab so it can be seen
  const html = new DOMParser().parseFromString(e.clipboardData.getData('text/html'), 'text/html').querySelector('img')?.getAttribute('src'), text = e.clipboardData.getData('text').trim();
  const link = [html, text].find((l) => l && /^https?:\/\//i.test(l) && asUrl(l));
  setMode('paste'); if (link) $('paste-link').value = link;
  const key = overIcon({ clientX: pointerX, clientY: pointerY }) ? 'icon' : useAs.value(); // the switch, unless the mouse is on the icon
  const ok = await useAndKeep(file, key);
  if (ok !== null) msg(ok ? `pasted image set as the ${LABEL[key]}` : "couldn't use that image", !ok);
});
$('bg-btn').addEventListener('click', () => $('bg-file').click());
$('bg-file').addEventListener('change', (e) => { useAndKeep(e.target.files[0], 'bg'); e.target.value = ''; });

function iconControls() {
  const on = !!state.icon;
  $('icon-remove').disabled = !on;
  $('icon-reset').disabled = !on || !state.iconBox;
  $('icon-hint').hidden = on; // 'optional. sits beside the red text': only while there is no icon
  canvas.style.cursor = '';
}
// back to its own spot beside the red text
function resetIcon() { setIconBox(null); iconControls(); draw(); }
$('icon-btn').addEventListener('click', () => $('icon-file').click());
async function setIcon(file) { const ok = await pick('icon', file); if (ok) resetIcon(); return ok; }
$('icon-file').addEventListener('change', (e) => { useAndKeep(e.target.files[0], 'icon'); e.target.value = ''; });
$('icon-remove').addEventListener('click', () => { clear('icon'); resetIcon(); });
$('icon-reset').addEventListener('click', resetIcon);

$('reset-all').addEventListener('click', () => {
  clear('bg'); clear('icon'); setIconBox(null); iconControls();
  applySettings(DEFAULTS); paintBase(); changed();
});

// ----- the icon: drag it to move it, drag an edge or corner to resize it, or nudge it with the arrow keys
// while the preview has focus. Resizing keeps the icon's shape; with shift held, only the dragged side moves.
const toCanvas = (e) => { const b = canvas.getBoundingClientRect(); return { x: (e.clientX - b.left) * W / b.width, y: (e.clientY - b.top) * H / b.height, k: b.width / W }; };
const inIcon = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const overIcon = (e) => inIcon(toCanvas(e), iconRect() || defaultSpot()); // over the icon, or the square where one would go
// a grabbed edge or corner, as which way each side moves: -1 the left/top edge, 1 the right/bottom edge, 0 neither
const CURSOR = { '-1,-1': 'nwse-resize', '1,1': 'nwse-resize', '1,-1': 'nesw-resize', '-1,1': 'nesw-resize', '0,-1': 'ns-resize', '0,1': 'ns-resize', '-1,0': 'ew-resize', '1,0': 'ew-resize' };
function handleAt(p, r) {
  const tol = 9 / p.k; // about 9 screen px either side of an edge
  if (p.x < r.x - tol || p.x > r.x + r.w + tol || p.y < r.y - tol || p.y > r.y + r.h + tol) return null;
  // anywhere along an edge, not just on its handle; near two edges at once is a corner. On a small icon the
  // grab zones inside it shrink, so its middle can still be dragged to move it
  const tx = Math.min(tol, r.w / 4), ty = Math.min(tol, r.h / 4);
  const side = (v, lo, size, t) => (v <= lo + t && v >= lo - tol ? -1 : v >= lo + size - t && v <= lo + size + tol ? 1 : 0);
  const hx = side(p.x, r.x, r.w, tx), hy = side(p.y, r.y, r.h, ty);
  return hx || hy ? [hx, hy] : null;
}
const MIN = 16;
// the box after dragging handle [hx, hy] by (dx, dy) from box b. The edge (or corner) across from the handle stays put
function resized(b, [hx, hy], dx, dy, free) {
  let w = b.w + hx * dx, h = b.h + hy * dy;
  if (!free) { // keep the shape: a corner follows whichever way the pointer moved further; a side scales the other side with it
    const s = hx && hy ? Math.max(w / b.w, h / b.h) : hx ? w / b.w : h / b.h;
    const k = Math.max(s, MIN / Math.min(b.w, b.h)); // never below MIN on its short side, never flipped
    w = b.w * k; h = b.h * k;
  } else { w = hx ? Math.max(MIN, w) : b.w; h = hy ? Math.max(MIN, h) : b.h; }
  // no further than the thumbnail's edges: the most each side can grow, given which edge stays put
  const room = (pos, size, edge, total) => (edge === -1 ? pos + size : edge === 1 ? total - pos : 2 * Math.min(pos + size / 2, total - pos - size / 2));
  const maxW = room(b.x, b.w, hx, W), maxH = room(b.y, b.h, hy, H);
  if (free) { w = Math.min(w, maxW); h = Math.min(h, maxH); } else { const k = Math.min(1, maxW / w, maxH / h); w *= k; h *= k; }
  const place = (pos, size, newSize, edge) => (edge === -1 ? pos + size - newSize : edge === 1 ? pos : pos + (size - newSize) / 2);
  return { x: place(b.x, b.w, w, hx), y: place(b.y, b.h, h, hy), w, h };
}
let drag = null;

// the selection box and, with no icon yet, a dashed square where one would go. Both are page elements laid over
// the canvas (so they are never in the download), placed in percent of the thumbnail inside a frame the canvas fills
const sel = $('icon-sel'), slot = $('icon-slot'), selOn = { hover: false, drag: false, keys: false, drop: false };
function overCanvas(el, r) {
  Object.assign(el.style, { left: `${r.x / W * 100}%`, top: `${r.y / H * 100}%`, width: `${r.w / W * 100}%`, height: `${r.h / H * 100}%` });
}
slot.addEventListener('click', () => $('icon-file').click());
function placeSel() {
  slot.hidden = !!state.icon; if (!state.icon) overCanvas(slot, defaultSpot());
  const r = iconRect(), show = !!r && (selOn.hover || selOn.drag || selOn.keys || selOn.drop);
  sel.hidden = !show; if (show) overCanvas(sel, r);
  sel.classList.toggle('is-drop', selOn.drop); slot.classList.toggle('is-drop', selOn.drop);
}
const setSel = (key, on) => { selOn[key] = on; placeSel(); };
// what the pointer is over: an edge or corner, the icon, or nothing
function target(p) {
  const r = iconRect(); if (!r) return null;
  const h = handleAt(p, r);
  return h ? { handle: h } : inIcon(p, r) ? { move: true } : null;
}
canvas.addEventListener('pointerdown', (e) => {
  const p = toCanvas(e), t = target(p); if (!t) return;
  drag = { id: e.pointerId, p0: p, box: iconRect(), handle: t.handle || null };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  canvas.style.cursor = drag.handle ? CURSOR[drag.handle] : 'grabbing'; e.preventDefault();
  canvas.focus({ preventScroll: true }); // preventDefault above also stops the click focusing the canvas, and the arrow keys nudge only while it has focus
  setSel('drag', true);
});
canvas.addEventListener('pointermove', (e) => {
  const p = toCanvas(e);
  if (!drag) {
    const t = target(p);
    canvas.style.cursor = t?.handle ? CURSOR[t.handle] : t ? 'grab' : '';
    if (!!t !== selOn.hover) setSel('hover', !!t);
    return;
  }
  if (e.pointerId !== drag.id) return;
  const dx = p.x - drag.p0.x, dy = p.y - drag.p0.y, b = drag.box;
  setIconBox(drag.handle ? resized(b, drag.handle, dx, dy, e.shiftKey) : { ...b, x: b.x + dx, y: b.y + dy });
  drawSoon();
});
const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const h = drag.handle; drag = null; iconControls(); canvas.style.cursor = h ? CURSOR[h] : 'grab'; setSel('drag', false);
};
canvas.addEventListener('pointerleave', () => { if (selOn.hover && !drag) setSel('hover', false); });
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 40 : 4, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  const r = iconRect(); if (!d || !r) return;
  e.preventDefault(); setIconBox({ ...r, x: r.x + d[0], y: r.y + d[1] }); selOn.keys = true; iconControls(); draw();
});
canvas.addEventListener('blur', () => { if (selOn.keys) setSel('keys', false); });

// ----- drop an image anywhere on the page: it becomes the background, or the icon when it is dropped on the icon (or
// on the dashed square where one would go). The preview's dashed line lights up while one is being dragged in, and
// the icon's box lights up instead when it is over the icon (like the fl colourizer). Counting enters and leaves
// keeps it steady over child elements. An image dragged out of 'recent' works the same, but only lands on the preview
let dragDepth = 0;
function dragState(e) {
  const on = dragDepth > 0 && canDrop(e), icon = on && overIcon(e);
  viewFrame.classList.toggle('is-dragover', on && !icon);
  if (selOn.drop !== icon) setSel('drop', icon);
}
const isFiles = (e) => !!e.dataTransfer?.types.includes('Files'); // text and links dragged around keep their normal behaviour
const isRecent = (e) => !!e.dataTransfer?.types.includes(DRAG_TYPE);
const isImageDrag = (e) => isFiles(e) || isRecent(e);
// on the preview, counting the dashed outline drawn just outside it
function onPreview(e) {
  const b = viewFrame.getBoundingClientRect(), pad = 10;
  return e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
}
const canDrop = (e) => isFiles(e) || onPreview(e); // for an image drag: files land anywhere, recent ones on the preview
const endImageDrag = () => { dragDepth = 0; dragState(); };
addEventListener('dragenter', (e) => { if (isImageDrag(e)) { dragDepth++; dragState(e); } });
addEventListener('dragleave', (e) => { if (!isImageDrag(e)) return; dragDepth = Math.max(0, dragDepth - 1); dragState(e); });
addEventListener('dragover', (e) => {
  if (!isImageDrag(e)) return;
  if (canDrop(e)) e.preventDefault(); // allows the drop
  if (dragDepth) dragState(e);
});
addEventListener('dragend', endImageDrag); // a drag out of 'recent' that was let go somewhere else
addEventListener('drop', async (e) => {
  if (!isImageDrag(e)) return;
  e.preventDefault();
  const fromRecent = isRecent(e), image = fromRecent ? recent.dragged(e.dataTransfer.getData(DRAG_TYPE)) : e.dataTransfer?.files[0];
  const allowed = canDrop(e), key = overIcon(e) ? 'icon' : 'bg';
  endImageDrag();
  if (!allowed || (fromRecent && !image)) return;
  const ok = await (fromRecent ? SETTERS[key](image) : useAndKeep(image, key)); // a dropped file goes into 'recent' too
  // clears a 'loading…' from a link this drop overtook, or an older error
  if (fromRecent && ok !== null) msg(ok ? '' : "couldn't use that image", !ok);
});

// ----- the viewer's light / dark and full screen buttons (shared with the fl colourizer). Escape leaves full screen
const theme = initViewerTheme(document.querySelector('.tool-viewer'), 'kkura-thumbnail-viewer-theme', () => $('view-theme'));
$('view-theme').addEventListener('click', theme.toggle);
const full = initFullScreen($('work'), () => $('view-full'));
$('view-full').addEventListener('click', () => full.setFull(!full.isFull()));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && full.isFull()) full.setFull(false); });

// ----- download. jpg is the default: youtube refuses thumbnails over 2 MB, so the quality steps down until it fits
const LIMIT = 2 * 1024 * 1024;
const dlMsg = (text) => { const m = $('dl-msg'); m.textContent = text; m.hidden = !text; };
const toBlob = (type, q) => new Promise((res) => canvas.toBlob(res, type, q));
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('dl-jpg').addEventListener('click', async () => {
  let blob = null;
  for (const q of [0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3]) { blob = await toBlob('image/jpeg', q); if (!blob || blob.size <= LIMIT) break; }
  if (!blob) { dlMsg('could not make the image. try again, or download the .png'); return; }
  save(blob, 'thumbnail.jpg');
  dlMsg(blob.size > LIMIT ? 'this .jpg is over youtube’s 2 MB limit: try a less detailed background' : '');
});
$('dl-png').addEventListener('click', async () => {
  const blob = await toBlob('image/png');
  if (blob) { save(blob, 'thumbnail.png'); dlMsg(''); } else dlMsg('could not make the image. try again');
});

// ----- start once the pixel font is in, so the first frame isn't drawn in a fallback font
restoreSettings(); paintShade(); iconControls(); paintBase();
draw();
document.fonts.load(FONT).then(draw, draw);
arrowImg.decode().then(draw, () => {});
