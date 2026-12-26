// What one note sounds like inside Celeste: small synths, drums and sound files.
// Every voice plays into a strip (filter, level, pan, sends) so that a step can
// lock any of them without touching the notes around it.

import { attackTime, cutoffHz } from "./params.js";

const frequency = (note) => 440 * 2 ** ((note - 69) / 12);
const GLIDE = 0.012;

// centre: the pitch at which Cutoff means exactly what it says. Lower notes are
// darker and higher ones brighter, like most synths.
const PATCHES = {
  chords: { waves: ["sawtooth", "sawtooth"], detune: 9, sustain: 0.8, gain: 0.085, centre: 60 },
  bass: { waves: ["triangle", "sawtooth"], detune: 4, sustain: 0.75, gain: 0.26, centre: 36 },
  arp: { waves: ["triangle", "square"], detune: 5, sustain: 0.12, decay: 0.35, gain: 0.12, centre: 72 },
  melody: { waves: ["triangle", "sine"], detune: 3, sustain: 0.7, gain: 0.17, centre: 72 },
};

const loudness = (velocity) => 0.25 + (velocity / 127) * 0.75;
const resonance = (value) => 0.8 + value * 0.22;

/**
 * channel: { dry, reverb, delay } inputs. values: this note's parameters.
 * bright: cutoff multiplier for the note's pitch. wet: how much of the sends.
 */
function createStrip(context, channel, values, { bright = 1, wet = 1 } = {}) {
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  const open = Math.min(20000, cutoffHz(values.cutoff) * bright);
  filter.frequency.value = open;
  filter.Q.value = resonance(values.resonance);
  const amp = context.createGain();
  const pan = context.createStereoPanner();
  pan.pan.value = values.pan / 100;
  const sends = {};
  filter.connect(amp).connect(pan);
  pan.connect(channel.dry);
  for (const id of ["reverb", "delay"]) {
    sends[id] = context.createGain();
    sends[id].gain.value = (values[id] / 100) * wet;
    pan.connect(sends[id]).connect(channel[id]);
  }

  const start = cutoffHz(values.cutoff);
  return {
    input: filter,
    filter,
    amp,
    open,
    tuned: [],
    set(id, value, when) {
      const glide = (param, target) => param.setTargetAtTime(target, when, GLIDE);
      if (id === "cutoff") glide(filter.detune, 1200 * Math.log2(cutoffHz(value) / start));
      else if (id === "resonance") glide(filter.Q, resonance(value));
      else if (id === "pan") glide(pan.pan, value / 100);
      else if (id === "reverb" || id === "delay") glide(sends[id].gain, (value / 100) * wet);
      else if (id === "pitch") {
        for (const { param, cents } of this.tuned) glide(param, value * 100 + cents);
      }
    },
    disconnect() {
      for (const node of [amp, pan, ...Object.values(sends)]) node.disconnect();
    },
  };
}

/** Attack, then settle toward a sustain level. Returns the level at any time. */
function shape(gain, at, { peak, attack, sustain = 1, decay = 0.6 }) {
  // Silent until it starts, so a note cancelled ahead of time never pops.
  gain.value = 0;
  gain.setValueAtTime(0, at);
  gain.linearRampToValueAtTime(peak, at + attack);
  if (sustain < 1) gain.setTargetAtTime(peak * sustain, at + attack, decay);
  return (time) => {
    const into = time - at;
    if (into <= 0) return 0;
    if (into < attack) return (peak * into) / attack;
    return peak * (sustain + (1 - sustain) * Math.exp(-(into - attack) / decay));
  };
}

const brightness = (role, note) =>
  2 ** (((note - (PATCHES[role] ?? PATCHES.chords).centre) / 12) * 0.35);

export function synthVoice(context, channel, { role, note, velocity, values, at }) {
  const patch = PATCHES[role] ?? PATCHES.chords;
  const strip = createStrip(context, channel, values, { bright: brightness(role, note) });
  const attack = attackTime(values.attack);
  const { frequency: sweep } = strip.filter;
  sweep.setValueAtTime(strip.open * 0.6, at);
  sweep.linearRampToValueAtTime(strip.open, at + attack + 0.02);
  sweep.setTargetAtTime(strip.open * 0.7, at + attack + 0.05, 0.8);

  const level = shape(strip.amp.gain, at, { ...patch, peak: patch.gain * loudness(velocity), attack });
  const sources = patch.waves.map((type, i) => {
    const oscillator = context.createOscillator();
    const cents = (i === 0 ? -1 : 1) * patch.detune;
    oscillator.type = type;
    oscillator.frequency.value = frequency(note);
    oscillator.detune.value = values.pitch * 100 + cents;
    strip.tuned.push({ param: oscillator.detune, cents });
    oscillator.connect(strip.input);
    oscillator.start(at);
    return oscillator;
  });
  return { strip, sources, level };
}

