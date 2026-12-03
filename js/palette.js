// Picks a few representative colours out of an image, for the "from image" gradient. No AI, just
// k-means clustering of the pixels in OKLab (where distances look like real colour differences),
// then a choice that favours vivid colours so a big dull background doesn't win every slot.
import { toOklabRGB, toOklab, fromOklab } from './gradient.js';

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const chroma = (p) => Math.hypot(p[1], p[2]);

// rgba: Uint8ClampedArray from a canvas (a small, scaled-down copy of the image is enough)
// want: how many colours to return. Fewer come back for images with fewer distinct colours.
export function extractPalette(rgba, want = 5) {
  // 5 bits per channel buckets: a few hundred points instead of thousands of pixels
  const buckets = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue; // see-through pixels carry no colour
    const key = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  const pts = [];
  for (const [key, w] of buckets) {
    const r = ((key >> 10) << 3) + 4, g = (((key >> 5) & 31) << 3) + 4, b = ((key & 31) << 3) + 4;
    pts.push({ lab: toOklabRGB(r, g, b), w });
  }
  if (!pts.length) return [];
  const total = pts.reduce((n, p) => n + p.w, 0);

  // k-means with more clusters than colours wanted; the choice below picks among them
  const k = Math.min(pts.length, Math.max(6, Math.min(want * 2, 14)));
  const centres = [pts.reduce((a, p) => (p.w > a.w ? p : a)).lab.slice()];
  while (centres.length < k) { // next centre: far from the others, and not just a stray speck
    let best = null, bestScore = -1;
    for (const p of pts) {
      const d = Math.min(...centres.map((c) => dist(c, p.lab))) * Math.sqrt(p.w);
      if (d > bestScore) { bestScore = d; best = p; }
    }
    centres.push(best.lab.slice());
  }
  let owner = new Array(pts.length).fill(0);
  for (let it = 0; it < 12; it++) {
    pts.forEach((p, i) => {
      let bi = 0, bd = Infinity;
      centres.forEach((c, j) => { const d = dist(c, p.lab); if (d < bd) { bd = d; bi = j; } });
      owner[i] = bi;
    });
    const sum = centres.map(() => [0, 0, 0, 0]);
    pts.forEach((p, i) => { const s = sum[owner[i]]; s[0] += p.lab[0] * p.w; s[1] += p.lab[1] * p.w; s[2] += p.lab[2] * p.w; s[3] += p.w; });
    sum.forEach((s, j) => { if (s[3]) centres[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  const weight = centres.map(() => 0);
  pts.forEach((p, i) => { weight[owner[i]] += p.w; });

  // score: how much of the image it covers (softened) times how vivid it is
  const cand = centres.map((lab, j) => ({ lab, score: Math.pow(weight[j] / total, 0.6) * (0.25 + Math.min(chroma(lab), 0.2) / 0.2) }))
    .filter((c, j) => weight[j] > 0).sort((a, b) => b.score - a.score);
  const picked = [];
  for (const minGap of [0.08, 0.04, 0]) { // first insist on clearly different colours, then relax
    for (const c of cand) {
      if (picked.length >= want) break;
      if (picked.includes(c)) continue;
      if (picked.every((q) => dist(q.lab, c.lab) >= minGap)) picked.push(c);
    }
  }
  return picked.map((c) => fromOklab(c.lab));
}

export const ORDERS = ['dark-light', 'light-dark', 'hue'];
// Order colours for a ramp: by lightness either way, or round the colour wheel (greys first)
export function orderStops(hexes, mode) {
  const info = hexes.map((hex) => { const lab = toOklab(hex); return { hex, L: lab[0], c: chroma(lab), h: Math.atan2(lab[2], lab[1]) }; });
  if (mode === 'light-dark') info.sort((a, b) => b.L - a.L);
  else if (mode === 'hue') info.sort((a, b) => (a.c < 0.02) - (b.c < 0.02) || (a.c < 0.02 ? a.L - b.L : a.h - b.h));
  else info.sort((a, b) => a.L - b.L);
  return info.map((i) => i.hex);
}
