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

// Returns false when there is nowhere safe to put the colour (a project with no pattern property blocks at all).
function insertPatternColour(p, model, pat, rgbBytes) {
  const colourEvents = [makeEvent(150, [...rgbBytes, 0]), makeEvent(157, [255, 255, 255, 255]),
    makeEvent(158, [255, 255, 255, 255]), makeEvent(164, [0, 0, 0, 0])];
  if (pat.propsEvent) { // has a properties block (e.g. a name only): colour goes after the name
    const at = p.events.indexOf(pat.nameEvent || pat.propsEvent) + 1;
    p.events.splice(at, 0, ...colourEvents);
  } else { // no block yet: FL adds "65 idx + colour events" in index order inside the properties block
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
    p.events.splice(at, 0, makeEvent(65, idx), ...colourEvents);
  }
  return true;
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
