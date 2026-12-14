// The tool viewers' corner buttons, shared by the fl colourizer and the thumbnail maker:
// light / dark for the viewer only, and full screen.
import { SUN, MOON } from './shell.js';

// light / dark for the viewer box only, remembered between visits and shared by both tools. Until it is used the
// viewer follows the site's theme. getButton returns the button, or nothing while it isn't on the page;
// onChange runs after any theme change, the viewer's own or the site's.
const VIEWER_THEME_KEY = 'kkura-viewer-theme';
export function initViewerTheme(box, getButton, onChange = () => {}) {
  const current = () => box.dataset.theme || (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  function paint() {
    const b = getButton(); if (!b) return;
    const next = current() === 'dark' ? 'light' : 'dark';
    b.innerHTML = current() === 'dark' ? MOON : SUN; // the mode it is in, like the site's own toggle
    b.title = `viewer: switch to ${next} mode`; b.setAttribute('aria-label', b.title);
  }
  const changed = () => { paint(); onChange(); };
  function toggle() {
    box.dataset.theme = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(VIEWER_THEME_KEY, box.dataset.theme); } catch { /* private mode */ }
    changed();
  }
  try { const saved = localStorage.getItem(VIEWER_THEME_KEY); if (saved === 'light' || saved === 'dark') box.dataset.theme = saved; } catch { /* private mode */ }
  new MutationObserver(changed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); // the site's own toggle
  paint();
  return { paint, toggle };
}

// full screen: the work area (viewer and controls) fills the browser window; leaving it scrolls the page back
const FULL_ICON = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4"><path d="${d}"/></svg>`;
const ICON_GROW = FULL_ICON('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'), ICON_SHRINK = FULL_ICON('M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5');
export function initFullScreen(work, getButton) {
  let pageScroll = 0;
  const isFull = () => work.classList.contains('is-full');
  function paint() {
    const b = getButton(); if (!b) return;
    const label = isFull() ? 'exit full screen (esc)' : 'full screen';
    b.innerHTML = isFull() ? ICON_SHRINK : ICON_GROW; b.title = label;
    b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(isFull()));
  }
  function setFull(on) {
    if (on === isFull()) return;
    if (on) pageScroll = scrollY;
    work.classList.toggle('is-full', on);
    if (!on) scrollTo({ top: pageScroll, behavior: 'instant' }); // back to where the page was
    paint();
  }
  paint();
  return { isFull, setFull, paint };
}

// a sliding switch (.tool-seg): one option on at a time, the thumb glides to it
export const segButtons = (seg) => [...seg.querySelectorAll('button')];
export function seg(el, onChange) { // onChange is optional
  const buttons = segButtons(el);
  let current = buttons.find((b) => b.getAttribute('aria-checked') === 'true').dataset.value;
  const set = (value) => {
    current = value; delete el.dataset.none;
    buttons.forEach((b, i) => { const on = b.dataset.value === value; b.setAttribute('aria-checked', String(on)); if (on) el.style.setProperty('--i', i); });
  };
  buttons.forEach((b) => b.addEventListener('click', () => { set(b.dataset.value); onChange?.(b.dataset.value); }));
  // no option lit (the colours were arranged by hand); value() still remembers the last one chosen
  const clear = () => { el.dataset.none = ''; buttons.forEach((b) => b.setAttribute('aria-checked', 'false')); };
  return { set, clear, value: () => current };
}
