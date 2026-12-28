// mp3 to midi: cut a song in the browser, then hand over to Songscription. Nothing is uploaded from here: the clip is
// saved to the visitor's computer and they drop it into Songscription themselves. Songscription can't be shown inside
// this page (it sends x-frame-options), so it opens in a window beside it.
import { seg } from './viewer-chrome.js';

const $ = (id) => document.getElementById(id);
const wave = $('wave'), canvas = $('wave-canvas'), head = $('head');
const handles = { start: $('handle-start'), end: $('handle-end') };
const inputs = { start: $('start'), end: $('end') };
const playBtn = $('play-btn'), cutBtn = $('play-cut-btn');

const SONGSCRIPTION = 'https://www.songscription.ai/';
const RATE = 44100;     // what everything is decoded to, and the saved clip's rate
const MIN_CUT = 0.5;    // seconds
const BUCKETS = 4000;   // points kept for drawing the waveform

let song = null;        // { name, format, audio, peaks }
const cut = { start: 0, end: 0 };
let pos = 0;            // play position in seconds
let playing = null;     // { node, from, startedAt, cutOnly }
let ctx = null;         // made on the first play: browsers want a click first
let gain = null;        // the volume slider, made with ctx
let latest = 0;         // the newest load wins

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const duration = () => song.audio.duration;
const isCut = () => !!song && (cut.start > 0.005 || cut.end < duration() - 0.005);

// ----- times are shown as m:ss.s, and typed as that or as plain seconds
function fmt(s) {
  const tenths = Math.round(s * 10);
  return `${Math.floor(tenths / 600)}:${(tenths % 600 / 10).toFixed(1).padStart(4, '0')}`;
}
function parseTime(text) {
  const m = /^(?:(\d+):)?(\d+(?:[.,]\d*)?)$/.exec(text.trim());
  return m ? Number(m[1] || 0) * 60 + Number(m[2].replace(',', '.')) : NaN;
}

function setCaption(text, isError = false) {
  const c = $('caption');
  c.classList.remove('is-visible'); // restart the fade-in each time
  c.textContent = text;
  c.classList.toggle('is-error', isError);
  if (text) { void c.offsetWidth; c.classList.add('is-visible'); }
}

// ----- loading
async function loadFile(file) {
  if (!file) return;
  const mine = ++latest;
  setCaption(`reading ${file.name}…`);
  let audio;
  try {
    audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    if (mine === latest) setCaption('couldn’t read that file. is it an mp3 or a wav?', true);
    return;
  }
  if (mine !== latest) return;
  if (audio.duration < MIN_CUT) { setCaption('that file is too short to cut', true); return; }
  stop();
  const format = /\.(mp3|wav)$/i.exec(file.name)?.[1].toLowerCase(); // undefined for anything else the browser can read
  song = { name: file.name, format, audio, peaks: findPeaks(audio) };
  if (!out.formatChosen) { out.format = format || 'mp3'; formatSeg.set(out.format); } // the same as the original, until one is picked
  $('file-name').textContent = file.name;
  $('time-total').textContent = fmt(audio.duration);
  wave.classList.remove('is-empty');
  for (const el of [playBtn, cutBtn, inputs.start, inputs.end]) el.disabled = false;
  setCaption('');
  pos = 0;
  setCut(0, audio.duration);
  draw();
}

// the loudest point of each slice of the song, across its channels
function findPeaks(audio) {
  const peaks = new Float32Array(BUCKETS), size = audio.length / BUCKETS;
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const data = audio.getChannelData(c);
    for (let b = 0; b < BUCKETS; b++) {
      const to = Math.min(data.length, Math.floor((b + 1) * size));
      let max = peaks[b];
      for (let i = Math.floor(b * size); i < to; i++) { const v = Math.abs(data[i]); if (v > max) max = v; }
      peaks[b] = max;
    }
  }
  return peaks;
}

// ----- drawing
function draw() {
  if (!song) return;
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = getComputedStyle(wave).getPropertyValue('--purple-light');
  const { peaks } = song, step = 3; // a 2px bar and a 1px gap
  const top = peaks.reduce((a, b) => Math.max(a, b), 0) || 1; // quiet songs still fill the height
  for (let x = 0; x < w; x += step) {
    const to = Math.max(Math.floor(x / w * BUCKETS) + 1, Math.floor((x + step) / w * BUCKETS));
    let v = 0;
    for (let b = Math.floor(x / w * BUCKETS); b < to && b < BUCKETS; b++) v = Math.max(v, peaks[b]);
    const bar = Math.max(1, v / top * (h - 16));
    g.fillRect(x, (h - bar) / 2, 2, bar);
  }
}
new ResizeObserver(draw).observe(wave);
new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

