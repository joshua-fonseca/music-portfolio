// fl-colourize page: upload, progress bar, load the project. All client-side.
import { parseFLP, writeFLP } from './flp.js';
import { buildModel, MIN_MAJOR } from './flp-model.js';
import { applyColours, applyNames } from './flp-recolour.js';
import { mountViewer } from './playlist-view.js';
import { createColourState, normaliseHex } from './colour-state.js';
import { SUN, MOON } from './shell.js';
import { planRamp } from './gradient.js';
import { extractPalette, orderStops } from './palette.js';
import { createPicker } from './colourpicker.js';

const $ = (id) => document.getElementById(id);
const fileInput = $('file'), stage = $('stage');
const SHOW_MS = 500; // minimum time the bar takes to fill, even when loading is instant

const MAX_FLP_BYTES = 200 * 1024 * 1024; // the biggest real project seen was 47 MB
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
let project = null; // { name, buf, model }
const baseName = (fileName) => fileName.replace(/\.flp$/i, '');
// "project name:" above the viewer: the uploaded file's name without .flp, or n/a (greyed) when there is none
function showProjectName() {
  const el = document.getElementById('proj-name'), name = project ? baseName(project.name) : '';
  el.textContent = name || 'n/a'; el.title = name;
  el.closest('.tool-proj').classList.toggle('is-none', !name);
  fitProjectName();
}
let fitKey = '';
// a line wider than its space scrolls leftwards for ever (about 50px a second); re-checked whenever the row is resized
function fitProjectName() {
  const box = document.querySelector('.tool-proj'), clip = box.querySelector('.tool-proj__clip'), track = clip.firstElementChild;
  const key = clip.clientWidth + '|' + track.firstElementChild.textContent; // the room and the text: nothing else matters
  if (key === fitKey) return; // unchanged, so the ticker keeps running where it is
  fitKey = key;
  track.querySelectorAll('[data-copy]').forEach((c) => c.remove());
  box.classList.remove('is-scrolling');
  const item = track.firstElementChild, w = item.getBoundingClientRect().width;
  if (w <= clip.clientWidth + 1) return;
  const copy = item.cloneNode(true); copy.dataset.copy = ''; copy.setAttribute('aria-hidden', 'true'); copy.querySelector('[id]')?.removeAttribute('id');
  track.append(copy);
  const step = copy.getBoundingClientRect().left - item.getBoundingClientRect().left; // one line plus the gap
  track.style.setProperty('--shift', -step + 'px');
  track.style.setProperty('--dur', step / 50 + 's');
  box.classList.add('is-scrolling');
}
new ResizeObserver(() => fitProjectName()).observe(document.querySelector('.tool-dl'));

// light / dark for the viewer only, remembered between visits. Until it is used the viewer follows the site's theme.
const VIEWER_THEME_KEY = 'kkura-viewer-theme';
const viewerBox = document.querySelector('.tool-viewer');
const siteTheme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
const viewerTheme = () => viewerBox.dataset.theme || siteTheme();
function paintViewerTheme() { // the button is the viewer's (top right corner), so it exists only while a project is open
  const viewerThemeBtn = $('pv-host').querySelector('.pv-vtheme'); if (!viewerThemeBtn) return;
  const next = viewerTheme() === 'dark' ? 'light' : 'dark';
  viewerThemeBtn.innerHTML = next === 'light' ? SUN : MOON;
  viewerThemeBtn.title = `viewer: switch to ${next} mode`; viewerThemeBtn.setAttribute('aria-label', viewerThemeBtn.title);
}
// any theme change, the page's or the viewer's own: the button's icon and the playlist's canvas colours follow
function themeChanged() { paintViewerTheme(); viewer?.retheme(); }
function setViewerTheme(t) {
  viewerBox.dataset.theme = t;
  try { localStorage.setItem(VIEWER_THEME_KEY, t); } catch { /* private mode */ }
  themeChanged();
}
try { const saved = localStorage.getItem(VIEWER_THEME_KEY); if (saved === 'light' || saved === 'dark') viewerBox.dataset.theme = saved; } catch { /* private mode */ }
$('pv-host').addEventListener('click', (e) => { if (e.target.closest('.pv-vtheme')) setViewerTheme(viewerTheme() === 'dark' ? 'light' : 'dark'); });
new MutationObserver(themeChanged).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); // the site's own toggle
let viewer = null;
let colours = null; // colour state of the loaded project
let unsubscribe = null;

