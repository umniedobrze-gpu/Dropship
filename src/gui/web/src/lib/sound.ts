// Tiny Web Audio cues: no audio files, nothing loaded from the network.
let ctx: AudioContext | null = null;
let enabled = true;
try {
  enabled = localStorage.getItem('sounds') !== 'off';
} catch {
  /* storage unavailable */
}

export const soundsEnabled = () => enabled;
export function setSounds(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem('sounds', on ? 'on' : 'off');
  } catch {
    /* ignore */
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.08) {
  ctx ??= new AudioContext();
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ctx.currentTime + start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start);
  o.stop(ctx.currentTime + start + dur + 0.05);
}

export function playSuccess() {
  if (!enabled) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.09, 0.5));
}
export function playError() {
  if (!enabled) return;
  tone(196, 0, 0.25, 'triangle', 0.1);
  tone(155.56, 0.18, 0.4, 'triangle', 0.1);
}
export function playTick() {
  if (!enabled) return;
  tone(880, 0, 0.12, 'sine', 0.04);
}
