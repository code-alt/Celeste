// Step patterns: how they are stored, and how they get written.
// A pattern is { bars, lanes: { laneId: number[] }, notes } with one number per
// 16th: 0 is silent, 1 is soft, 2 is normal, 3 is accented. See notes.js for the
// rest of what a note can carry.

import {
  clonePattern,
  cloneInfo,
  fillGaps,
  infoOf,
  placeNote,
  removeNote,
  setInfo,
  settle,
} from "./notes.js";
import { createRng, pick, pickWeighted } from "./random.js";
import { clamp, lerp } from "./theory.js";

export const SLOTS = ["A", "B", "C", "D"];
export const LEVELS = [0, 0.55, 0.8, 1];
export const PATTERN_BARS = [1, 2, 4, 8];

const DEGREE_LANES = ["8", "7", "6", "5", "4", "3", "2", "1"].map((n) => ({
  id: `d${n}`,
  label: n,
}));

export const LANES = {
  chords: [{ id: "hit", label: "Chord" }],
  arp: [{ id: "hit", label: "Note" }],
  bass: [
    { id: "d8", label: "Octave" },
    { id: "d7", label: "7th" },
    { id: "d5", label: "5th" },
    { id: "d3", label: "3rd" },
    { id: "d1", label: "Root" },
    { id: "lead", label: "Lead-in" },
  ],
  melody: DEGREE_LANES,
  sound: [{ id: "hit", label: "Play" }],
  drums: [
    { id: "crash", label: "Crash", note: 49 },
    { id: "open", label: "Open hat", note: 46 },
    { id: "hat", label: "Hat", note: 42 },
    { id: "perc", label: "Rim", note: 37 },
    { id: "clap", label: "Clap", note: 39 },
    { id: "tom", label: "Tom", note: 45 },
    { id: "snare", label: "Snare", note: 38 },
    { id: "kick", label: "Kick", note: 36 },
  ],
};

export const DRUM_FEELS = {
  backbeat: "Backbeat",
  halftime: "Half-time",
  four: "Four on the floor",
  broken: "Broken",
  sparse: "Sparse toms",
};