const percent = (s) => `${s / duration() * 100}%`;
function paintHead() {
  head.style.left = percent(pos);
  $('time-now').textContent = fmt(pos);
}

function setCut(start, end) {
  cut.start = start; cut.end = end;
  $('out-left').style.width = percent(start);
  $('out-right').style.width = percent(duration() - end);
  for (const side of ['start', 'end']) {
    const h = handles[side];
    h.style.left = percent(cut[side]);
    h.setAttribute('aria-valuemin', 0); h.setAttribute('aria-valuemax', duration().toFixed(1));
    h.setAttribute('aria-valuenow', cut[side].toFixed(1)); h.setAttribute('aria-valuetext', fmt(cut[side]));
    inputs[side].value = fmt(cut[side]); inputs[side].classList.remove('is-bad');
  }
  $('cut-length').textContent = fmt(end - start);
  paintOut();
  if (playing?.cutOnly) stop(); // it was playing the old cut
  paintHead();
}
const moveCut = (side, s) => (side === 'start'
  ? setCut(clamp(s, 0, cut.end - MIN_CUT), cut.end)
  : setCut(cut.start, clamp(s, cut.start + MIN_CUT, duration())));

// a typed time past the other end takes the whole cut there, keeping its length, so the two can be typed in either order
function typeCut(side, s) {
  const length = cut.end - cut.start, d = duration();
  if (side === 'start' && s > cut.end - MIN_CUT) { const start = clamp(s, 0, d - MIN_CUT); setCut(start, Math.min(d, start + length)); }
  else if (side === 'end' && s < cut.start + MIN_CUT) { const end = clamp(s, MIN_CUT, d); setCut(Math.max(0, end - length), end); }
  else moveCut(side, s);
}

// ----- playing. Plays the decoded sound, not the file, so what you hear is exactly what gets saved, apart from the
// volume: the slider only changes how loud it plays here
const volume = () => Number($('volume').value) / 100;
function setVolume() {
  const text = `${$('volume').value}%`;
  $('volume-val').textContent = text;
  $('volume').style.setProperty('--pct', text);
  gain?.gain.setTargetAtTime(volume(), ctx.currentTime, 0.01); // a tiny glide, so it doesn't click
}
$('volume').addEventListener('input', setVolume);
setVolume(); // a refresh can bring back the last position
const now = () => clamp(playing.from + ctx.currentTime - playing.startedAt, 0, duration());
function stop() {
  if (!playing) return;
  pos = now();
  playing.node.onended = null; playing.node.stop();
  playing = null;
  playBtn.textContent = 'play'; cutBtn.textContent = 'play the cut';
  paintHead();
}
function play(from, to, cutOnly) {
  stop();
  if (!ctx) { ctx = new AudioContext(); gain = ctx.createGain(); gain.gain.value = volume(); gain.connect(ctx.destination); }
  ctx.resume();
  const node = ctx.createBufferSource();
  node.buffer = song.audio; node.connect(gain);
  node.start(0, from, to - from);
  playing = { node, from, startedAt: ctx.currentTime, cutOnly };
  node.onended = () => { stop(); pos = cutOnly ? cut.start : 0; paintHead(); }; // ran to the end: back to where it began
  (cutOnly ? cutBtn : playBtn).textContent = cutOnly ? 'stop' : 'pause';
  requestAnimationFrame(function frame() {
    if (playing?.node !== node) return;
    pos = now(); paintHead();
    requestAnimationFrame(frame);
  });
}
const atEnd = () => pos >= duration() - 0.05;
const playOn = () => play(atEnd() ? 0 : pos, duration(), false);
// during "play the cut" this button still says play, so it carries on through the whole song
playBtn.addEventListener('click', () => { if (playing && !playing.cutOnly) stop(); else playOn(); });
cutBtn.addEventListener('click', () => { if (playing?.cutOnly) stop(); else play(cut.start, cut.end, true); });
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || !song || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.closest('button, a, input:not([type="range"]), select, dialog')) return; // space already does something there
  e.preventDefault(); if (playing) stop(); else playOn();
});