// ----- left controls: picker, selection info, reset buttons
const picker = createPicker($('cp'), { onChange: (hex) => applyPicked(hex) });
picker.setEnabled(false);
const btn = { deselect: $('btn-deselect'), reset: $('btn-reset'), resetName: $('btn-reset-name'), resetAll: $('btn-reset-all') };
const showResetSubs = (on) => document.querySelectorAll('.tool-btn-row .tool-btn__sub').forEach((s) => { s.hidden = !on; });
const toggleAllInTrack = $('btn-alltrack');
let allInTrack = false; // "recolour all in track": a selected track takes everything placed on it along
const PLURAL = { track: 'tracks', pattern: 'patterns', sample: 'samples', automation: 'automations' };

// what a colour change touches: the selection, plus (with "all in track") everything placed on each selected track
function targets() {
  const sel = viewer?.getSelection() || [];
  if (!allInTrack || !project) return sel;
  const out = new Map(), add = (kind, key) => out.set(kind + ':' + key, { kind, key });
  for (const s of sel) {
    add(s.kind, s.key);
    if (s.kind === 'track') for (const it of project.model.items) if (it.track === s.key) add(it.kind === 'pattern' ? 'pattern' : 'channel', it.ref);
  }
  return [...out.values()];
}
// One drag (or one visit to the hex field) in the picker is one undo step, however many colours it passes through
let stroke = 0;
const endStroke = () => { stroke++; };
$('cp').addEventListener('pointerdown', endStroke, true);
$('cp').addEventListener('focusout', endStroke);
function applyPicked(hex) {
  const t = targets();
  if (t.length) colours.setMany(t, hex, 'pick ' + stroke); // with nothing selected the picker is just a picker
}
function setAllInTrack(on) {
  allInTrack = on;
  toggleAllInTrack.setAttribute('aria-pressed', String(on));
  showResetSubs(on);
  syncButtons();
}
toggleAllInTrack.addEventListener('click', () => setAllInTrack(!allInTrack));