export const TIME_SIGNATURES = ["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "12/8"];

/** Everything the sequencer needs to know about a time signature, in 16ths. */
const meters = new Map();

export function meterOf(timeSignature) {
  if (!meters.has(timeSignature)) {
    meters.set(timeSignature, readMeter(timeSignature));
  }
  return meters.get(timeSignature);
}

function readMeter(timeSignature) {
  const [beats, denominator] = timeSignature.split("/").map(Number);
  const stepsPerBeat = 16 / denominator;
  const stepsPerBar = beats * stepsPerBeat;
  const groups =
    timeSignature === "7/8"
      ? [4, 4, 6]
      : denominator === 8
        ? Array(stepsPerBar / 6).fill(6)
        : Array(beats).fill(4);
  const strong = new Set();
  groups.reduce((at, size) => {
    strong.add(at);
    return at + size;
  }, 0);
  return { beats, denominator, stepsPerBeat, stepsPerBar, groups, strong };
}

export const patternLength = (pattern, meter) => pattern.bars * meter.stepsPerBar;

export function emptyPattern(role, meter, bars = 1) {
  const lanes = {};
  for (const lane of LANES[role]) {
    lanes[lane.id] = Array(bars * meter.stepsPerBar).fill(0);
  }
  return { bars, lanes, notes: {} };
}

export function isEmptyPattern(pattern) {
  return Object.values(pattern.lanes).every((lane) => lane.every((v) => !v));
}

/** Change bar count (repeating what is there) or bar length (keeping each bar's start). */
export function resizePattern(pattern, fromMeter, toMeter, bars = pattern.bars) {
  const lanes = {};
  for (const [id, lane] of Object.entries(pattern.lanes)) {
    lanes[id] = Array.from({ length: bars * toMeter.stepsPerBar }, (_, i) => {
      const bar = Math.floor(i / toMeter.stepsPerBar) % pattern.bars;
      const step = i % toMeter.stepsPerBar;
      if (step >= fromMeter.stepsPerBar) return 0;
      return lane[bar * fromMeter.stepsPerBar + step] ?? 0;
    });
  }
  const resized = { bars, lanes, notes: {} };
  for (const [id, lane] of Object.entries(lanes)) {
    lane.forEach((level, i) => {
      if (!level) return;
      const bar = Math.floor(i / toMeter.stepsPerBar) % pattern.bars;
      const from = bar * fromMeter.stepsPerBar + (i % toMeter.stepsPerBar);
      setInfo(resized, id, i, cloneInfo(infoOf(pattern, id, from)));
    });
  }
  return settle(resized);
}

/** Spread hits as evenly as possible over the steps. */
export function euclid(hits, steps, rotate = 0) {
  return Array.from({ length: steps }, (_, i) => {
    const at = (i + rotate) % steps;
    return hits > 0 && (at * hits) % steps < hits;
  });
}

function groupStarts(meter) {
  let at = 0;
  return meter.groups.map((size) => {
    const start = at;
    at += size;
    return { start, size };
  });
}

function writeDrums(pattern, { meter, rng, density, feel }) {
  const { lanes, bars } = pattern;
  const { stepsPerBar } = meter;
  const groups = groupStarts(meter);
  const half = Math.floor(groups.length / 2);
  const hatEvery = density > 0.7 ? 1 : density > 0.25 ? 2 : 4;
  const put = (lane, step, level) => {
    lanes[lane][step] = Math.max(lanes[lane][step], level);
  };

  for (let bar = 0; bar < bars; bar++) {
    const base = bar * stepsPerBar;

    if (feel === "sparse") {
      put("kick", base, 3);
      for (const { start, size } of groups.slice(1)) {
        if (rng() < 0.35 + density * 0.4) put("tom", base + start, 2);
        if (rng() < density * 0.7) put("tom", base + start + size / 2, 1);
      }
      if (rng() < 0.5) put("perc", base + stepsPerBar - 2, 1);
      if (density > 0.4) {
        for (const { start } of groups) put("hat", base + start, 1);
      }
      continue;
    }

    groups.forEach(({ start, size }, index) => {
      const at = base + start;
      if (feel === "four") {
        put("kick", at, index === 0 ? 3 : 2);
        if (index % 2 === 1) put("clap", at, 2);
        put("open", at + size / 2, 1);
      } else if (feel === "halftime") {
        if (index === 0) put("kick", at, 3);
        if (index === half && half > 0) put("snare", at, 3);
      } else {
        if (index % 2 === 0) put("kick", at, index === 0 ? 3 : 2);
        else put("snare", at, 3);
      }
    });

    for (let step = 0; step < stepsPerBar; step += hatEvery) {
      if (lanes.open[base + step]) continue;
      put("hat", base + step, meter.strong.has(step) ? 2 : 1);
    }

    // Kicks between the beats, which is where most of the groove lives.
    for (let step = 2; step < stepsPerBar; step++) {
      if (meter.strong.has(step) || lanes.snare[base + step]) continue;
      const pull = step % 2 === 0 ? 0.3 : feel === "broken" ? 0.2 : 0.05;
      if (feel !== "four" && rng() < pull * (0.35 + density)) {
        put("kick", base + step, 2);
      }
      if (step % 2 === 1 && rng() < density * (feel === "broken" ? 0.25 : 0.12)) {
        put("snare", base + step, 1);
      }
    }
    if (density > 0.5 && rng() < 0.5) {
      put("open", base + stepsPerBar - 2, 1);
      lanes.hat[base + stepsPerBar - 2] = 0;
    }
  }
}

function writeBass(pattern, { meter, rng, density }) {
  const { lanes, bars } = pattern;
  const { stepsPerBar } = meter;
  for (let bar = 0; bar < bars; bar++) {
    const base = bar * stepsPerBar;
    lanes.d1[base] = 3;
    for (let step = 2; step < stepsPerBar; step++) {
      const strong = meter.strong.has(step);
      const weight = strong ? 0.75 : step % 2 === 0 ? 0.45 : 0.12;
      if (rng() >= weight * (0.15 + density * 1.1)) continue;
      const lane = pickWeighted(rng, [
        ["d1", strong ? 5 : 3],
        ["d5", 2],
        ["d8", 1.2 + density],
        ["d3", 0.7],
        ["d7", 0.4],
      ]);
      lanes[lane][base + step] = strong ? 2 : 1 + (rng() < 0.6 ? 1 : 0);
    }
    if (bar === bars - 1 && rng() < 0.35 + density * 0.4) {
      const last = base + stepsPerBar - 2;
      for (const lane of Object.values(lanes)) lane[last] = lane[last + 1] = 0;
      lanes.lead[last] = 2;
    }
  }
}

function writeEven(pattern, { meter, rng, density, least }) {
  const { stepsPerBar } = meter;
  for (let bar = 0; bar < pattern.bars; bar++) {
    const hits = Math.round(lerp(least, stepsPerBar, density));
    // Rotating later bars keeps a two or four bar pattern from sitting still.
    const steps = euclid(hits, stepsPerBar, bar === 0 ? 0 : Math.floor(rng() * 4));
    steps.forEach((on, step) => {
      if (!on) return;
      pattern.lanes.hit[bar * stepsPerBar + step] = meter.strong.has(step) ? 3 : 2;
    });
  }
}

function writeMelody(pattern, { meter, rng, density }) {
  const { stepsPerBar } = meter;
  const steps = stepsPerBar * pattern.bars;
  const place = (step, degree, level) => {
    for (const lane of Object.values(pattern.lanes)) lane[step] = 0;
    if (degree) pattern.lanes[`d${degree}`][step] = level;
  };
  const move = (degree) => {
    const jump = pickWeighted(rng, [
      [1, 3],
      [-1, 3],
      [2, 1.5],
      [-2, 1.5],
      [0, 1],
      [4, 0.35],
      [-3, 0.35],
      // Drift back toward the middle of the grid.
      [degree > 5 ? -2 : 2, Math.abs(degree - 4.5) * 0.7],
    ]);
    return clamp(degree + jump, 1, 8);
  };

  // A short idea...
  const motif = [];
  let degree = pick(rng, [1, 3, 5, 5]);
  const breath = Math.round(stepsPerBar * lerp(0.6, 0.95, density));
  for (let step = 0; step < stepsPerBar; step++) {
    const strong = meter.strong.has(step);
    const weight = strong ? 0.7 : step % 2 === 0 ? 0.42 : 0.1;
    const wanted =
      step === 0
        ? rng() < 0.8
        : step < breath && rng() < weight * (0.3 + density * 1.3);
    if (!wanted) continue;
    motif.push({ step, degree, level: strong ? 3 : 2 });
    degree = move(degree);
  }
  if (motif.length < 2) {
    motif.push({ step: meter.groups[0], degree, level: 2 });
  }

  // ...then the same idea answered, so it sounds like it means something.
  for (let bar = 0; bar < pattern.bars; bar++) {
    const closing = bar === pattern.bars - 1 && pattern.bars > 1;
    const shift = bar % 2 === 0 ? 0 : pick(rng, [-1, 0, 1, 2]);
    motif.forEach((note, index) => {
      const tail = index >= Math.ceil(motif.length / 2);
      let next = clamp(note.degree + shift, 1, 8);
      let step = note.step;
      if (bar > 0 && tail) next = move(next);
      if (bar > 1 && tail && rng() < 0.4) step = Math.min(stepsPerBar - 1, step + 2);
      if (closing && index === motif.length - 1) next = pick(rng, [1, 3, 5, 8]);
      const at = bar * stepsPerBar + step;
      if (at < steps) place(at, next, note.level);
    });
  }
}

/** density: 0 to 1. gate: how much of each gap between notes to fill, 0 to 1. */
export function writePattern({
  role,
  meter,
  bars = 1,
  density = 0.4,
  feel = "backbeat",
  gate = 1,
  seed = 1,
}) {
  const pattern = emptyPattern(role, meter, bars);
  const options = { meter, rng: createRng(seed), density, feel };
  if (role === "drums") writeDrums(pattern, options);
  else if (role === "bass") writeBass(pattern, options);
  else if (role === "melody") writeMelody(pattern, options);
  else if (role === "sound") {
    writeEven(pattern, { ...options, density: density ** 2 * 0.5, least: 1 });
  } else writeEven(pattern, { ...options, least: role === "arp" ? 3 : 1 });
  return role === "drums" ? pattern : fillGaps(pattern, meter.stepsPerBar, gate);
}

/** Nudge a pattern without losing what makes it recognisable. */
export function varyPattern({ role, pattern, meter, seed = 1, amount = 0.25 }) {
  const rng = createRng(seed);
  const laneIds = LANES[role].map((lane) => lane.id);
  const next = clonePattern(pattern);
  const steps = patternLength(pattern, meter);
  const pitched = role === "bass" || role === "melody";
  let changed = 0;

  for (let pass = 0; pass < 4 && changed === 0; pass++) {
    for (let step = 0; step < steps; step++) {
      const strong = meter.strong.has(step % meter.stepsPerBar);
      for (let i = 0; i < laneIds.length; i++) {
        const lane = next.lanes[laneIds[i]];
        if (!lane[step] || laneIds[i] === "lead") continue;
        if (rng() >= amount * (strong ? 0.4 : 1)) continue;
        const roll = rng();
        if (pitched && roll < 0.6) {
          const target = clamp(i + (rng() < 0.5 ? -1 : 1), 0, laneIds.length - 1);
          if (laneIds[target] === "lead" || target === i) continue;
          const note = { ...infoOf(next, laneIds[i], step), level: lane[step] };
          removeNote(next, laneIds[i], step);
          placeNote(next, laneIds[target], step, note);
          changed++;
          break;
        }
        if (!strong && roll < 0.75) removeNote(next, laneIds[i], step);
        else lane[step] = (lane[step] % 3) + 1;
        changed++;
      }
      const silent = laneIds.every((id) => !next.lanes[id][step]);
      if (silent && step % 2 === 0 && rng() < amount * 0.3) {
        const lane =
          role === "drums"
            ? pick(rng, ["kick", "hat", "perc"])
            : pick(rng, laneIds.filter((id) => id !== "lead"));
        placeNote(next, lane, step, { level: 1, length: role === "drums" ? 1 : 2 });
        changed++;
      }
    }
  }
  return next;
}
