// Reads the parts of a parsed .flp that matter for recolouring: playlist tracks,
// patterns, Channel Rack channels and playlist items. Read-only; see flp.js.
import { eventData } from './flp.js';

const ITEM_SIZE = 80; // bytes per playlist item in FL 25 (FL 21 used 60; only FL 25 and newer are supported)
const TRACK_COUNT = 500;
// item_index <= pattern_base means a channel clip (audio/automation), above it a pattern
const text16 = (d) => new TextDecoder('utf-16le').decode(d).replace(/\0.*$/s, '');
const text8 = (d) => new TextDecoder('utf-8').decode(d).replace(/\0.*$/s, '');
const rgb = (d, o = 0) => ({ r: d[o], g: d[o + 1], b: d[o + 2] });
export const toHex = ({ r, g, b }) => '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');

export function buildModel(p) {
  const tracks = [], patterns = new Map(), channels = new Map(), items = [];
  let num = 4, den = 4;
  let curTrack = null, curPat = null, curChan = null;
  let playlist = null;
  let version = '';
  for (let ei = 0; ei < p.events.length; ei++) {
    const e = p.events[ei];
    const d = eventData(p, e);
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    switch (e.id) {
      case 238: // playlist track: u32 index (1-based), colour RGB+pad, ...
        curTrack = { index: dv.getUint32(0, true), colour: rgb(d, 4), colourEvent: e, name: '' };
        tracks.push(curTrack); curPat = curChan = null; break;
      case 239: if (curTrack) curTrack.name = text16(d); break;
      case 65: { // pattern. The file lists each pattern twice: first with its note data (next event 224),
        // then in a properties block (name, colour...). Only the properties block matters here.
        const idx = dv.getUint16(0, true), isNotes = p.events[ei + 1]?.id === 224;
        if (isNotes) { if (!patterns.has(idx)) patterns.set(idx, { index: idx, name: '', colour: null, colourEvent: null, propsEvent: null, nameEvent: null }); curPat = null; }
        else { curPat = patterns.get(idx) || { index: idx, name: '', colour: null, colourEvent: null, nameEvent: null };
          curPat.propsEvent = e; patterns.set(idx, curPat); }
        curChan = null; break; }
      case 150: if (curPat) { curPat.colour = rgb(d); curPat.colourEvent = e; } break;
      case 193: if (curPat) { curPat.name = text16(d); curPat.nameEvent = e; } break;
      case 64: // new channel
        curChan = { index: dv.getUint16(0, true), name: '', colour: null, colourEvent: null, type: null, plugin: '' };
        channels.set(curChan.index, curChan); curPat = null; break;
      case 21: if (curChan) curChan.type = d[0]; break;
      case 128: if (curChan) { curChan.colour = rgb(d); curChan.colourEvent = e; } break;
      case 203: if (curChan) curChan.name = text16(d); break;
      case 201: if (curChan) curChan.plugin = text16(d); break;
      case 17: num = d[0] || 4; break; // time signature numerator
      case 18: den = d[0] || 4; break; // denominator
      case 199: version = text8(d); break; // FL version, like "25.1.6.4997"
      case 233: playlist = { d, dv }; break;
    }
  }
  const major = parseInt(version, 10);
  // older versions stored playlist items in a different size; a file whose size just happens to be a
  // multiple of 80 would otherwise load as nonsense, so the version is checked too
  let playlistOk = !!playlist && playlist.d.length % ITEM_SIZE === 0 && !(major < 25);
  if (playlistOk) {
    for (let o = 0; o + ITEM_SIZE <= playlist.d.length; o += ITEM_SIZE) {
      const v = playlist.dv;
      const base = v.getUint16(o + 4, true), idx = v.getUint16(o + 6, true);
      items.push({
        start: v.getUint32(o, true), length: v.getUint32(o + 8, true),
        track: TRACK_COUNT - v.getUint16(o + 12, true), // stored reversed; 1 = top track flags: v.getUint16(o + 18, true),
        kind: idx > base ? 'pattern' : 'channel', ref: idx > base ? idx - base : idx, base, idx,
      });
    }
    // sanity check for files with no version event: positions and lengths must be plausible
    // (a pattern clip may point at a pattern that has no name or colour yet, so that isn't checked)
    if (items.some((it) => it.start > 2 ** 28 || it.length > 2 ** 28)) { playlistOk = false; items.length = 0; }
  }
  const ppq = p.bytes[12] | (p.bytes[13] << 8); // ticks per beat (quarter note)
  return { tracks, patterns, channels, items, playlistOk, version, ppq, ticksPerBar: Math.round((ppq * 4 * num) / den) };
}