// ----- the waveform: click or drag to seek, drag a handle to cut
const timeAt = (e) => {
  const r = canvas.getBoundingClientRect();
  return clamp((e.clientX - r.left) / r.width, 0, 1) * duration();
};
function seek(s, keepPlaying) {
  stop();
  pos = s; paintHead();
  if (keepPlaying && !atEnd()) play(pos, duration(), false); // at the very end there is nothing left to play
}
wave.addEventListener('pointerdown', (e) => {
  if (!song || e.button !== 0) return;
  const side = Object.keys(handles).find((k) => handles[k] === e.target);
  // keep hold of the handle where it was grabbed, so it doesn't jump on the first move
  const grab = side ? timeAt(e) - cut[side] : 0;
  const el = side ? handles[side] : wave, wasPlaying = !!playing;
  const move = (ev) => (side ? moveCut(side, timeAt(ev) - grab) : seek(timeAt(ev), wasPlaying));
  el.setPointerCapture(e.pointerId);
  if (side) el.classList.add('is-dragging'); else move(e);
  const up = () => { el.classList.remove('is-dragging'); el.removeEventListener('pointermove', move); };
  el.addEventListener('pointermove', move);
  el.addEventListener('lostpointercapture', up, { once: true });
});
wave.addEventListener('click', () => { if (!song) $('file').click(); });

for (const side of ['start', 'end']) {
  handles[side].addEventListener('keydown', (e) => {
    const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!dir || !song) return;
    e.preventDefault();
    moveCut(side, cut[side] + dir * (e.shiftKey ? 1 : 0.1));
  });
  const input = inputs[side];
  input.addEventListener('change', () => {
    const s = parseTime(input.value);
    if (Number.isNaN(s)) input.classList.add('is-bad'); else typeCut(side, s);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
}

// ----- what the clip is saved as: mp3 at a bitrate, or wav at a bit depth
const QUALITIES = { mp3: [128, 160, 192, 256, 320], wav: [16, 24] };
const out = { format: 'mp3', mp3: 320, wav: 16, formatChosen: false, qualityChosen: false };
let saving = false;
const channels = () => (song ? Math.min(2, song.audio.numberOfChannels) : 2);
const kbps = (format, quality) => (format === 'mp3' ? quality : RATE * channels() * quality / 1000);
// nothing to save when the original file would do
const needsSave = () => !!song && (isCut() || out.qualityChosen || out.format !== song.format);

const formatSeg = seg($('out-format'), (v) => { out.format = v; out.formatChosen = true; paintOut(); });
$('out-quality').addEventListener('change', (e) => { out[out.format] = Number(e.target.value); out.qualityChosen = true; paintOut(); });

function outMessage(text, isError = false) {
  $('out-msg').textContent = text;
  $('out-msg').classList.toggle('is-error', isError);
}
function paintOut() {
  $('out-quality').replaceChildren(...QUALITIES[out.format].map((q) => {
    const rate = `${Math.round(kbps(out.format, q))} kbps`;
    return new Option(out.format === 'mp3' ? rate : `${q}-bit (${rate})`, q, false, q === out[out.format]);
  }));
  $('save-btn').disabled = !song || saving;
  if (saving) return; // the messages are showing how it is going
  const mb = song ? (cut.end - cut.start) * kbps(out.format, out[out.format]) / 8000 : 0;
  outMessage(song ? `about ${mb < 0.1 ? '0.1' : mb.toFixed(1)} mb` : '');
  paintOpen();
}
function paintOpen() {
  $('open-msg').classList.remove('is-error');
  $('open-msg').textContent = `it opens in a window beside this one. ${needsSave() ? `save your ${out.format} in step 1, then drag it over` : 'drag your song into it'}`;
}

function makeWav(data, bits) {
  const size = bits / 8, frames = data[0].length, bytes = frames * data.length * size, max = 2 ** (bits - 1) - 1;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, data.length, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * data.length * size, true);
  view.setUint16(32, data.length * size, true); view.setUint16(34, bits, true);
  text(36, 'data'); view.setUint32(40, bytes, true);
  data.forEach((samples, c) => {
    for (let i = 0; i < frames; i++) {
      const at = 44 + (i * data.length + c) * size, v = Math.round(clamp(samples[i], -1, 1) * max);
      if (bits === 16) view.setInt16(at, v, true);
      else { view.setUint16(at, v & 0xffff, true); view.setInt8(at + 2, v >> 16); }
    }
  });
  return new Blob([view], { type: 'audio/wav' });
}

