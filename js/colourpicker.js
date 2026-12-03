// Photoshop-style colour picker: a saturation/brightness square, a vertical hue strip,
// a hex field and a copy button. No dependencies; the square and strip are CSS gradients.
import { normaliseHex, hexToRgb } from './colour-state.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function rgbToHsv({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: mx ? d / mx : 0, v: mx };
}
function hsvToHex({ h, s, v }) {
  const f = (n) => { const k = (n + h / 60) % 6; return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return '#' + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

export function createPicker(mount, { onChange = () => {} } = {}) {
  mount.innerHTML = `
    <div class="cp" aria-label="colour picker">
      <div class="cp__pick">
        <div class="cp__sv" tabindex="0" role="slider" aria-label="saturation and brightness (arrow keys move it, shift for bigger steps)" aria-valuemin="0" aria-valuemax="100"><div class="cp__dot"></div></div>
        <div class="cp__hue" tabindex="0" role="slider" aria-label="hue" aria-valuemin="0" aria-valuemax="360"><div class="cp__bar"></div></div>
      </div>
      <div class="cp__row">
        <span class="cp__swatch" aria-hidden="true"></span>
        <label class="cp__hex"><span aria-hidden="true">#</span><input type="text" maxlength="7" size="7" spellcheck="false" autocomplete="off" aria-label="hex colour"></label>
        <button type="button" class="cp__copy">copy</button>
      </div>
    </div>`;
  const $ = (s) => mount.querySelector(s);
  const root = $('.cp'), sv = $('.cp__sv'), dot = $('.cp__dot'), hue = $('.cp__hue'), bar = $('.cp__bar');
  const swatch = $('.cp__swatch'), input = $('input'), copyBtn = $('.cp__copy');

  let hsv = { h: 210, s: 0.5, v: 0.8 };
  let hex = hsvToHex(hsv);

  function paint() {
    sv.style.setProperty('--cp-hue', `hsl(${hsv.h}, 100%, 50%)`);
    dot.style.left = hsv.s * 100 + '%';
    dot.style.top = (1 - hsv.v) * 100 + '%';
    bar.style.top = (hsv.h / 360) * 100 + '%';
    swatch.style.background = hex;
    sv.setAttribute('aria-valuetext', `saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`);
    hue.setAttribute('aria-valuenow', String(Math.round(hsv.h)));
  }
  function showHex() { input.value = hex.slice(1); input.classList.remove('is-bad'); }

  // set from the outside (a selection changed, a reset...): does not call onChange
  function setColour(h) {
    const n = normaliseHex(h); if (!n) return;
    const next = rgbToHsv(hexToRgb(n));
    // grey or black has no hue / saturation of its own: keep what the user had
    if (next.s === 0 || next.v === 0) { next.h = hsv.h; if (next.v === 0) next.s = hsv.s; }
    hsv = next; hex = n; paint(); showHex();
  }
  // changed by the user
  function userSet(next) {
    hsv = { ...hsv, ...next };
    const h = hsvToHex(hsv);
    paint();
    if (h === hex) return;
    hex = h; showHex(); onChange(hex);
  }

  // drag on the square or the strip
  function drag(el, move) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); el.focus(); el.setPointerCapture(e.pointerId);
      move(e);
      const mv = (ev) => move(ev);
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }
  drag(sv, (e) => {
    const r = sv.getBoundingClientRect();
    userSet({ s: clamp((e.clientX - r.left) / r.width, 0, 1), v: 1 - clamp((e.clientY - r.top) / r.height, 0, 1) });
  });
  drag(hue, (e) => {
    const r = hue.getBoundingClientRect();
    userSet({ h: clamp((e.clientY - r.top) / r.height, 0, 1) * 360 });
  });
  sv.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d) return;
    e.preventDefault();
    userSet({ s: clamp(hsv.s + d[0], 0, 1), v: clamp(hsv.v + d[1], 0, 1) });
  });
  hue.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 15 : 1;
    const d = { ArrowUp: -step, ArrowLeft: -step, ArrowDown: step, ArrowRight: step }[e.key];
    if (!d) return;
    e.preventDefault();
    userSet({ h: clamp(hsv.h + d, 0, 360) });
  });

  // hex field: applies as soon as it is a valid colour
  input.addEventListener('input', () => {
    const n = normaliseHex(input.value);
    input.classList.toggle('is-bad', !n);
    if (!n || n === hex) return;
    const next = rgbToHsv(hexToRgb(n));
    if (next.s === 0 || next.v === 0) { next.h = hsv.h; if (next.v === 0) next.s = hsv.s; }
    hsv = next; hex = n; paint(); onChange(hex);
  });
  input.addEventListener('blur', showHex);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });

  // copy
  let copyTimer = 0;
  copyBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(hex); }
    catch { input.select(); document.execCommand?.('copy'); input.blur(); }
    copyBtn.textContent = 'copied';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyBtn.textContent = 'copy'; }, 1200);
  });

  paint(); showHex();
  return {
    setColour,
    getColour: () => hex,
    setEnabled(on) { root.classList.toggle('is-disabled', !on); root.querySelectorAll('input, button').forEach((el) => { el.disabled = !on; }); [sv, hue].forEach((el) => { el.tabIndex = on ? 0 : -1; }); },
  };
}
