// Tiny WebAudio synth: no audio files needed.
let ctx = null;
let enabled = true;

export function setSound(on) {
  enabled = on;
}

function ac() {
  if (!enabled) return null;
  if (!ctx) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, { at = 0, dur = 0.12, type = 'sine', gain = 0.12, slide = 0 } = {}) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  click: () => tone(880, { dur: 0.05, type: 'triangle', gain: 0.06 }),
  pin: () => tone(520, { dur: 0.09, type: 'triangle', gain: 0.09, slide: 1.6 }),
  guess: () => {
    tone(330, { dur: 0.18, type: 'sawtooth', gain: 0.04, slide: 2 });
    tone(660, { at: 0.05, dur: 0.2, gain: 0.08 });
  },
  reveal: (score) => {
    const notes = [523, 659, 784, 1047, 1319];
    const n = Math.max(1, Math.ceil((score / 5000) * notes.length));
    notes.slice(0, n).forEach((f, i) => tone(f, { at: i * 0.08, dur: 0.22, type: 'triangle', gain: 0.08 }));
  },
  perfect: () => {
    [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) =>
      tone(f, { at: i * 0.07, dur: 0.25, type: 'square', gain: 0.035 })
    );
  },
  wrong: () => {
    tone(196, { dur: 0.3, type: 'sawtooth', gain: 0.06, slide: 0.6 });
    tone(147, { at: 0.12, dur: 0.35, type: 'sawtooth', gain: 0.05, slide: 0.6 });
  },
  tick: () => tone(1200, { dur: 0.04, type: 'square', gain: 0.03 }),
  start: () => [392, 523, 659].forEach((f, i) => tone(f, { at: i * 0.09, dur: 0.18, type: 'triangle', gain: 0.08 })),
};
