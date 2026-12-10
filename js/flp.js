// FL Studio .flp reader/writer. Pure data, no DOM.
// File = "FLhd" chunk (6 bytes: format, channels, ppq) + "FLdt" chunk (event stream).
// Event = id byte, then data: id<64 1 byte, <128 2 bytes, <192 4 bytes, else
// a 7-bit little-endian varint length followed by that many bytes.
// Every event keeps its original bytes, so an unmodified file re-serialises identically.

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

export function parseFLP(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.length < 22 || tag(bytes, 0) !== 'FLhd') throw new Error('not an FL Studio project file');
  const hdrLen = u32(bytes, 4);
  const dt = 8 + hdrLen;
  if (tag(bytes, dt) !== 'FLdt') throw new Error('missing FLdt chunk');
  const dataLen = u32(bytes, dt + 4);
  const start = dt + 8;
  const end = start + dataLen;
  if (end > bytes.length) throw new Error('file is truncated');
  const header = bytes.subarray(0, start); // FLhd + FLdt tag/length (length rewritten on save)
  const events = [];
  let p = start;
  while (p < end) {
    const id = bytes[p];
    let dStart = p + 1, dLen;
    if (id < 64) dLen = 1;
    else if (id < 128) dLen = 2;
    else if (id < 192) dLen = 4;
    else {
      // 7-bit varint, at most 5 bytes. Plain arithmetic (not bit shifts, which wrap to negative numbers in
      // 32 bits): a crafted length must never move the read position backwards or the loop would never end.
      dLen = 0;
      let shift = 0, b, n = 0;
      do {
        if (dStart >= end) throw new Error('event length runs past the end of the file at ' + p);
        if (++n > 5) throw new Error('bad event length at ' + p);
        b = bytes[dStart++]; dLen += (b & 0x7f) * 2 ** shift; shift += 7;
      } while (b & 0x80);
    }
    if (dStart + dLen > end) throw new Error('event overruns data chunk at ' + p);
    events.push({ id, offset: p, dataStart: dStart, dataLen: dLen, raw: bytes.subarray(p, dStart + dLen) });
    p = dStart + dLen;
  }
  return { bytes, header, events, trailer: bytes.subarray(end) };
}

// Re-serialise. An event with `.raw` replaced/modified is written as-is.
export function writeFLP(p) {
  const body = p.events.reduce((n, e) => n + e.raw.length, 0);
  const out = new Uint8Array(p.header.length + body + p.trailer.length);
  out.set(p.header, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(p.header.length - 4, body, true);
  let o = p.header.length;
  for (const e of p.events) { out.set(e.raw, o); o += e.raw.length; }
  out.set(p.trailer, o);
  return out;
}

// data bytes of an event, read from its own raw bytes so edited/inserted events work too
export const eventData = (p, e) => e.raw.subarray(e.dataStart - e.offset);

// build a new event from data bytes: fixed size for id < 192, otherwise with a varint length in front
export function makeEvent(id, data) {
  const len = [];
  if (id >= 192) { let n = data.length; do { len.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0)); n >>>= 7; } while (n); }
  const raw = new Uint8Array(1 + len.length + data.length);
  raw[0] = id; raw.set(len, 1); raw.set(data, 1 + len.length);
  return { id, offset: 0, dataStart: 1 + len.length, dataLen: data.length, raw };
}
