// The colours (and names) the user is editing, kept apart from the parsed file. Everything that shows or
// changes colours (viewer, picker, buttons) goes through this; the .flp is only written to at
// download time, using changes().
//
// A colour belongs to one of three kinds, each keyed by its FL index:
//   'track'   'pattern'   'channel' (samples and automations)
// A track's key is its place in model.tracks counting from 1, so the second arrangement's tracks follow on from the
// first's (its track 1 is usually 501). Patterns and channels are shared by every arrangement.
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
  // names are kept the same way: as in the file, and as edited ('' = no name of its own, FL shows its default)
  const nameOrig = Object.fromEntries(KINDS.map((k) => [k, new Map()]));
  const nameCur = Object.fromEntries(KINDS.map((k) => [k, new Map()]));
  const putName = (kind, key, n) => { nameOrig[kind].set(key, n || ''); nameCur[kind].set(key, n || ''); };
  model.tracks.forEach((t, i) => putName('track', i + 1, t.name));
  for (const p of model.patterns.values()) putName('pattern', p.index, p.name);
  for (const c of model.channels.values()) putName('channel', c.index, c.name);
  const store = (field) => (field === 'name' ? nameCur : cur);

  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());
  const key = (kind, k) => `${kind}:${k}`;

  // ----- history: each step remembers what it changed, so it can be taken back and put on again
  const MAX_STEPS = 5;
  const past = [], future = []; // steps: { group, changes: Map "field|kind:key" -> { field, kind, key, from, to } }
  function record(done, group) {
    const top = past[past.length - 1];
    const merge = group != null && top?.group === group;
    const changes = merge ? top.changes : new Map();
    for (const c of done) {
      const id = c.field + '|' + key(c.kind, c.key), from = changes.has(id) ? changes.get(id).from : c.from; // the first value, even if there was none
      if (from === c.to) changes.delete(id); else changes.set(id, { ...c, from });
    }
    if (!merge) past.push({ group, changes });
    if (!changes.size) past.pop(); // dragged back to where it started: nothing to undo
    if (past.length > MAX_STEPS) past.shift();
    future.length = 0; // a new change replaces whatever could have been redone
  }
  function step(source, dest, side) { // returns what it changed
    const s = source.pop(); if (!s) return [];
    s.group = null; // later changes never join a step that has been moved
    for (const c of s.changes.values()) store(c.field)[c.kind].set(c.key, c[side]);
    dest.push(s); emit();
    return [...s.changes.values()];
  }

  // everything that has a colour or a name: a rename can reach a pattern or channel the file has no entry for
  const allKeys = (kind) => new Set([...cur[kind].keys(), ...nameCur[kind].keys()]);
  // a colour goes back only where the file had one to begin with (a rename alone must not add a colour)
  const hasColour = (e) => cur[e.kind].has(e.key);
  const colourBack = (e) => ({ field: 'colour', kind: e.kind, key: e.key, value: orig[e.kind].get(e.key) });
  const nameBack = (e) => ({ field: 'name', kind: e.kind, key: e.key, value: nameOrig[e.kind].get(e.key) ?? '' });
  // every change (colour or name) goes through here: [{ field, kind, key, value }]
  function apply(list, group) {
    const done = [];
    for (const e of list) {
      const m = store(e.field)[e.kind], from = m.get(e.key);
      if (from === e.value) continue;
      m.set(e.key, e.value); done.push({ field: e.field, kind: e.kind, key: e.key, from, to: e.value });
    }
    if (done.length) { record(done, group); emit(); }
  }

  const api = {
    getHex: (kind, k) => cur[kind].get(k) ?? toHex(DEFAULT_COLOUR),
    get: (kind, k) => hexToRgb(api.getHex(kind, k)),
    originalHex: (kind, k) => orig[kind].get(k) ?? toHex(DEFAULT_COLOUR),
    colourChanged: (kind, k) => cur[kind].get(k) !== orig[kind].get(k),
    isChanged: (kind, k) => api.colourChanged(kind, k) || api.nameChanged(kind, k), // colour or name
    getName: (kind, k) => nameCur[kind].get(k) ?? '',
    // one rename is one undo step
    setName(kind, k, name) { apply([{ field: 'name', kind, key: k, value: name }]); },

    // entries: [{kind, key}]. One notification for the whole batch.
    // Changes that share a `group` (one drag in the colour picker, say) count as a single undo step.
    setMany(entries, hex, group) { api.setEach(entries.map((e) => ({ kind: e.kind, key: e.key, hex })), group); },
    // colours can differ per entry: [{kind, key, hex}] (the gradient builder uses this)
    setEach(list, group) { apply(list.map((e) => ({ field: 'colour', kind: e.kind, key: e.key, value: e.hex })), group); },
    undo: () => step(past, future, 'from'), // [{ field, kind, key, from, to }]
    redo: () => step(future, past, 'to'),
    undoCount: () => past.length,
    redoCount: () => future.length,
    nameChanged: (kind, k) => (nameCur[kind].get(k) ?? '') !== (nameOrig[kind].get(k) ?? ''),
    // back to the file, each as one undo step: the colours, or the names
    resetColours(entries) { apply(entries.filter(hasColour).map(colourBack)); },
    resetNames(entries) { apply(entries.map(nameBack)); },
    resetAll() {
      const all = [];
      for (const kind of KINDS) for (const k of allKeys(kind)) all.push({ kind, key: k });
      apply([...all.filter(hasColour).map(colourBack), ...all.map(nameBack)]); // one undo step
    },

    // how many items differ from the file
    changeCount() {
      let n = 0;
      for (const kind of KINDS) for (const k of allKeys(kind)) if (api.isChanged(kind, k)) n++;
      return n;
    },
    // only what differs from the file, in the shape applyColours() takes
    changes() {
      const out = { tracks: {}, patterns: {}, channels: {} };
      for (const kind of KINDS) for (const [k, v] of cur[kind]) if (v !== orig[kind].get(k)) out[GROUP[kind]][k] = v;
      return out;
    },

    // names that differ from the file, in the shape applyNames() takes
    nameChanges() {
      const out = { tracks: {}, patterns: {}, channels: {} };
      for (const kind of KINDS) for (const [k, v] of nameCur[kind]) if (v !== nameOrig[kind].get(k)) out[GROUP[kind]][k] = v;
      return out;
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    key,
  };
  return api;
}
