// thumbnail maker: the images you have added, kept on this device for reuse and shown under the preview,
// newest first. They live in IndexedDB (localStorage is only about 5 MB, and holds text only). Nothing is uploaded.

import { initGemScrollbar } from './gem-scrollbar.js';

const MAX = 16;
const FULL = { w: 1920, h: 1080 }; // the thumbnail's size; a bigger picture is shrunk to just cover it, which is all a crop needs
const THUMB_H = 160; // px; the strip shows a small copy, so it never has to decode the full pictures
export const DRAG_TYPE = 'application/x-kkura-recent'; // marks a drag that started in the strip

let db;
function open() {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('kkura-thumbnail-recent', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('images', { autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}
// resolves with value() once the transaction has been committed
const committed = (tx, value) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve(value?.());
  tx.onabort = tx.onerror = () => reject(tx.error);
});
const store = async (mode) => (await open()).transaction('images', mode).objectStore('images');
// the images and their ids, read in one transaction so that they always line up
async function all() {
  const s = await store('readonly'), items = s.getAll(), ids = s.getAllKeys();
  return committed(s.transaction, () => [items.result, ids.result]);
}
async function remove(...gone) {
  const s = await store('readwrite');
  gone.forEach((id) => s.delete(id));
  return committed(s.transaction);
}

// a copy of a decoded picture scaled by k, or the file itself when it is already small enough
async function scaled(file, img, k) {
  if (k >= 1) return file;
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
  const cx = c.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(img, 0, 0, c.width, c.height);
  // webp is small and keeps see-through parts; a browser that can't write it gives a png
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('could not shrink'))), 'image/webp', 0.92));
}
// what is kept of a picture: itself (shrunk if bigger than needed), a small copy for the strip, and its corner's tone
async function prepare(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    const [blob, thumb] = await Promise.all([scaled(file, img, Math.max(FULL.w / w, FULL.h / h)), scaled(file, img, THUMB_H / h)]);
    return { blob, thumb, tone: cornerTone(img) };
  } finally { URL.revokeObjectURL(url); }
}
// tells a picture pasted again apart from a new one (null where the browser can't, e.g. over plain http)
async function fingerprint(file) {
  if (!crypto.subtle) return null;
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// whether the corner under a place's number is 'dark' or 'light', so the number can be the opposite. null when there is
// little picture there (see-through, or too narrow to reach the corner): the number then keeps the theme's colour
function cornerTone(img) {
  const w = img.naturalWidth, h = img.naturalHeight;
  if (w / h < 0.6) return null;
  const cx = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0, w * 0.25, h * 0.35, 0, 0, 8, 8);
  const px = cx.getImageData(0, 0, 8, 8).data;
  let light = 0, solid = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    light += a * (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]); solid += a;
  }
  if (solid < 32) return null; // more than half see-through
  return light / solid < 140 ? 'dark' : 'light';
}

// root holds the strip. Images are used by dragging them out of it, as the background or the icon. Returns keep(file),
// which adds an image to the front of the strip, and dragged(token), the image being dragged out of it (the token is the
// drag's own data: a drag from another window carries one this page doesn't know, and gets nothing)
export function initRecentImages(root) {
  const list = root.querySelector('.thumb-recent__list'), note = root.querySelector('.thumb-recent__msg');
  const msg = (text) => { note.textContent = text; };
  let held = null;
  let queue = Promise.resolve(); // saves and deletes go one at a time, so they don't trim or redraw over each other
  initGemScrollbar(root, list, root.querySelector('.thumb-recent__bar'));

  async function render() {
    const [items, ids] = await all();
    list.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src));
    list.textContent = '';
    for (let i = items.length - 1; i >= 0; i--) { // newest on the left
      const { blob, thumb = blob, tone } = items[i];
      const item = document.createElement('li');
      const pick = Object.assign(document.createElement('div'), { className: 'thumb-recent__item', draggable: true, title: 'drag onto the background or the icon' });
      // the picture itself is not draggable: a browser would offer it as a file, which drops anywhere on the page
      pick.append(Object.assign(document.createElement('img'), { src: URL.createObjectURL(thumb), alt: 'recent image', draggable: false }));
      pick.addEventListener('dragstart', (e) => { held = { blob, token: String(Math.random()) }; e.dataTransfer.setData(DRAG_TYPE, held.token); e.dataTransfer.effectAllowed = 'copy'; });
      pick.addEventListener('dragend', () => { held = null; }); // comes after the drop; lets the picture go
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'thumb-recent__del', textContent: '×', title: 'remove from recent' });
      del.setAttribute('aria-label', del.title);
      del.addEventListener('click', () => {
        queue = queue.then(async () => { await remove(ids[i]); msg(''); await render(); }).catch(() => msg("couldn't remove it"));
      });
      item.append(pick, del); list.append(item);
      if (tone) item.dataset.tone = tone;
    }
    for (let i = items.length; i < MAX; i++) { // tinted blanks hold the places not filled yet
      const slot = Object.assign(document.createElement('li'), { className: 'thumb-recent__slot' });
      slot.setAttribute('aria-hidden', 'true'); list.append(slot);
    }
  }

  async function add(file) {
    const [hash, kept] = await Promise.all([fingerprint(file), prepare(file)]);
    const added = await store('readwrite');
    added.add({ ...kept, hash });
    await committed(added.transaction);
    const [items, ids] = await all();
    // drop the older copy of the same picture, then the oldest past the limit
    const newest = items.length - 1;
    const same = ids.filter((id, i) => i < newest && hash && items[i].hash === hash);
    const rest = ids.filter((id) => !same.includes(id));
    await remove(...same, ...rest.slice(0, Math.max(0, rest.length - MAX)));
    await render(); list.scrollLeft = 0;
  }
  const keep = (file) => { queue = queue.then(() => add(file)).then(() => msg(''), () => msg("couldn't save: this browser's storage is full or blocked")); };

  render().catch(() => msg('not available: this browser is blocking storage'));
  return { keep, dragged: (token) => (held?.token === token ? held.blob : null) };
}
