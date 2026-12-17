// a thin scrollbar for a sideways strip, with a diamond marking the place. The diamond turns as the strip scrolls,
// then coasts to a slow stop, always coming to rest on its point.
// The wheel and the bar glide the strip rather than jumping it. All of this moves even with reduced motion on, by choice.

const TURN = 1.5;   // degrees of turn for each px scrolled
const KICK = 720;   // degrees; the least a scroll sets the diamond spinning with, so a small one whirls it like a big one
const EASE = 0.045; // the share of the remaining turn covered each frame (at 60 a second): smaller stops more slowly
const GLIDE = 0.16; // the same for the strip's own movement

// root is the whole carousel (the wheel scrolls from anywhere on it), list its scrolling strip, bar the track holding
// the diamond
// the share of a remaining distance to cover this frame, so the speed is the same on any screen
const blend = (rate, now, then) => 1 - (1 - rate) ** (then ? Math.min(4, (now - then) / (1000 / 60)) : 1);

export function initGemScrollbar(root, list, bar) {
  const gem = bar.firstElementChild;
  let last = list.scrollLeft, angle = 0, target = 0, frame = 0, then = 0, rolling = false, idle;
  const room = () => list.scrollWidth - list.clientWidth;
  function place() {
    const max = room(), x = list.scrollLeft;
    bar.style.setProperty('--p', max > 0 ? Math.min(1, Math.max(0, x / max)) : 0);
    // which ends have more beyond them, for the strip to fade
    list.toggleAttribute('data-more-left', x > 1);
    list.toggleAttribute('data-more-right', x < max - 1);
  }

  function spin(now) {
    angle += (target - angle) * blend(EASE, now, then);
    then = now;
    if (Math.abs(target - angle) < 0.2) { angle = target; frame = then = 0; } else frame = requestAnimationFrame(spin);
    gem.style.setProperty('--turn', `${angle}deg`);
  }
  list.addEventListener('scroll', () => {
    const moved = list.scrollLeft - last; last = list.scrollLeft;
    place();
    if (!moved) return;
    target += moved * TURN;
    // a scroll is starting: top the spin up to the minimum (not added on, so repeated scrolls don't pile up)
    if (!rolling) { target = angle + Math.sign(moved) * Math.max(KICK, Math.abs(target - angle)); rolling = true; }
    if (!frame) frame = requestAnimationFrame(spin);
    clearTimeout(idle);
    // scrolling has stopped: finish on the next quarter turn onwards
    idle = setTimeout(() => {
      rolling = false;
      target = (moved > 0 ? Math.ceil(target / 90) : Math.floor(target / 90)) * 90;
      if (!frame) frame = requestAnimationFrame(spin);
    }, 120);
  }, { passive: true });

  // ease the strip towards a place
  let goal = 0, at = 0, seen = 0, gliding = 0, prev = 0;
  function glide(now) {
    // something else moved the strip (a finger, a new picture): leave it where that put it
    if (Math.abs(list.scrollLeft - seen) > 2) { gliding = 0; return; }
    at += (goal - at) * blend(GLIDE, now, prev);
    prev = now;
    if (Math.abs(goal - at) < 0.5) at = goal;
    list.scrollLeft = at; seen = list.scrollLeft;
    gliding = at === goal ? 0 : requestAnimationFrame(glide);
  }
  function glideTo(x) {
    goal = Math.min(room(), Math.max(0, x));
    if (gliding) return;
    at = seen = list.scrollLeft; prev = 0; gliding = requestAnimationFrame(glide);
  }

  // an ordinary mouse wheel scrolls the strip sideways, from anywhere on the carousel (its label, bar and pictures),
  // and never scrolls the page, not even at the ends
  root.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // zooming, or a touchpad already going sideways
    e.preventDefault();
    glideTo((gliding ? goal : list.scrollLeft) + e.deltaY * (e.deltaMode === 1 ? 24 : 1));
  }, { passive: false });

  // press or drag anywhere on the bar to go there
  const seek = (e) => {
    const b = bar.getBoundingClientRect(), half = gem.offsetWidth / 2;
    glideTo((e.clientX - b.left - half) / (b.width - 2 * half) * room());
  };
  bar.addEventListener('pointerdown', (e) => {
    if (e.button || room() <= 0) return;
    e.preventDefault(); bar.setPointerCapture(e.pointerId); seek(e);
  });
  bar.addEventListener('pointermove', (e) => { if (bar.hasPointerCapture(e.pointerId)) seek(e); });

  new ResizeObserver(place).observe(list);
  new MutationObserver(place).observe(list, { childList: true });
  place();
}