/** mode: "whole" plays to the end, "note" until the note stops, "loop" repeats. */
export function sampleVoice(context, channel, { buffer, semitones, mode, velocity, values, at }) {
  const strip = createStrip(context, channel, values);
  const source = context.createBufferSource();
  const from = (values.start / 100) * buffer.duration;
  source.buffer = buffer;
  source.playbackRate.value = 2 ** (semitones / 12);
  source.detune.value = values.pitch * 100;
  strip.tuned.push({ param: source.detune, cents: 0 });
  source.loop = mode === "loop";
  source.loopStart = from;
  source.connect(strip.input);
  source.start(at, from);
  const level = shape(strip.amp.gain, at, {
    peak: 0.7 * loudness(velocity),
    attack: attackTime(values.attack),
  });
  return { strip, sources: [source], level };
}

// Lanes that want more or less of the drum track's reverb and delay.
const WET = { kick: 0, snare: 1.2, clap: 1.5, hat: 0.15, open: 0.5, perc: 0.5, tom: 0.4, crash: 2 };

export function drumVoice(context, channel, { lane, noise, velocity, values, at }) {
  const strip = createStrip(context, channel, values, { wet: WET[lane] ?? 1 });
  const v = (velocity / 127) ** 1.4;
  // Release stretches or tightens the decay. 50 leaves it alone.
  const stretch = 4 ** ((values.release - 50) / 50);
  const tune = 2 ** (values.pitch / 12);
  const sources = [];

  const burst = (delay, { type = "highpass", tone, decay, gain }) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = Math.min(18000, tone * tune);
    const amp = context.createGain();
    amp.gain.setValueAtTime(gain * v, at + delay);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + delay + decay * stretch);
    source.connect(filter).connect(amp).connect(strip.input);
    source.start(at + delay, Math.random() * 0.4);
    source.stop(at + delay + decay * stretch);
    sources.push(source);
  };
  const thump = ({ from, to, sweep, decay, gain }) => {
    const oscillator = context.createOscillator();
    oscillator.frequency.setValueAtTime(from * tune, at);
    oscillator.frequency.exponentialRampToValueAtTime(to * tune, at + sweep);
    const amp = context.createGain();
    amp.gain.setValueAtTime(gain * v, at);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + decay * stretch);
    oscillator.connect(amp).connect(strip.input);
    oscillator.start(at);
    oscillator.stop(at + decay * stretch);
    sources.push(oscillator);
  };

  if (lane === "kick") {
    thump({ from: 150, to: 46, sweep: 0.09, decay: 0.42, gain: 0.85 });
  } else if (lane === "snare") {
    thump({ from: 230, to: 165, sweep: 0.05, decay: 0.14, gain: 0.3 });
    burst(0, { tone: 1600, decay: 0.2, gain: 0.32 });
  } else if (lane === "clap") {
    for (const delay of [0, 0.011, 0.023]) {
      burst(delay, { type: "bandpass", tone: 1500, decay: 0.13, gain: 0.3 });
    }
  } else if (lane === "hat") {
    burst(0, { tone: 8200, decay: 0.05, gain: 0.16 });
  } else if (lane === "open") {
    burst(0, { tone: 7400, decay: 0.28, gain: 0.14 });
  } else if (lane === "perc") {
    thump({ from: 860, to: 780, sweep: 0.02, decay: 0.05, gain: 0.22 });
    burst(0, { type: "bandpass", tone: 2600, decay: 0.03, gain: 0.2 });
  } else if (lane === "tom") {
    thump({ from: 175, to: 92, sweep: 0.14, decay: 0.38, gain: 0.5 });
  } else if (lane === "crash") {
    burst(0, { tone: 4800, decay: 1.7, gain: 0.17 });
  }
  return { strip, sources, level: () => 1 };
}