// what the left side shows for the current selection
function syncSelection() {
  endStroke(); paintSelection();
}
// the selection as shown on the left; also run after any change, so a rename shows there straight away
function paintSelection() {
  const sel = viewer?.getSelection() || [];
  const types = [...new Set(sel.map((s) => s.type))];
  let kind = 'none', name = 'none';
  if (sel.length === 1) { kind = sel[0].type; name = sel[0].name || 'none'; }
  else if (sel.length > 1) {
    kind = types.length === 1 ? `${sel.length} ${PLURAL[types[0]]}` : `${sel.length} items`;
  }
  $('sel-type').textContent = kind;
  const nameBox = $('sel-name'), many = sel.length > 1;
  nameBox.classList.toggle('is-list', many);
  if (!many) nameBox.textContent = name;
  else nameBox.replaceChildren(...sel.map((s) => { // one per line; names come from the file, so set as text
    const line = document.createElement('span'); line.textContent = s.name; return line;
  }));
  // the toggle is only available while a track is selected (and switches itself off otherwise)
  const hasTrack = sel.some((s) => s.type === 'track');
  toggleAllInTrack.disabled = !hasTrack;
  if (!hasTrack && allInTrack) setAllInTrack(false);
  syncButtons();
}
// the download button: only when something differs from the file
function syncDownload(n = colours ? colours.changeCount() : 0) {
  const b = $('download-btn');
  b.disabled = !n;
  b.title = n ? `save a new .flp with ${n} change${n === 1 ? '' : 's'}` : 'change a colour or name first';
}
// ----- undo / redo (the two links above the viewer, and the usual keys)
const hist = { undo: $('undo-btn'), redo: $('redo-btn') };
function syncHistory() {
  for (const [what, b] of Object.entries(hist)) {
    const n = colours ? colours[what + 'Count']() : 0;
    b.disabled = !n; b.textContent = n ? `${what} (${n})` : what;
  }
}
function travel(what) {
  if (!colours || !colours[what + 'Count']()) return;
  endStroke(); colours[what](); syncPickerToSelection(); gradMessage('');
}
for (const [what, b] of Object.entries(hist)) b.addEventListener('click', () => travel(what));
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const what = e.key.toLowerCase() === 'z' ? (e.shiftKey ? 'redo' : 'undo') : null;
  if (!what || !colours || e.target.matches?.('input, textarea')) return; // text fields keep their own undo
  e.preventDefault(); travel(what);
});
function syncButtons() {
  const sel = viewer?.getSelection() || [];
  btn.deselect.disabled = !sel.length;
  const t = targets(), changes = colours.changeCount();
  btn.reset.disabled = !t.some((s) => colours.colourChanged(s.kind, s.key));
  btn.resetName.disabled = !t.some((s) => colours.nameChanged(s.kind, s.key));
  btn.resetAll.disabled = !changes;
  syncDownload(changes); syncHistory();
  if (btn.resetAll.disabled) cancelResetAll();
}
// the picker shows the colour of the last thing picked
function syncPickerToSelection() {
  const sel = viewer?.getSelection() || [];
  if (sel.length) { const last = sel[sel.length - 1]; picker.setColour(colours.getHex(last.kind, last.key)); }
}

btn.deselect.addEventListener('click', () => viewer?.clearSelection());
btn.reset.addEventListener('click', () => {
  colours.resetColours(targets());
  syncPickerToSelection();
});
btn.resetName.addEventListener('click', () => colours.resetNames(targets()));
// reset all asks for a second click so a stray click doesn't throw work away
let resetAllTimer = 0;
function cancelResetAll() { clearTimeout(resetAllTimer); btn.resetAll.textContent = 'reset all'; delete btn.resetAll.dataset.armed; }
btn.resetAll.addEventListener('click', () => {
  if (btn.resetAll.dataset.armed) { cancelResetAll(); colours.resetAll(); syncPickerToSelection(); return; }
  btn.resetAll.dataset.armed = '1'; btn.resetAll.textContent = 'click again to reset everything';
  resetAllTimer = setTimeout(cancelResetAll, 3000);
});

// ----- gradient builder
const grad = { first: $('g-first'), second: $('g-second'), from: $('g-from'), to: $('g-to'), apply: $('btn-apply'), msg: $('grad-msg'),
  mode: $('g-mode'), order: $('g-order'), imgBtn: $('g-img-btn'), imgFile: $('g-img-file'), count: $('g-count') };
const segButtons = (seg) => [...seg.querySelectorAll('button')];
const gradEls = [grad.first, grad.second, $('g-first-paste'), $('g-second-paste'), grad.from, grad.to, grad.apply, grad.imgBtn, grad.count, ...segButtons(grad.mode), ...segButtons(grad.order)];
function gradMessage(text, isError = false) { grad.msg.textContent = text; grad.msg.classList.toggle('is-error', isError); }

// a sliding switch: one option on at a time, the thumb glides to it
function seg(el, onChange) {
  const buttons = segButtons(el);
  let current = buttons.find((b) => b.getAttribute('aria-checked') === 'true').dataset.value;
  const set = (value) => {
    current = value; delete el.dataset.none;
    buttons.forEach((b, i) => { const on = b.dataset.value === value; b.setAttribute('aria-checked', String(on)); if (on) el.style.setProperty('--i', i); });
  };
  buttons.forEach((b) => b.addEventListener('click', () => { set(b.dataset.value); onChange(b.dataset.value); }));
  // no option lit (the colours were arranged by hand); value() still remembers the last one chosen
  const clear = () => { el.dataset.none = ''; buttons.forEach((b) => b.setAttribute('aria-checked', 'false')); };
  return { set, clear, value: () => current };
}

