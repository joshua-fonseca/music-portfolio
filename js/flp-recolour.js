// Writes colours into a parsed .flp (mutates `p`; the original bytes are never touched).
// Colours are stored as R,G,B plus one zero byte, for tracks (238), channels (128) and patterns (150).
import { eventData, makeEvent } from './flp.js';

const bytes = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error('bad colour ' + hex);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// replace `len` bytes at `off` of an event's data with new bytes (event size unchanged)
function patch(p, ev, off, newBytes) {
  const raw = new Uint8Array(ev.raw);
  raw.set(newBytes, ev.dataStart - ev.offset + off);
  ev.raw = raw;
}

// A pattern's name and colour live in its properties block ("65 index" then name, colour...). Makes sure
// the pattern has one, adding it where FL would (in index order). False when the project has no
// properties blocks at all, so there is nowhere safe to put one.
function ensurePatternProps(p, model, pat) {
  if (pat.propsEvent) return true;
  const props = [...model.patterns.values()].filter((x) => x.propsEvent).sort((a, b) => a.index - b.index);
  if (!props.length) return false;
  const next = props.find((x) => x.index > pat.index);
  let at;
  if (next) at = p.events.indexOf(next.propsEvent);
  else { // after the last block
    at = p.events.indexOf(props[props.length - 1].propsEvent) + 1;
    while ([193, 150, 157, 158, 164].includes(p.events[at]?.id)) at++;
  }
  const idx = new Uint8Array(2); new DataView(idx.buffer).setUint16(0, pat.index, true);
  pat.propsEvent = makeEvent(65, idx);
  p.events.splice(at, 0, pat.propsEvent);
  return true;
}
function insertPatternColour(p, model, pat, rgbBytes) {
  if (!ensurePatternProps(p, model, pat)) return false;
  const at = p.events.indexOf(pat.nameEvent || pat.propsEvent) + 1; // the colour goes after the name
  p.events.splice(at, 0, makeEvent(150, [...rgbBytes, 0]), makeEvent(157, [255, 255, 255, 255]),
    makeEvent(158, [255, 255, 255, 255]), makeEvent(164, [0, 0, 0, 0]));
  return true;
}

// FL stores names as UTF-16 (little-endian) text ending in a zero character
const nameBytes = (text) => {
  const out = new Uint8Array((text.length + 1) * 2);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i * 2] = c & 255; out[i * 2 + 1] = c >> 8; }
  return out;
};
// swap an event for a new one in the same place; returns the new event
function replaceEvent(p, old, ev) { p.events[p.events.indexOf(old)] = ev; return ev; }

// names = { tracks: {1: 'name'}, patterns: {...}, channels: {...} } (keys are FL indexes). Call before
// applyColours, so a pattern colour added there lands after a name added here.
// Returns the keys of things there was nowhere to name: { tracks, patterns, channels }.
export function applyNames(p, model, names) {
  const skipped = { tracks: [], patterns: [], channels: [] };
  for (const [k, text] of Object.entries(names.tracks || {})) {
    const t = model.tracks[k - 1]; if (!t) { skipped.tracks.push(+k); continue; }
    const ev = makeEvent(239, nameBytes(text));
    if (t.nameEvent) t.nameEvent = replaceEvent(p, t.nameEvent, ev);
    else { // FL writes a track's name after its "238" event and the small event that follows it
      let at = p.events.indexOf(t.colourEvent) + 1;
      if (p.events[at]?.id === 43) at++;
      p.events.splice(at, 0, ev); t.nameEvent = ev;
    }
  }
  for (const [k, text] of Object.entries(names.patterns || {})) {
    const pat = model.patterns.get(+k);
    if (!pat) { skipped.patterns.push(+k); continue; }
    const ev = makeEvent(193, nameBytes(text));
    if (pat.nameEvent) pat.nameEvent = replaceEvent(p, pat.nameEvent, ev);
    else if (ensurePatternProps(p, model, pat)) { p.events.splice(p.events.indexOf(pat.propsEvent) + 1, 0, ev); pat.nameEvent = ev; }
    else skipped.patterns.push(+k);
  }
  for (const [k, text] of Object.entries(names.channels || {})) {
    const c = model.channels.get(+k);
    if (!c?.event) { skipped.channels.push(+k); continue; }
    const ev = makeEvent(203, nameBytes(text));
    if (c.nameEvent) c.nameEvent = replaceEvent(p, c.nameEvent, ev);
    else { // after the channel's opening events, where FL keeps the name ("64", type, plugin, plugin data)
      let at = p.events.indexOf(c.event) + 1;
      while ([21, 201, 212].includes(p.events[at]?.id)) at++;
      p.events.splice(at, 0, ev); c.nameEvent = ev;
    }
  }
  return skipped;
}

// changes = { tracks: {1: '#rrggbb'}, patterns: {...}, channels: {...} }  (keys are FL indexes)
// Returns { skipped, skippedPatterns }: channels and patterns with no entry or nowhere to put a colour;
// both are left as they are in the file.
export function applyColours(p, model, changes) {
  const skipped = [], skippedPatterns = [];
  for (const [k, hex] of Object.entries(changes.tracks || {})) {
    const t = model.tracks[k - 1]; if (!t) throw new Error('no track ' + k);
    patch(p, t.colourEvent, 4, [...bytes(hex), 0]);
  }
  for (const [k, hex] of Object.entries(changes.channels || {})) {
    const c = model.channels.get(+k);
    if (!c?.colourEvent) { skipped.push(+k); continue; } // nothing in the file to change; FL shows its default for it
    patch(p, c.colourEvent, 0, [...bytes(hex), 0]);
  }
  // patterns last: inserting events shifts positions, other edits only swap bytes in place
  for (const [k, hex] of Object.entries(changes.patterns || {})) {
    const pat = model.patterns.get(+k);
    if (!pat) { skippedPatterns.push(+k); continue; } // clips point at it, but the file has no entry to colour
    if (pat.colourEvent) patch(p, pat.colourEvent, 0, [...bytes(hex), 0]);
    else if (!insertPatternColour(p, model, pat, bytes(hex))) skippedPatterns.push(+k);
  }  return { skipped, skippedPatterns };
}
