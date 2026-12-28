// Gradient builder maths: a smooth ramp between two colours (in OKLab, so the middle isn't muddy
// the way a plain RGB blend is), and the plan for applying it to a range of tracks, including
// the check for patterns / samples / automations that sit on several of those tracks.
import { hexToRgb } from './colour-state.js';

// ---- sRGB <-> OKLab
const toLin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fromLin = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
export function toOklab(hex) { const { r, g, b } = hexToRgb(hex); return toOklabRGB(r, g, b); }
export function toOklabRGB(r, g, b) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(fromLin(Math.max(0, Math.min(1, v)))))).toString(16).padStart(2, '0')).join('');
}

// n colours along a path through `stops` (2 or more), evenly spaced, with every stop hit exactly
// when it lands on a step. n = 1 gives the first stop.
export function ramp(stops, n) {
  if (n <= 1 || stops.length < 2) return Array.from({ length: Math.max(1, n) }, () => stops[0]);
  const labs = stops.map(toOklab), m = stops.length - 1;
  return Array.from({ length: n }, (_, i) => {
    const pos = (i / (n - 1)) * m, k = Math.min(Math.floor(pos + 1e-9), m - 1), t = pos - k;
    if (t < 1e-9) return stops[k];
    if (t > 1 - 1e-9) return stops[k + 1];
    return fromOklab(labs[k].map((v, c) => v + (labs[k + 1][c] - v) * t));
  });
}
// n colours from `first` to `second`, both ends exact. n = 1 gives `first`.
export const gradient = (first, second, n) => ramp([first, second], n);

// Plan a gradient over tracks from..to (1-based, inclusive).
//   stops: two or more colours the gradient runs through (two for the plain builder, more for "from image")
//   items: the arrangement's playlist items ({track, kind: 'pattern'|'channel', ref})
//   trackOffset: added to a track's number to get its key in the colour state
// Returns { entries, conflicts }:
//   entries   [{kind, key, hex}] to set: every track in range, and every pattern / channel on them
//   conflicts [{kind, key, tracks}] (track numbers, not keys) anything that sits on tracks in the range which would get
//             different colours. Only tracks in this range count; the same item on a track
//             outside the range is not a conflict.
// When there are conflicts nothing should be applied.
export function planRamp(items, stops, from, to, trackOffset = 0) {
  const cols = ramp(stops, to - from + 1);
  const entries = [];
  for (let t = from; t <= to; t++) entries.push({ kind: 'track', key: trackOffset + t, hex: cols[t - from] });
  const seen = new Map(); // "kind:key" -> { kind, key, colours: Set, tracks: Set }
  for (const it of items) {
    if (it.track < from || it.track > to) continue;
    const kind = it.kind === 'pattern' ? 'pattern' : 'channel', id = kind + ':' + it.ref;
    let rec = seen.get(id);
    if (!rec) seen.set(id, (rec = { kind, key: it.ref, colours: new Set(), tracks: new Set(), hex: null }));
    rec.colours.add(cols[it.track - from]); rec.tracks.add(it.track); rec.hex ??= cols[it.track - from];
  }
  const conflicts = [];
  for (const rec of seen.values()) {
    if (rec.colours.size > 1) conflicts.push({ kind: rec.kind, key: rec.key, tracks: [...rec.tracks].sort((a, b) => a - b) });
    else entries.push({ kind: rec.kind, key: rec.key, hex: rec.hex });
  }
  return { entries, conflicts };
}
export const planGradient = (items, first, second, from, to) => planRamp(items, [first, second], from, to);