// "from image": colours picked out of a picture; clicking one leaves it out
let imageStops = [], imagePixels = null;
const modeSwitch = seg(grad.mode, (v) => { setMode(v); });
const orderSwitch = seg(grad.order, () => { imageStops = orderStops(imageStops, orderSwitch.value()); paintStops(); paintGradient(); });
function setMode(v) {
  $('g-two').hidden = v !== 'two'; $('g-img').hidden = v !== 'image';
  gradMessage(''); paintGradient();
}
// the colours the gradient runs through right now (null when they aren't usable yet)
function currentStops() {
  if (modeSwitch.value() === 'image') return imageStops.length >= 2 ? imageStops : null;
  const a = normaliseHex(grad.first.value), b = normaliseHex(grad.second.value);
  return a && b ? [a, b] : null;
}
// Swatches: drag one (or use the arrow keys) to change the order; the small x in its corner leaves it out.
function readOrder(box) {
  const next = [...box.children].map((el) => el.dataset.hex);
  if (next.join() === imageStops.join()) return; // dropped back where it was: the chosen order still holds
  imageStops = next; orderSwitch.clear(); paintGradient();
}
function moveTo(box, sw, kids, from, to) { box.insertBefore(sw, to > from ? kids[to].nextSibling : kids[to]); }
function leaveOut(box, sw) {
  if (imageStops.length <= 2) return gradMessage('a gradient needs at least 2 colours', true);
  imageStops.splice([...box.children].indexOf(sw), 1); gradMessage(''); paintStops(); paintGradient();
}
function wireSwatch(sw, box) {
  // Moving the swatch in the page makes the browser let go of the pointer, so the drag is followed on
  // the whole window instead of on the swatch itself.
  sw.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.tool-swatch__x')) return;
    const br = sw.getBoundingClientRect(), id = e.pointerId;
    const d = { x0: e.clientX, y0: e.clientY, grabX: e.clientX - br.left, grabY: e.clientY - br.top, moved: false };
    const move = (ev) => {
      if (ev.pointerId !== id || !sw.isConnected) return; // the swatches may have been repainted mid-drag
      if (!d.moved) {
        if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < 5) return; // not a drag yet
        d.moved = true; sw.classList.add('is-dragging'); box.classList.add('is-sorting');
      }
      const r = box.getBoundingClientRect(), kids = [...box.children];
      const to = Math.max(0, Math.min(kids.length - 1, Math.floor(((ev.clientX - r.left) / r.width) * kids.length)));
      const from = kids.indexOf(sw);
      if (to !== from) moveTo(box, sw, kids, from, to); // the others slide aside
      // the swatch follows the pointer freely (up and down too); only the sideways position picks the slot
      sw.style.transform = `translate(${ev.clientX - r.left - d.grabX - sw.offsetLeft}px, ${ev.clientY - r.top - d.grabY}px)`;
    };
    const end = (ev) => {
      if (ev.pointerId !== id) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      sw.classList.remove('is-dragging'); box.classList.remove('is-sorting');
      if (!d.moved || !sw.isConnected) return; // a repaint during the drag already replaced these swatches
      sw.style.transition = 'transform .15s ease'; sw.style.transform = ''; // glide into its slot
      setTimeout(() => { sw.style.transition = ''; }, 170);
      readOrder(box); gradMessage('');
    };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  });
  sw.addEventListener('keydown', (e) => {
    if (e.target !== sw || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const kids = [...box.children], from = kids.indexOf(sw), to = from + (e.key === 'ArrowRight' ? 1 : -1);
    if (to < 0 || to >= kids.length) return;
    moveTo(box, sw, kids, from, to);
    sw.focus(); readOrder(box);
  });
}
function paintStops() {
  const box = $('g-swatches'); box.textContent = '';
  for (const hex of imageStops) {
    const sw = document.createElement('div');
    sw.className = 'tool-swatch'; sw.style.background = hex; sw.dataset.hex = hex; sw.tabIndex = 0;
    sw.title = `${hex}. drag to move`;
    sw.setAttribute('aria-label', `${hex}. left and right arrows move it`);
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'tool-swatch__x'; x.textContent = '×'; x.setAttribute('aria-label', `leave out ${hex}`); x.title = 'leave this colour out';
    x.addEventListener('click', () => leaveOut(box, sw));
    sw.append(x);
    wireSwatch(sw, box);
    box.append(sw);
  }
  $('g-img-hint').hidden = !imageStops.length;
}
function pickFromImage() {
  if (!imagePixels) return;
  const n = Math.max(2, Math.min(8, Math.round(Number(grad.count.value)) || 5));
  imageStops = orderStops(extractPalette(imagePixels, n), orderSwitch.value());
  orderSwitch.set(orderSwitch.value()); // a fresh pick is sorted again, so show that
  paintStops(); paintGradient();
  gradMessage(imageStops.length < 2 ? 'that image has too few different colours' : '', imageStops.length < 2);
}
async function loadImage(file) {
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) return gradMessage('that image is too big (over 30 MB)', true);
  if (file.type === 'image/svg+xml') return gradMessage('use a png, jpg or webp image', true);
  try {
    // let the browser shrink it while decoding, so a huge picture never has to sit in memory at full size
    const bmp = await createImageBitmap(file, { resizeWidth: 80, resizeHeight: 80, resizeQuality: 'low' });
    const c = document.createElement('canvas'); // a small copy is plenty for finding colours
    c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    imagePixels = g.getImageData(0, 0, c.width, c.height).data;
    grad.imgBtn.textContent = 'choose a different image';
    pickFromImage();
  } catch {
    gradMessage('couldn’t read that image. try a png or jpg', true);
  }
}
grad.imgBtn.addEventListener('click', () => grad.imgFile.click());
grad.imgFile.addEventListener('change', () => { loadImage(grad.imgFile.files[0]); grad.imgFile.value = ''; });
grad.count.addEventListener('change', pickFromImage);

