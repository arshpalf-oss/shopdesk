// shopdesk — tiny WebAudio synth sound kit. No audio assets, everything synthesized.
// Volume (0..1) is honoured per call; 0/false silences everything.

let ctx = null;
const getCtx = () => {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch {
    return null;
  }
};

function tone(ac, vol, { freq, type = 'sine', at = 0, dur = 0.18, peak = 0.5, endFreq }) {
  const t0 = ac.currentTime + at;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * vol), t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(ac, vol, { at = 0, dur = 0.12, peak = 0.18, band = 3200 }) {
  const t0 = ac.currentTime + at;
  const length = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = band;
  filter.Q.value = 0.9;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(Math.max(0.0001, peak * vol), t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start(t0);
}

const sounds = {
  tab: (ac, v) => tone(ac, v, { freq: 660, type: 'triangle', dur: 0.06, peak: 0.22 }),
  open: (ac, v) => tone(ac, v, { freq: 340, endFreq: 620, type: 'sine', dur: 0.22, peak: 0.3 }),
  close: (ac, v) => tone(ac, v, { freq: 620, endFreq: 330, type: 'sine', dur: 0.2, peak: 0.26 }),
  add: (ac, v) => { tone(ac, v, { freq: 880, type: 'sine', dur: 0.09, peak: 0.34 }); tone(ac, v, { freq: 1320, type: 'sine', at: 0.06, dur: 0.12, peak: 0.3 }); },
  remove: (ac, v) => tone(ac, v, { freq: 420, endFreq: 240, type: 'triangle', dur: 0.14, peak: 0.28 }),
  success: (ac, v) => {
    tone(ac, v, { freq: 523.25, type: 'sine', dur: 0.16, peak: 0.4 });
    tone(ac, v, { freq: 783.99, type: 'sine', at: 0.09, dur: 0.22, peak: 0.4 });
    tone(ac, v, { freq: 1046.5, type: 'sine', at: 0.18, dur: 0.34, peak: 0.42 });
    noise(ac, v, { at: 0.16, dur: 0.16, peak: 0.1, band: 5200 });
  },
  pay: (ac, v) => {
    tone(ac, v, { freq: 1567.98, type: 'square', dur: 0.06, peak: 0.15 });
    tone(ac, v, { freq: 2093.0, type: 'square', at: 0.07, dur: 0.07, peak: 0.15 });
    tone(ac, v, { freq: 2637.02, type: 'square', at: 0.14, dur: 0.16, peak: 0.14 });
  },
  error: (ac, v) => { tone(ac, v, { freq: 196, type: 'sawtooth', dur: 0.18, peak: 0.3 }); tone(ac, v, { freq: 147, type: 'sawtooth', at: 0.12, dur: 0.22, peak: 0.3 }); },
  info: (ac, v) => tone(ac, v, { freq: 740, type: 'triangle', dur: 0.1, peak: 0.25 }),
  undo: (ac, v) => tone(ac, v, { freq: 500, endFreq: 760, type: 'triangle', dur: 0.1, peak: 0.25 }),
  alarm: (ac, v) => { tone(ac, v, { freq: 988, type: 'square', dur: 0.1, peak: 0.17 }); tone(ac, v, { freq: 988, type: 'square', at: 0.16, dur: 0.1, peak: 0.17 }); },
  scan: (ac, v) => { tone(ac, v, { freq: 1180, endFreq: 1560, type: 'sine', dur: 0.16, peak: 0.3 }); tone(ac, v, { freq: 1560, endFreq: 1180, type: 'sine', at: 0.18, dur: 0.16, peak: 0.3 }); },
  paid: (ac, v) => {
    tone(ac, v, { freq: 987.77, type: 'triangle', dur: 0.12, peak: 0.36 });
    tone(ac, v, { freq: 1318.51, type: 'triangle', at: 0.08, dur: 0.14, peak: 0.36 });
    tone(ac, v, { freq: 1567.98, type: 'sine', at: 0.16, dur: 0.3, peak: 0.4 });
    noise(ac, v, { at: 0.14, dur: 0.1, peak: 0.08, band: 6400 });
  },
  switch: (ac, v) => tone(ac, v, { freq: 520, endFreq: 700, type: 'triangle', dur: 0.07, peak: 0.24 }),
  offer: (ac, v) => { tone(ac, v, { freq: 2093, type: 'sine', dur: 0.1, peak: 0.3 }); tone(ac, v, { freq: 2637, type: 'sine', at: 0.07, dur: 0.18, peak: 0.3 }); },
  print: (ac, v) => { noise(ac, v, { dur: 0.05, peak: 0.2, band: 2600 }); noise(ac, v, { at: 0.08, dur: 0.05, peak: 0.18, band: 2100 }); noise(ac, v, { at: 0.16, dur: 0.06, peak: 0.16, band: 3200 }); },  pop: (ac, v) => { tone(ac, v, { freq: 980, endFreq: 1400, type: 'sine', dur: 0.07, peak: 0.3 }); tone(ac, v, { freq: 1568, at: 0.04, dur: 0.09, peak: 0.18 }); },
  chime: (ac, v) => { tone(ac, v, { freq: 1318.5, type: 'sine', dur: 0.5, peak: 0.3 }); tone(ac, v, { freq: 1975.5, type: 'sine', at: 0.05, dur: 0.7, peak: 0.22 }); },
  whoosh: (ac, v) => { noise(ac, v, { dur: 0.22, peak: 0.12, band: 900 }); tone(ac, v, { freq: 300, endFreq: 700, type: 'sine', dur: 0.2, peak: 0.12 }); },
  register: (ac, v) => { noise(ac, v, { dur: 0.06, peak: 0.28, band: 2800 }); tone(ac, v, { freq: 2093, type: 'square', at: 0.02, dur: 0.05, peak: 0.16 }); tone(ac, v, { freq: 2637, type: 'square', at: 0.09, dur: 0.06, peak: 0.16 }); tone(ac, v, { freq: 1567.98, type: 'triangle', at: 0.13, dur: 0.42, peak: 0.34 }); },
};

export const SOUND_NAMES = Object.keys(sounds);

/** Play a named sound. Names: tab|open|close|add|remove|success|pay|error|info|undo|alarm|scan|paid|switch|offer|print|pop|chime|whoosh|register */
export function playSound(name, volume = 0.5) {
  const v = Number(volume);
  if (!Number.isFinite(v) || v <= 0) return;
  const make = sounds[name];
  if (!make) return;
  const ac = getCtx();
  if (!ac) return;
  try {
    make(ac, Math.min(1, v));
  } catch {
    /* audio is a garnish — never break the app over it */
  }
}