// browsers can read mp3 but not write it, so this uses LAME (js/vendor). It is only fetched for the first mp3 saved.
let encoder = null;
async function loadEncoder() {
  if (encoder) return encoder;
  // an old-style script that adds a global. A new element each time, because a failed import() can't be retried
  if (!window.WasmMediaEncoder) await new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = new URL('./vendor/wasm-media-encoders/WasmMediaEncoder.min.js', import.meta.url);
    el.onload = resolve; el.onerror = () => { el.remove(); reject(new Error('encoder script failed to load')); };
    document.head.append(el);
  });
  const res = await fetch(new URL('./vendor/wasm-media-encoders/mp3.wasm', import.meta.url));
  if (!res.ok) throw new Error(res.status);
  // always pass the file: without it the library fetches its own copy from another site
  return (encoder = await window.WasmMediaEncoder.createEncoder('audio/mpeg', await res.arrayBuffer()));
}
// a short break. Not setTimeout, which browsers slow to about one a second in a tab that isn't showing
const nextTask = () => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});
async function makeMp3(data, bitrate, onProgress) {
  const enc = await loadEncoder();
  enc.configure({ sampleRate: RATE, channels: data.length, bitrate });
  const parts = [], frames = data[0].length;
  let breath = performance.now();
  for (let i = 0; i < frames; i += RATE) {
    parts.push(enc.encode(data.map((d) => d.subarray(i, i + RATE))).slice()); // a copy: the encoder reuses its memory
    if (performance.now() - breath > 50) { // let the page redraw
      onProgress(i / frames);
      await nextTask();
      breath = performance.now();
    }
  }
  parts.push(enc.finalize().slice());
  return new Blob(parts, { type: 'audio/mpeg' });
}

// the cut's samples, a Float32Array per channel. Surround is mixed down to stereo, the way the browser plays it
async function cutSamples(audio, from, to) {
  let source = audio, at = from;
  if (audio.numberOfChannels > 2) {
    const mix = new OfflineAudioContext(2, to - from, RATE), node = mix.createBufferSource();
    node.buffer = audio; node.connect(mix.destination); node.start(0, from / RATE);
    source = await mix.startRendering(); at = 0;
  }
  return Array.from({ length: Math.min(2, source.numberOfChannels) }, (_, c) => source.getChannelData(c).subarray(at, at + to - from));
}

// saves the clip and returns its name, or null if it couldn't
async function saveClip() {
  const { audio } = song, { format } = out, quality = out[format];
  const from = Math.round(cut.start * RATE), to = Math.min(audio.length, Math.round(cut.end * RATE));
  const time = (s) => `${fmt(s).replace(':', 'm')}s`; // 0m03.5s: no colons in Windows file names
  // the quality is in the name so it never matches the original's, or the same cut's at another quality
  const details = [isCut() && `${time(cut.start)} to ${time(cut.end)}`, format === 'mp3' ? `${quality} kbps` : `${quality}-bit`].filter(Boolean).join(', ');
  const name = `${song.name.replace(/\.[^.]+$/, '')} (${details}).${format}`;
  saving = true; paintOut(); outMessage('saving…');
  let blob = null;
  try {
    const data = await cutSamples(audio, from, to);
    blob = format === 'mp3' ? await makeMp3(data, quality, (f) => outMessage(`saving… ${Math.round(f * 100)}%`)) : makeWav(data, quality);
  } catch (e) { console.error(e); }
  saving = false; paintOut();
  if (!blob) { outMessage(`couldn’t save the ${format}. try again${format === 'mp3' ? ', or save it as a wav' : ''}`, true); return null; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  outMessage(`saved “${name}”`);
  return name;
}
$('save-btn').addEventListener('click', saveClip);

let opened = null; // songscription's window
$('open-btn').addEventListener('click', () => {
  stop();
  if (opened && !opened.closed) { opened.focus(); return; } // opening it again would reload it and lose what's there
  // the right side of the screen, full height
  const w = Math.round(clamp(screen.availWidth * 0.45, 480, 900));
  const left = (screen.availLeft || 0) + screen.availWidth - w;
  opened = window.open(SONGSCRIPTION, 'songscription', `popup,width=${w},height=${screen.availHeight},left=${left},top=${screen.availTop || 0}`);
  if (opened) { opened.opener = null; paintOpen(); return; } // opener: their page gets no hold on this one
  $('open-msg').classList.add('is-error');
  $('open-msg').textContent = 'your browser blocked the window, so use the link below';
});
paintOut();

// ----- picking a file: the button, or drag and drop anywhere on the page
$('upload-btn').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; wave.classList.add('is-dragover'); } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) wave.classList.remove('is-dragover'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; wave.classList.remove('is-dragover');
  loadFile(e.dataTransfer?.files[0]);
});