function paintGradient() {
  const a = normaliseHex(grad.first.value), b = normaliseHex(grad.second.value);
  $('g-first-sw').style.background = a || 'transparent';
  $('g-second-sw').style.background = b || 'transparent';
  const stops = currentStops();
  $('g-preview').style.background = stops ? `linear-gradient(in oklab to right, ${stops.join(', ')})` : 'transparent';
  grad.first.classList.toggle('is-bad', !!grad.first.value && !a);
  grad.second.classList.toggle('is-bad', !!grad.second.value && !b);
}
[grad.first, grad.second].forEach((el) => el.addEventListener('input', paintGradient));
// the small link under each box copies in whatever the colour picker is showing
[grad.first, grad.second].forEach((el) => $(el.id + '-paste').addEventListener('click', () => { el.value = picker.getColour(); paintGradient(); }));

// the banner listing things that sit on several of the tracks being recoloured
const typeOf = (c) => (c.kind === 'pattern' ? 'pattern' : project.model.channels.get(c.key)?.type === 5 ? 'automation' : 'sample');
const nameOfEntity = (c) => colours.getName(c.kind, c.key) || `${typeOf(c)} ${c.key}`;
const trackList = (t) => (t.length < 2 ? String(t[0]) : t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1]);
function showConflicts(conflicts) {
  const order = { pattern: 0, sample: 1, automation: 2 };
  const sorted = [...conflicts].sort((a, b) => order[typeOf(a)] - order[typeOf(b)] || a.key - b.key);
  const box = $('banner-text');
  box.textContent = '';
  const head = document.createElement('p'); head.textContent = 'cannot recolour due to following conflicts:';
  const ul = document.createElement('ul');
  for (const c of sorted) { // names come from the file, so they are set as text, never as HTML
    const li = document.createElement('li');
    const name = document.createElement('span'); name.className = 'tool-banner__name'; name.textContent = nameOfEntity(c);
    li.append(`- ${typeOf(c)} `, name, ` in track ${trackList(c.tracks)}`);
    ul.append(li);
  }
  box.append(head, ul);
  // the note at the bottom names whichever kinds are actually in the list
  const kinds = [...new Set(sorted.map(typeOf))];
  $('banner-types').textContent = kinds.length < 2 ? kinds[0] : kinds.slice(0, -1).join(', ') + ' or ' + kinds.at(-1);
  $('banner').hidden = false;
  $('banner').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
const hideBanner = () => { $('banner').hidden = true; };

grad.apply.addEventListener('click', () => {
  if (!project) return;
  const stops = currentStops();
  const from = Number(grad.from.value), to = Number(grad.to.value), max = project.model.tracks.length;
  if (!stops) {
    paintGradient();
    return gradMessage(modeSwitch.value() === 'image' ? 'choose an image first' : 'enter both colours as hex, like #aabbcc', true);
  }
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > max) return gradMessage(`tracks must be whole numbers from 1 to ${max}`, true);
  if (from > to) return gradMessage('the first track must come before the last track', true);
  const plan = planRamp(project.model.items, stops, from, to);
  if (plan.conflicts.length) { // block the whole apply: nothing is changed
    showConflicts(plan.conflicts);
    return gradMessage('nothing was applied. see the box above', true);
  }
  hideBanner();
  colours.setEach(plan.entries);
  syncPickerToSelection();
  gradMessage(`applied to tracks ${from} to ${to}`);
});

