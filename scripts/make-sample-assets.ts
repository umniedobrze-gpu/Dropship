/**
 * Generates placeholder assets so the pipeline can be tested end to end:
 *  - products/przyklad-lampka/media/*.svg  (replace with real product photos/videos)
 *  - assets/music/ambient-placeholder.wav  (procedurally generated, no copyright)
 */
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/core/paths.js';

const mediaDir = paths.productMedia('przyklad-lampka');
fs.mkdirSync(mediaDir, { recursive: true });

const scenes: Array<[string, string, string, string]> = [
  ['01-ciemny-pokoj.svg', '#0b1026', '#1c2550', 'Ciemny pokój wieczorem'],
  ['02-lampa-zblizenie.svg', '#2b1a12', '#7a3b12', 'Lampa z bliska'],
  ['03-poswiata-sciana.svg', '#3a0f2e', '#ff7a2f', 'Poświata na ścianie'],
  ['04-obrot-glowicy.svg', '#1d1530', '#ff9f43', 'Obrót głowicy 180°'],
  ['05-usb.svg', '#101418', '#3a4a5a', 'Zasilanie USB'],
  ['06-zdjecie-tlo.svg', '#40122a', '#ffb347', 'Tło do zdjęć'],
];
for (const [file, bg, glow, label] of scenes) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs><radialGradient id="g" cx="50%" cy="42%" r="45%"><stop offset="0%" stop-color="${glow}"/><stop offset="55%" stop-color="${glow}" stop-opacity="0.55"/><stop offset="100%" stop-color="${bg}" stop-opacity="0"/></radialGradient></defs>
  <rect width="1080" height="1920" fill="${bg}"/>
  <circle cx="540" cy="800" r="620" fill="url(#g)"/>
  <rect x="470" y="1280" width="140" height="260" rx="20" fill="#d9d9d9"/>
  <circle cx="540" cy="1260" r="70" fill="#f2f2f2"/>
  <text x="540" y="1720" font-family="Arial" font-size="56" fill="#ffffff" fill-opacity="0.85" text-anchor="middle">${label}</text>
  <text x="540" y="1790" font-family="Arial" font-size="32" fill="#ffffff" fill-opacity="0.5" text-anchor="middle">PLACEHOLDER — podmień na prawdziwe zdjęcie</text>
</svg>`;
  fs.writeFileSync(path.join(mediaDir, file), svg);
}
console.log(`Zapisano ${scenes.length} placeholderów do ${mediaDir}`);

// --- Procedural ambient pad: 64 s, 44.1 kHz, 16-bit stereo ---
const musicDir = path.join(paths.assets, 'music');
fs.mkdirSync(musicDir, { recursive: true });
const sr = 44100;
const seconds = 64;
const n = sr * seconds;
const chords = [
  [220.0, 261.63, 329.63], // Am
  [174.61, 220.0, 261.63], // F
  [261.63, 329.63, 392.0], // C
  [196.0, 246.94, 293.66], // G
];
const data = Buffer.alloc(n * 4);
for (let i = 0; i < n; i++) {
  const t = i / sr;
  const bar = Math.floor(t / 4) % chords.length;
  const inBar = (t % 4) / 4;
  const env = Math.min(1, inBar * 8) * (1 - 0.35 * inBar);
  let s = 0;
  for (const f of chords[bar]) s += Math.sin(2 * Math.PI * f * t) * 0.18 + Math.sin(2 * Math.PI * f * 2 * t) * 0.04;
  // soft pulse on every beat
  const beat = (t % 0.5) / 0.5;
  s += Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 9) * 0.35;
  const fade = Math.min(1, t / 2, (seconds - t) / 2);
  const v = Math.max(-1, Math.min(1, s * env * fade * 0.8));
  const l = Math.round(v * 32767 * (0.95 + 0.05 * Math.sin(t * 0.7)));
  const r = Math.round(v * 32767 * (0.95 + 0.05 * Math.cos(t * 0.7)));
  data.writeInt16LE(l, i * 4);
  data.writeInt16LE(r, i * 4 + 2);
}
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22);
header.writeUInt32LE(sr, 24);
header.writeUInt32LE(sr * 4, 28);
header.writeUInt16LE(4, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(data.length, 40);
fs.writeFileSync(path.join(musicDir, 'ambient-placeholder.wav'), Buffer.concat([header, data]));
console.log(`Zapisano muzykę placeholder do ${musicDir}`);
