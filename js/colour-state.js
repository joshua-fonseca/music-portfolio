// The colours the user is editing, kept apart from the parsed file. Everything that shows or
// changes colours (viewer, picker, buttons) goes through this; the .flp is only written to at
// download time, using changes().
//
// A colour belongs to one of three kinds, each keyed by its FL index:
//   'track'   (1-based playlist track)   'pattern'   'channel' (samples and automations)
import { toHex } from './flp-model.js';

// shown for a pattern that has no colour of its own in the file
export const DEFAULT_COLOUR = { r: 109, g: 122, b: 136 };
const KINDS = ['track', 'pattern', 'channel'];
const GROUP = { track: 'tracks', pattern: 'patterns', channel: 'channels' }; // names used by applyColours

export const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
// "#abc", "abc", "#AABBCC" or "aabbcc" -> "#aabbcc"; null when it isn't a colour
export function normaliseHex(text) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(text).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return '#' + h.toLowerCase();
}

export function createColourState(model) {
  const orig = Object.fromEntries(KINDS.map((k) => [k, new Map()]));
  const cur = Object.fromEntries(KINDS.map((k) => [k, new Map()]));
  const put = (kind, key, c) => { const hex = toHex(c || DEFAULT_COLOUR); orig[kind].set(key, hex); cur[kind].set(key, hex); };
  model.tracks.forEach((t, i) => put('track', i + 1, t.colour));
  for (const p of model.patterns.values()) put('pattern', p.index, p.colour);
  for (const c of model.channels.values()) put('channel', c.index, c.colour);

  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());
  const key = (kind, k) => `${kind}:${k}`;

  const api = {
    getHex: (kind, k) => cur[kind].get(k) ?? toHex(DEFAULT_COLOUR),
    get: (kind, k) => hexToRgb(api.getHex(kind, k)),
    originalHex: (kind, k) => orig[kind].get(k) ?? toHex(DEFAULT_COLOUR),
    isChanged: (kind, k) => cur[kind].get(k) !== orig[kind].get(k),

    // entries: [{kind, key}]. One notification for the whole batch.
    setMany(entries, hex) {
      let changed = false;
      for (const e of entries) if (cur[e.kind].get(e.key) !== hex) { cur[e.kind].set(e.key, hex); changed = true; }
      if (changed) emit();
    },
    // colours can differ per entry: [{kind, key, hex}] (the gradient builder uses this)
    setEach(list) {
      let changed = false;
      for (const e of list) if (cur[e.kind].get(e.key) !== e.hex) { cur[e.kind].set(e.key, e.hex); changed = true; }
      if (changed) emit();
    },
    reset(entries) { api.setEach(entries.map((e) => ({ ...e, hex: api.originalHex(e.kind, e.key) }))); },
    resetAll() {
      const all = [];
      for (const kind of KINDS) for (const k of cur[kind].keys()) all.push({ kind, key: k });
      api.reset(all);
    },

    // how many items differ from the file
    changeCount() {
      let n = 0;
      for (const kind of KINDS) for (const [k, v] of cur[kind]) if (v !== orig[kind].get(k)) n++;
      return n;
    },
    // only what differs from the file, in the shape applyColours() takes
    changes() {
      const out = { tracks: {}, patterns: {}, channels: {} };
      for (const kind of KINDS) for (const [k, v] of cur[kind]) if (v !== orig[kind].get(k)) out[GROUP[kind]][k] = v;
      return out;
    },

    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    key,
  };
  return api;
}