// default range: track 1 through the last track that has a name or clips
function defaultRange(model) {
  const last = Math.max(1, ...model.items.map((i) => i.track), ...model.tracks.filter((t) => t.name).map((t) => t.index));
  return [1, Math.min(last, model.tracks.length)];
}

function resetControls() {
  unsubscribe?.(); unsubscribe = null; colours = null;
  picker.setEnabled(false);
  $('sel-type').textContent = 'none'; $('sel-name').textContent = 'none'; $('sel-name').classList.remove('is-list');
  Object.values(btn).forEach((b) => { b.disabled = true; });
  syncDownload(); syncHistory();
  toggleAllInTrack.disabled = true;
  gradEls.forEach((el) => { el.disabled = true; });
  gradMessage(''); hideBanner();
  allInTrack = false; toggleAllInTrack.setAttribute('aria-pressed', 'false'); showResetSubs(false);
  cancelResetAll();
}

// ----- progress bar: fast at the start, slowing toward the end (ease-out)
const ease = (t) => 1 - Math.pow(1 - t, 3);
function setProgress(frac) {
  const pct = Math.round(frac * 100);
  $('progress-fill').style.width = pct + '%';
  $('progress').setAttribute('aria-valuenow', String(pct));
  $('pct').textContent = pct >= 100 ? 'done.' : pct + '%';
}

function animate(finishedRef) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    (function frame(now) {
      const e = now - t0;
      let f = ease(Math.min(e / SHOW_MS, 1));
      if (!finishedRef.done) f = Math.min(f, 0.95); // never reach 100% before the work is really finished
      setProgress(f);
      if (finishedRef.done && e >= SHOW_MS) { setProgress(1); resolve(); } else requestAnimationFrame(frame);
    })(t0);
  });
}

function setCaption(text, isError = false) {
  const c = $('caption');
  c.classList.remove('is-visible'); // restart the fade-in each time
  c.textContent = text;
  c.classList.toggle('is-error', isError);
  if (text) { void c.offsetWidth; c.classList.add('is-visible'); }
}

