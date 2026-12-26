// Everything on a track that can be turned, locked to a step or routed to.
// Three families: how notes are played, the sound inside Celeste, and MIDI
// controls on whatever the track is plugged into.

import { chance } from "./random.js";
import { clamp } from "./theory.js";

export const BUILT_IN = "built-in";
export const SAMPLES = "my-sounds";
export const isInternal = (outputId) => outputId === BUILT_IN || outputId === SAMPLES;

const plus = (n) => (n > 0 ? `+${n}` : `${n}`.replace("-", "−"));
const time = (seconds) =>
  seconds < 1 ? `${Math.round(seconds * 1000)} ms` : `${seconds.toFixed(1)} s`;

export const attackTime = (value) => 0.002 * 2000 ** (value / 100);
export const releaseTime = (value) => 0.02 * 400 ** (value / 100);
export const cutoffHz = (value) => 20 * 1000 ** (value / 100);
export const gainOf = (db) => (db <= -60 ? 0 : 10 ** (db / 20));

const percent = { min: 0, max: 100, step: 1, format: (n) => `${n}` };

export const SOUND_PARAMS = {
  cutoff: {
    ...percent,
    label: "Cutoff",
    format: (n) => {
      const hz = cutoffHz(n);
      return hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} k`;
    },
  },
  resonance: { ...percent, label: "Resonance" },
  attack: { ...percent, label: "Attack", format: (n) => time(attackTime(n)) },
  release: { ...percent, label: "Release", format: (n) => time(releaseTime(n)) },
  pitch: { label: "Pitch", min: -24, max: 24, step: 1, format: plus },
  start: { ...percent, label: "Sample start", format: (n) => `${n}%` },
  volume: {
    label: "Volume",
    min: -60,
    max: 10,
    step: 1,
    format: (n) => (n <= -60 ? "−∞ dB" : `${plus(n)} dB`),
  },
  pan: {
    label: "Pan",
    min: -100,
    max: 100,
    step: 1,
    format: (n) => (n === 0 ? "C" : n < 0 ? `L${-n}` : `R${n}`),
  },
  reverb: { ...percent, label: "Reverb" },
  delay: { ...percent, label: "Delay" },
};

export const NOTE_PARAMS = {
  velocity: { label: "Velocity", min: 1, max: 127, step: 1, format: (n) => `${n}` },
  gate: { label: "Gate", min: 5, max: 100, step: 1, format: (n) => `${n}%` },
  chance: { ...percent, label: "Chance of playing", format: (n) => `${n}%` },
};

const CC_NAMES = {
  1: "Mod wheel",
  2: "Breath",
  7: "Volume",
  10: "Pan",
  11: "Expression",
  64: "Sustain pedal",
  71: "Resonance",
  72: "Release",
  73: "Attack",
  74: "Brightness",
  91: "Reverb",
  93: "Chorus",
};
export const COMMON_CONTROLS = [
  ...Object.keys(CC_NAMES).map((cc) => `cc:${cc}`),
  "bend",
  "pressure",
];

/** Where a control rests when nothing is moving it. */
const REST = { "cc:7": 100, "cc:11": 127, "cc:1": 0, "cc:2": 0, "cc:64": 0, bend: 0, pressure: 0 };
export const restOf = (id) => REST[id] ?? 64;

export const isControl = (id) => id === "bend" || id === "pressure" || /^cc:\d+$/.test(id);

/** Label, limits and formatting for any parameter. */
export function describe(id) {
  if (Object.hasOwn(SOUND_PARAMS, id)) return SOUND_PARAMS[id];
  if (Object.hasOwn(NOTE_PARAMS, id)) return NOTE_PARAMS[id];
  if (id === "bend") {
    return { label: "Pitch bend", min: -100, max: 100, step: 1, format: (n) => `${plus(n)}%` };
  }
  const base = { min: 0, max: 127, step: 1, format: (n) => `${n}` };
  if (id === "pressure") return { ...base, label: "Aftertouch" };
  const cc = Number(id.slice(3));
  return { ...base, label: CC_NAMES[cc] ? `${CC_NAMES[cc]} (CC ${cc})` : `CC ${cc}` };
}

/** Which parameters make sense for a track, grouped for menus. */
export function paramsFor(track, { locks = false } = {}) {
  const held = track.role === "chords" && track.held;
  const notes = ["velocity"];
  if (track.role !== "drums" && !held) notes.push("gate");
  if (!locks && !held) notes.push("chance");

  let rest;
  if (isInternal(track.outputId)) {
    rest = Object.keys(SOUND_PARAMS).filter(
      (id) =>
        (id !== "start" || track.outputId === SAMPLES) &&
        (id !== "attack" || track.role !== "drums"),
    );
  } else {
    rest = [...new Set([...Object.keys(track.knobs), ...COMMON_CONTROLS])];
  }
  return [
    ["Notes", notes],
    [isInternal(track.outputId) ? "Sound" : "MIDI", rest],
  ];
}

/** Whether moving a parameter would change anything on this track. */
export const isUsed = (track, id) =>
  (!isInternal(track.outputId) && isControl(id)) ||
  paramsFor(track).some(([, ids]) => ids.includes(id));

const SOUND_DEFAULTS = {
  chords: { cutoff: 42, attack: 68, release: 71, reverb: 50 },
  bass: { cutoff: 27, attack: 18, release: 32, reverb: 4 },
  arp: { cutoff: 48, attack: 9, release: 45, reverb: 45 },
  melody: { cutoff: 52, attack: 30, release: 52, reverb: 40 },
  drums: { cutoff: 100, release: 50, reverb: 20 },
  sound: { cutoff: 100, attack: 5, release: 40, reverb: 15 },
};

export function defaultSound(role) {
  return {
    cutoff: 60,
    resonance: 0,
    attack: 20,
    release: 40,
    pitch: 0,
    start: 0,
    volume: 0,
    pan: 0,
    reverb: 0,
    delay: 0,
    low: 0,
    mid: 0,
    high: 0,
    ...SOUND_DEFAULTS[role],
  };
}

export const ENERGY_TO_CUTOFF = 28;

/** Sections with more energy open the built-in synths up. */
export function defaultRoutes(role) {
  if (role === "drums" || role === "sound") return [];
  return [createRoute({ from: "energy", to: "cutoff", amount: ENERGY_TO_CUTOFF })];
}

// --- Routing -----------------------------------------------------------------

export const SOURCES = {
  energy: { label: "Energy", hint: "Follows the energy of the section." },
  progress: { label: "Progress", hint: "Rises from start to end of the section." },
  lfo: { label: "LFO", hint: "Moves up and down on its own." },
  velocity: { label: "Strength", hint: "How hard each step hits: soft, normal or accented." },
  random: { label: "Random", hint: "A new value for every note." },
  knob: { label: "MIDI knob", hint: "Any control on a connected MIDI device." },
};

export const LFO_SHAPES = {
  sine: "Sine",
  triangle: "Triangle",
  rise: "Ramp up",
  fall: "Ramp down",
  square: "Square",
};
export const LFO_RATES = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

export function createRoute(overrides = {}) {
  return {
    id: Math.random().toString(36).slice(2, 10),
    from: "lfo",
    to: "cutoff",
    amount: 25,
    rate: 4,
    shape: "sine",
    cc: 1,
    ...overrides,
  };
}

/** phase counts whole cycles; the result runs from -1 to 1. */
export function lfo(shape, phase) {
  const at = phase - Math.floor(phase);
  if (shape === "triangle") return at < 0.25 ? at * 4 : at < 0.75 ? 2 - at * 4 : at * 4 - 4;
  if (shape === "rise") return at * 2 - 1;
  if (shape === "fall") return 1 - at * 2;
  if (shape === "square") return at < 0.5 ? 1 : -1;
  return Math.sin(at * Math.PI * 2);
}

export function baseOf(track, id) {
  if (id === "velocity") return track.velocity;
  if (id === "gate") return track.length;
  if (id === "chance") return 100;
  if (Object.hasOwn(SOUND_PARAMS, id)) return track.sound[id];
  return track.knobs[id] ?? restOf(id);
}

/**
 * What a route's input is doing right now: -1 to 1 for an LFO, 0 to 1 otherwise.
 * sources: { energy, progress, velocity, bars, knobs, seed, note }
 */
export function signalOf(track, route, sources) {
  if (route.from === "energy") return sources.energy / 100;
  if (route.from === "progress") return sources.progress;
  if (route.from === "lfo") return lfo(route.shape, sources.bars / route.rate);
  if (route.from === "velocity") return sources.velocity;
  if (route.from === "random") return chance(sources.seed, track.id, route.id, sources.note);
  return sources.knobs?.get(route.cc) ?? 0;
}

/** A parameter's value right now: its own setting plus everything routed to it. */
export function valueOf(track, id, sources) {
  let value = baseOf(track, id);
  const { min, max } = describe(id);
  for (const route of track.routes) {
    if (route.to !== id) continue;
    value += (route.amount / 100) * (max - min) * signalOf(track, route, sources);
  }
  return clamp(Math.round(value), min, max);
}