// single-line text that is as big as it can be (up to maxPx) while still fitting its box
function fitLine(el, maxPx, minPx, textEl) {
  const need = () => (textEl ? textEl.getBoundingClientRect().width : el.scrollWidth);
  let size = maxPx;
  el.style.fontSize = size + 'px';
  const have = el.clientWidth;
  if (need() <= have) return;
  size = Math.max(minPx, Math.floor(maxPx * (have / need()) * 10) / 10);
  el.style.fontSize = size + 'px';
  // borders and the like don't shrink with the text, so the estimate can still be a few pixels over
  while (need() > have && size > minPx) el.style.fontSize = (size = Math.max(minPx, size - 0.2)) + 'px';
}
const keys = $('keys'), keysText = keys.querySelector('.tool-keys__text');
const fitTexts = () => fitLine(keys, 17, 7, keysText);
new ResizeObserver(fitTexts).observe(keys);
addEventListener('load', fitTexts);
document.fonts?.ready.then(fitTexts);

// ----- resizable controls column: drag the handle to its right, or focus it and use the arrow keys.
// The width asked for goes in --side-w; the stylesheet keeps it within limits.
{
  const handle = $('side-resize'), side = handle.previousElementSibling, work = $('work');
  const setSideW = (px) => work.style.setProperty('--side-w', px + 'px');
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); handle.setPointerCapture(e.pointerId); handle.classList.add('is-dragging');
    const x0 = e.clientX, w0 = side.offsetWidth, ac = new AbortController();
    handle.addEventListener('pointermove', (ev) => setSideW(w0 + ev.clientX - x0), { signal: ac.signal });
    const end = () => { ac.abort(); handle.classList.remove('is-dragging'); setSideW(side.offsetWidth); }; // forget any overshoot past the limits
    handle.addEventListener('pointerup', end, { signal: ac.signal }); handle.addEventListener('pointercancel', end, { signal: ac.signal });
  });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); setSideW(side.offsetWidth + (e.key === 'ArrowRight' ? 16 : -16));
  });
}

// ----- full screen: the viewer and the controls beside it fill the browser window (the button is in the viewer's top-right)
const FULL_ICON = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4"><path d="${d}"/></svg>`;
const ICON_GROW = FULL_ICON('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'), ICON_SHRINK = FULL_ICON('M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5');
let pageScroll = 0;
const isFull = () => $('work').classList.contains('is-full');
function paintFullButton() {
  const b = $('pv-host').querySelector('.pv-full'); if (!b) return;
  const label = isFull() ? 'exit full screen (esc)' : 'full screen';
  b.innerHTML = isFull() ? ICON_SHRINK : ICON_GROW; b.title = label; b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(isFull()));
}
function setFull(on) {
  if (on === isFull()) return;
  if (on) pageScroll = scrollY;
  $('work').classList.toggle('is-full', on);
  if (!on) scrollTo({ top: pageScroll, behavior: 'instant' }); // back to where the page was
  paintFullButton();
}
$('pv-host').addEventListener('click', (e) => { if (e.target.closest('.pv-full')) setFull(!isFull()); });
// Escape in full screen: first clears a selection, then (with nothing selected) leaves full screen
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !isFull() || e.target.closest?.('.pv-rename')) return; // escape in the rename box only closes that
  if (viewer?.getSelection().length) viewer.clearSelection(); else setFull(false);
}, true);

function showStage(state) {
  if (state !== 'loaded') setFull(false);
  $('tool').toggleAttribute('data-loaded', state === 'loaded');
  stage.dataset.state = state;
  $('stage-empty').hidden = state !== 'empty';
  $('pv-host').hidden = state !== 'loaded';
}

async function loadFile(file, { caption = 'successfully uploaded' } = {}) {
  if (!file) return;
  setCaption('');
  setProgress(0);
  const ref = { done: false };
  const anim = animate(ref);
  let result, error;
  try {
    if (!/\.flp$/i.test(file.name)) throw new Error('that isn’t an .flp file');
    if (file.size > MAX_FLP_BYTES) throw new Error('that file is too big for this tool (over 200 MB)');
    const buf = await file.arrayBuffer();
    const parsed = parseFLP(new Uint8Array(buf));
    const model = buildModel(parsed);
    if (!model.playlistOk) {
      throw new Error(parseInt(model.version, 10) >= MIN_MAJOR
        ? `this project’s format isn’t recognised (saved by FL Studio ${model.version}). it may be newer than this tool supports`
        : `this project isn’t supported. it looks like it was saved by an older FL Studio than ${MIN_MAJOR}`);
    }
    result = { name: file.name, buf, model };
  } catch (e) {
    error = e;
  }
  ref.done = true;
  await anim;
  if (error) {
    project = null; showProjectName();
    viewer?.destroy(); viewer = null; resetControls();
    $('pct').textContent = 'error';
    setCaption(error.message.startsWith('that') || error.message.startsWith('this') ? error.message : 'couldn’t read that file: ' + error.message, true);
    showStage('empty');
    return;
  }
  project = result; showProjectName();
  setCaption(caption);
  viewer?.destroy(); resetControls();
  showStage('loaded'); // the host must be visible before it is measured
  colours = createColourState(result.model);
  viewer = mountViewer($('pv-host'), result.model, { state: colours, onSelect: () => { syncPickerToSelection(); syncSelection(); } });
  paintFullButton(); paintViewerTheme();
  // changes come in fast while the picker is dragged: the left side is repainted at most once a frame
  let paintRaf = 0;
  unsubscribe = colours.subscribe(() => { paintRaf ||= requestAnimationFrame(() => { paintRaf = 0; paintSelection(); }); });
  picker.setEnabled(true);
  const [from, to] = defaultRange(result.model);
  gradEls.forEach((el) => { el.disabled = false; });
  grad.from.max = grad.to.max = String(result.model.tracks.length);
  grad.from.value = String(from); grad.to.value = String(to);
  syncSelection();
}

// Build the new file from a fresh parse of the original bytes, so the original is never touched
// and the page's own copy stays as loaded.
function downloadRecoloured() {
  if (!project || !colours || !colours.changeCount()) return;
  try { saveCopy(); } catch (e) { setCaption('couldn’t save the file: ' + e.message, true); }
}
function saveCopy() {
  const parsed = parseFLP(new Uint8Array(project.buf));
  const model = buildModel(parsed);
  const unnamed = applyNames(parsed, model, colours.nameChanges()); // names first: a colour added later goes after a name added here
  const { skipped, skippedPatterns } = applyColours(parsed, model, colours.changes());
  // things the file had no place for a colour or name in
  const left = skipped.length + skippedPatterns.length + unnamed.tracks.length + unnamed.patterns.length + unnamed.channels.length;
  const blob = new Blob([writeFLP(parsed)], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = baseName(project.name) + ' (recoloured).flp';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  setCaption(left ? `saved. ${left} change${left === 1 ? '' : 's'} had nowhere to go in the file and kept FL’s default` : 'saved a new copy. your original is untouched');
}
$('download-btn').addEventListener('click', downloadRecoloured);
$('upload-btn').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { loadFile(fileInput.files[0]); fileInput.value = ''; });
// no project to hand: load one of mine, as if it had been uploaded
$('sample-btn').addEventListener('click', async () => {
  const b = $('sample-btn'); b.disabled = true;
  try {
    const res = await fetch('assets/samples/bang-bang-bang.flp');
    if (!res.ok) throw new Error(res.status);
    await loadFile(new File([await res.blob()], 'Bang Bang Bang (sample).flp'), { caption: 'loaded a sample project' });
  } catch {
    setCaption('couldn’t load the sample project. try again in a moment', true);
  } finally { b.disabled = false; }
});

// drag and drop anywhere on the page
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; stage.classList.add('is-dragover'); } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) stage.classList.remove('is-dragover'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; stage.classList.remove('is-dragover');
  loadFile(e.dataTransfer?.files[0]);
});

$('banner-close').addEventListener('click', hideBanner);
showStage('empty');
