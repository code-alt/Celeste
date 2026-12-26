// The song itself: tracks, sections and patterns, plus ways to create, reshape
// and load them. A project is plain JSON, so saving is just stringifying it.

import {
  LANES,
  PATTERN_BARS,
  SLOTS,
  DRUM_FEELS,
  TIME_SIGNATURES,
  emptyPattern,
  meterOf,
  resizePattern,
  varyPattern,
  writePattern,
} from "./patterns.js";
import { isCondition } from "./conditions.js";
import { writeProgression } from "./harmony.js";
import { fillGaps, setInfo, settle } from "./notes.js";
import {
  BUILT_IN,
  LFO_RATES,
  LFO_SHAPES,
  NOTE_PARAMS,
  SAMPLES,
  SOUND_PARAMS,
  SOURCES,
  createRoute,
  defaultRoutes,
  defaultSound,
  describe,
  isControl,
} from "./params.js";
import { chance, createRng, pick, randomSeed } from "./random.js";
import { CHORD_TYPES, MODES, clamp, normalizeRange, remapChord } from "./theory.js";
import { RANGES } from "./voicing.js";

export const ROLES = {
  chords: { name: "Chords", range: "mid-low", colour: "#06b6d4", bars: 1 },
  bass: { name: "Bass", range: "bass", colour: "#f59e0b", bars: 1 },
  arp: { name: "Arp", range: "mid-high", colour: "#10b981", bars: 1 },
  melody: { name: "Melody", range: "treble", colour: "#f43f5e", bars: 2 },
  drums: { name: "Drums", range: "wide", colour: "#60a5fa", bars: 1 },
  sound: { name: "Sound", range: "wide", colour: "#fb923c", bars: 1 },
};

const COLOURS = ["#06b6d4", "#f59e0b", "#10b981", "#f43f5e", "#60a5fa", "#fb923c", "#eab308", "#84cc16"];

export const ARP_ORDERS = {
  up: "Up",
  down: "Down",
  updown: "Up and down",
  random: "Random",
};

export const CHORD_RATES = {
  beat: "By beat",
  measure: "Per measure",
  "two-measures": "Per 2 measures",
  "four-measures": "Per 4 measures",
  "eight-measures": "Per 8 measures",
};

export const SAMPLE_MODES = {
  whole: "To the end",
  note: "For the note's length",
  loop: "Looped, for the note's length",
};

/** Delay times, in 16ths. */
export const DELAY_TIMES = {
  1: "1/16",
  2: "1/8",
  3: "1/8 dotted",
  4: "1/4",
  6: "1/4 dotted",
  8: "1/2",
};

/** Every sound file a project uses. */
export function soundsIn(project) {
  return project.tracks.flatMap((track) => [...track.samples, ...Object.values(track.kit)]);
}

export const uid = () => Math.random().toString(36).slice(2, 10);

/** How long each chord lasts, in beats of the time signature. */
export function rateInBeats(rate, meter) {
  const bars = { measure: 1, "two-measures": 2, "four-measures": 4, "eight-measures": 8 }[rate];
  return bars ? bars * meter.beats : 1;
}

export function createTrack(role, meter, overrides = {}) {
  const info = ROLES[role];
  const { low, high } = RANGES[overrides.range ?? info.range];
  const { range: _range, ...rest } = overrides;
  const outputId = rest.outputId ?? (role === "sound" ? SAMPLES : BUILT_IN);
  return {
    id: uid(),
    role,
    name: info.name,
    colour: info.colour,
    outputId,
    outputName: "",
    channel: role === "drums" ? 10 : 1,
    low,
    high,
    voices: role === "arp" ? 6 : 4,
    spread: role === "arp" ? 60 : 20,
    held: role === "chords",
    tie: true,
    order: "up",
    follow: role === "melody" ? "key" : "chord",
    length: { chords: 60, bass: 85, arp: 70, melody: 90, drums: 50, sound: 100 }[role],
    // What a note does if the chord changes underneath it.
    over: role === "chords" || role === "bass" ? "follow" : "hold",
    velocity: 96,
    wander: 0,
    density: role === "sound" ? 0 : 40,
    feel: "backbeat",
    fills: true,
    drums: Object.fromEntries(LANES.drums.map((lane) => [lane.id, lane.note])),
    sound: defaultSound(role),
    knobs: {},
    // Only the built-in synths have a cutoff for the energy to open.
    routes: outputId === BUILT_IN ? defaultRoutes(role) : [],
    samples: [],
    // Sound files play to their end, for the note's length, or loop for it.
    play: role === "sound" || role === "drums" ? "whole" : "note",
    kit: {},
    mute: false,
    solo: false,
    patterns: Object.fromEntries(
      SLOTS.map((slot) => [slot, emptyPattern(role, meter, info.bars)]),
    ),
    ...rest,
  };
}

/** A live audio input on the mixer. Starts muted so a mic cannot howl. */
export function createInput(overrides = {}) {
  const { volume, pan, reverb, delay, low, mid, high } = defaultSound();
  return {
    id: uid(),
    name: "Live input",
    deviceId: "",
    deviceName: "",
    side: "stereo",
    sound: { volume, pan, reverb, delay, low, mid, high },
    mute: true,
    solo: false,
    ...overrides,
  };
}

const defaultEffects = () => ({ volume: 0, reverb: 0, delay: -6, time: 3, feedback: 35 });

export function createSection(name, overrides = {}) {
  return {
    id: uid(),
    name,
    bars: 4,
    repeats: 1,
    keyShift: 0,
    energyFrom: 80,
    energyTo: 80,
    fresh: false,
    rate: "measure",
    chords: [],
    parts: {},
    ...overrides,
  };
}

/** Chords for a section, keeping any that are locked. */
export function writeChords(section, project, { seed = randomSeed(), reshape = false } = {}) {
  const meter = meterOf(project.timeSignature);
  const length = rateInBeats(section.rate, meter);
  let old = section.chords;
  if (reshape || old.length === 0) {
    const fits = Math.max(1, Math.round((section.bars * meter.beats) / length));
    // Four chords that come back around beat eight that wander off.
    const count = fits > 4 && fits % 4 === 0 ? 4 : Math.min(fits, 8);
    old = Array.from({ length: count }, (_, i) => ({ ...old[i], beats: length }));
  }
  const written = writeProgression({
    mode: project.key.mode,
    count: old.length,
    complexity: project.harmony.complexity,
    conventionalism: project.harmony.conventionalism,
    seed,
    fixed: old.map((chord) => (chord.locked && chord.type ? chord : undefined)),
  });
  return written.map((chord, i) => ({
    id: uid(),
    root: chord.root,
    type: chord.type,
    beats: old[i].beats,
    locked: Boolean(old[i].locked),
  }));
}

export function fillPatterns(track, meter, seed) {
  const bars = track.patterns.A.bars;
  const density = track.density / 100;
  const write = (salt, amount, feel = track.feel) =>
    writePattern({
      role: track.role,
      meter,
      bars,
      density: clamp(amount, 0, 1),
      gate: track.length / 100,
      feel,
      seed: Math.floor(chance(seed, track.id, salt) * 1e9),
    });
  const a = write("a", density);
  return {
    A: a,
    B: varyPattern({
      role: track.role,
      pattern: a,
      meter,
      seed: Math.floor(chance(seed, track.id, "b") * 1e9),
    }),
    // C is the big one, so toms alone will not do.
    C: write("c", density + 0.25, track.feel === "sparse" ? "halftime" : track.feel),
    D: write("d", density - 0.2),
  };
}

function emptyProject(name) {
  return {
    version: 1,
    name,
    seed: randomSeed(),
    bpm: 120,
    timeSignature: "4/4",
    key: { root: 0, mode: "major" },
    swing: 0,
    humanize: 0,
    harmony: { complexity: 10, conventionalism: 90, modulate: true },
    clockOutput: "",
    tracks: [],
    sections: [],
    inputs: [],
    effects: defaultEffects(),
  };
}

/** The original Celest: pads that keep finding new chords for as long as you let them. */
export function driftProject(tracks) {
  const project = emptyProject("Ambient drift");
  const meter = meterOf(project.timeSignature);
  project.tracks = tracks?.length
    ? tracks
    : [
        createTrack("chords", meter, { name: "Low pad", range: "mid-low", voices: 3 }),
        createTrack("chords", meter, {
          name: "High pad",
          range: "mid-high",
          voices: 4,
          spread: 50,
          colour: COLOURS[4],
        }),
        createTrack("bass", meter, { name: "Sub", range: "sub", length: 100, density: 0 }),
      ];
  for (const track of project.tracks) {
    if (!tracks) track.patterns = fillPatterns(track, meter, project.seed);
  }
  const section = createSection("Drift", { bars: 8, fresh: true });
  section.chords = writeChords(section, project, { seed: project.seed, reshape: true });
  for (const track of project.tracks) {
    section.parts[track.id] = track.role === "drums" ? null : "A";
  }
  project.sections = [section];
  return project;
}

export function blankProject() {
  const project = emptyProject("Untitled");
  const meter = meterOf(project.timeSignature);
  project.tracks = [createTrack("chords", meter)];
  const section = createSection("A");
  section.chords = writeChords(section, project, { reshape: true });
  section.parts[project.tracks[0].id] = "A";
  project.sections = [section];
  return project;
}

// name, bars, repeats, energy from/to, which chords, which roles play what
const SHAPES = [
  [
    ["Intro", 4, 1, 40, 55, 0, { chords: "A", arp: "D" }],
    ["Verse", 8, 1, 60, 70, 0, { chords: "A", bass: "A", drums: "D", arp: "D" }],
    ["Build", 4, 1, 60, 95, 1, { chords: "A", bass: "A", drums: "A", arp: "A" }],
    ["Lift", 8, 1, 95, 100, 2, { chords: "A", bass: "C", drums: "C", arp: "C", melody: "A" }],
    ["Verse 2", 8, 1, 65, 75, 0, { chords: "A", bass: "B", drums: "A", melody: "D" }],
    ["Break", 4, 1, 45, 35, 1, { chords: "A", arp: "D" }],
    ["Lift 2", 8, 2, 95, 100, 2, { chords: "A", bass: "C", drums: "B", arp: "C", melody: "B" }],
    ["Outro", 4, 1, 50, 20, 0, { chords: "A", arp: "D" }],
  ],
  [
    ["Slow burn", 8, 1, 25, 45, 0, { chords: "A" }],
    ["Pulse", 8, 1, 45, 60, 0, { chords: "A", arp: "D", bass: "D" }],
    ["Climb", 8, 1, 60, 85, 0, { chords: "A", arp: "A", bass: "A", drums: "D", melody: "A" }],
    ["Peak", 8, 2, 100, 100, 1, { chords: "A", arp: "C", bass: "C", drums: "C", melody: "B" }],
    ["After", 8, 1, 55, 15, 0, { chords: "A", arp: "D" }],
  ],
  [
    ["Theme", 4, 2, 65, 70, 0, { chords: "A", melody: "A", bass: "A" }],
    ["Theme, moving", 4, 2, 75, 85, 0, { chords: "A", melody: "B", bass: "A", drums: "A" }],
    ["Turn", 8, 1, 70, 90, 1, { chords: "A", arp: "A", bass: "B", drums: "B" }],
    ["Theme, full", 4, 2, 95, 100, 0, { chords: "A", melody: "C", arp: "C", bass: "C", drums: "C" }],
    ["Coda", 4, 1, 55, 25, 1, { chords: "A", melody: "D" }],
  ],
];

/**
 * A whole song with a shape to it. Hand it your tracks and it keeps their
 * routing, ranges and names, and only rewrites what they play.
 */
export function composeSong({ seed = randomSeed(), tracks = null } = {}) {
  const rng = createRng(seed);
  const project = emptyProject("New song");
  project.seed = seed;
  project.bpm = 72 + Math.floor(rng() * 28) * 2;
  project.timeSignature = pick(rng, ["4/4", "4/4", "4/4", "3/4", "6/8"]);
  project.key = {
    root: Math.floor(rng() * 12),
    mode: pick(rng, ["minor", "minor", "major", "major", "dorian", "lydian"]),
  };
  project.swing = pick(rng, [0, 0, 0, 20]);
  project.humanize = 15;
  project.harmony = {
    complexity: 25 + Math.floor(rng() * 45),
    conventionalism: 50 + Math.floor(rng() * 40),
    modulate: true,
  };
  const meter = meterOf(project.timeSignature);

  project.tracks = tracks?.length
    ? tracks.map((track) => ({
        ...track,
        patterns: Object.fromEntries(
          SLOTS.map((slot) => {
            const old = track.patterns[slot];
            // Sound files keep their patterns, which were sized to fit them.
            const from = { stepsPerBar: Object.values(old.lanes)[0].length / old.bars };
            return [
              slot,
              track.role === "sound"
                ? resizePattern(old, from, meter)
                : emptyPattern(track.role, meter, ROLES[track.role].bars),
            ];
          }),
        ),
      }))
    : [
        createTrack("chords", meter, { name: "Pad", channel: 1, voices: 4, spread: 30 }),
        createTrack("bass", meter, { channel: 2 }),
        createTrack("arp", meter, { channel: 3, order: pick(rng, Object.keys(ARP_ORDERS)) }),
        createTrack("melody", meter, { channel: 4, velocity: 100 }),
        createTrack("drums", meter, {}),
      ];

  project.tracks.forEach((track, index) => {
    if (track.role === "sound") return;
    if (!tracks) track.density = Math.round(25 + rng() * 35);
    if (track.role === "drums") track.feel = pick(rng, Object.keys(DRUM_FEELS));
    // Track ids are random, so the pattern seed uses the position instead.
    track.patterns = fillPatterns(
      { ...track, id: `track-${index}` },
      meter,
      seed,
    );
  });

  const shape = pick(rng, SHAPES);
  const progressions = [];
  project.sections = shape.map(([name, bars, repeats, from, to, chordSet, parts]) => {
    const section = createSection(name, {
      bars,
      repeats,
      energyFrom: from,
      energyTo: to,
    });
    progressions[chordSet] ??= writeChords(section, project, {
      seed: Math.floor(chance(seed, "chords", chordSet) * 1e9),
      reshape: true,
    });
    section.chords = progressions[chordSet].map((chord) => ({ ...chord, id: uid() }));
    for (const track of project.tracks) {
      section.parts[track.id] = parts[track.role] ?? (track.role === "sound" ? "A" : null);
    }
    return section;
  });
  return project;
}

/** Change time signature without mangling patterns or chord lengths. */
export function changeTimeSignature(project, next) {
  if (!TIME_SIGNATURES.includes(next) || next === project.timeSignature) return;
  const from = meterOf(project.timeSignature);
  const to = meterOf(next);
  for (const track of project.tracks) {
    for (const slot of SLOTS) {
      track.patterns[slot] = resizePattern(track.patterns[slot], from, to);
    }
  }
  for (const section of project.sections) {
    for (const chord of section.chords) {
      const bars = chord.beats / from.beats;
      if (Number.isInteger(bars)) chord.beats = bars * to.beats;
    }
  }
  project.timeSignature = next;
}

export function changeMode(project, mode) {
  if (!MODES[mode] || mode === project.key.mode) return;
  for (const section of project.sections) {
    for (const chord of section.chords) {
      Object.assign(chord, remapChord(chord, project.key.mode, mode));
    }
  }
  project.key.mode = mode;
}

/** The first channel on an output that nothing else is using. */
export function freeChannel(project, outputId, ignoreId = null) {
  const used = new Set(
    project.tracks
      .filter((track) => track.outputId === outputId && track.id !== ignoreId)
      .map((track) => track.channel),
  );
  for (let channel = 1; channel <= 16; channel++) {
    if (channel !== 10 && !used.has(channel)) return channel;
  }
  return 1;
}

// --- Loading -----------------------------------------------------------------

const number = (value, fallback, low, high) =>
  Number.isFinite(Number(value)) && value !== null && value !== ""
    ? clamp(Number(value), low, high)
    : fallback;
const text = (value, fallback) =>
  typeof value === "string" && value.length ? value.slice(0, 200) : fallback;
const oneOf = (value, options, fallback) =>
  Object.hasOwn(options, value) ? value : fallback;
const list = (value) => (Array.isArray(value) ? value : []);

function readLocks(raw) {
  const locks = {};
  for (const [id, value] of Object.entries(raw ?? {})) {
    if (!isParameter(id)) continue;
    const { min, max } = describe(id);
    if (Number.isFinite(Number(value))) locks[id] = Math.round(clamp(Number(value), min, max));
  }
  return locks;
}

const isParameter = (id) =>
  Object.hasOwn(SOUND_PARAMS, id) || Object.hasOwn(NOTE_PARAMS, id) || isControl(id);

function readRoute(raw) {
  const base = createRoute();
  return {
    id: text(raw?.id, base.id),
    from: oneOf(raw?.from, SOURCES, base.from),
    to: isParameter(raw?.to) ? raw.to : base.to,
    amount: Math.round(number(raw?.amount, 25, -100, 100)),
    rate: LFO_RATES.includes(raw?.rate) ? raw.rate : base.rate,
    shape: oneOf(raw?.shape, LFO_SHAPES, base.shape),
    cc: Math.round(number(raw?.cc, 1, 0, 127)),
  };
}

const readSample = (raw) =>
  typeof raw?.soundId === "string"
    ? {
        soundId: raw.soundId,
        name: text(raw.name, "Sound"),
        root: Math.round(number(raw.root, 60, 0, 127)),
      }
    : null;

function readSound(raw, base) {
  return Object.fromEntries(
    Object.entries(base).map(([id, value]) => {
      const { min, max } = SOUND_PARAMS[id] ?? { min: -12, max: 12 };
      return [id, Math.round(number(raw?.[id], value, min, max))];
    }),
  );
}

function readPattern(raw, role, meter, gate) {
  const bars = PATTERN_BARS.includes(raw?.bars) ? raw.bars : ROLES[role].bars;
  const pattern = emptyPattern(role, meter, bars);
  for (const id of Object.keys(pattern.lanes)) {
    const lane = list(raw?.lanes?.[id]);
    pattern.lanes[id] = pattern.lanes[id].map((_, i) =>
      Math.round(number(lane[i], 0, 0, 3)),
    );
  }
  // Before notes had lengths, each one rang for a share of the gap after it.
  if (!raw?.notes) {
    return role === "drums" ? pattern : fillGaps(pattern, meter.stepsPerBar, gate);
  }
  for (const [id, lane] of Object.entries(pattern.lanes)) {
    lane.forEach((level, step) => {
      const info = level && raw.notes[`${id}:${step}`];
      if (!info || typeof info !== "object") return;
      setInfo(pattern, id, step, {
        length: Math.round(number(info.length, 1, 1, lane.length - step)),
        when: isCondition(info.when) ? info.when : undefined,
        chance: Math.round(number(info.chance, 100, 0, 100)),
        roll: Math.round(number(info.roll, 1, 1, 8)),
        ramp: Math.round(number(info.ramp, 0, -100, 100)),
        nudge: Math.round(number(info.nudge, 0, -50, 50)),
        silent: Boolean(info.silent),
        locks: readLocks(info.locks),
      });
    });
  }
  return settle(pattern);
}

function readTrack(raw, meter) {
  const role = oneOf(raw?.role, ROLES, "chords");
  const base = createTrack(role, meter, raw.outputId ? { outputId: text(raw.outputId) } : {});
  const [low, high] = normalizeRange(
    number(raw.low, base.low, 0, 127),
    number(raw.high, base.high, 0, 127),
  );
  return {
    ...base,
    id: text(raw.id, base.id),
    name: text(raw.name, base.name),
    colour: /^#[0-9a-f]{6}$/i.test(raw.colour) ? raw.colour : base.colour,
    outputId: text(raw.outputId, base.outputId),
    outputName: text(raw.outputName, ""),
    channel: Math.round(number(raw.channel, base.channel, 1, 16)),
    low,
    high,
    voices: Math.round(number(raw.voices, base.voices, 1, 16)),
    spread: number(raw.spread, base.spread, 0, 100),
    held: Boolean(raw.held ?? base.held),
    tie: Boolean(raw.tie ?? base.tie),
    order: oneOf(raw.order, ARP_ORDERS, base.order),
    follow: raw.follow === "chord" || raw.follow === "key" ? raw.follow : base.follow,
    length: number(raw.length, base.length, 5, 100),
    velocity: Math.round(number(raw.velocity, base.velocity, 1, 127)),
    wander: number(raw.wander, 0, 0, 100),
    density: number(raw.density, base.density, 0, 100),
    feel: oneOf(raw.feel, DRUM_FEELS, base.feel),
    fills: Boolean(raw.fills ?? base.fills),
    drums: Object.fromEntries(
      Object.entries(base.drums).map(([id, note]) => [
        id,
        Math.round(number(raw.drums?.[id], note, 0, 127)),
      ]),
    ),
    over: raw.over === "follow" || raw.over === "hold" ? raw.over : base.over,
    sound: readSound(raw.sound, base.sound),
    knobs: Object.fromEntries(
      Object.entries(
        raw.cc > 0 && !raw.routes ? { [`cc:${Math.round(raw.cc)}`]: 0 } : readLocks(raw.knobs),
      ).filter(([id]) => isControl(id)),
    ),
    routes: Array.isArray(raw.routes)
      ? raw.routes.slice(0, 16).map(readRoute)
      : // The old "send energy as" setting is a route now.
        [
          ...base.routes,
          ...(raw.cc > 0
            ? [createRoute({ from: "energy", to: `cc:${Math.round(raw.cc)}`, amount: 100 })]
            : []),
        ],
    samples: list(raw.samples).slice(0, 32).map(readSample).filter(Boolean),
    play: oneOf(raw.play, SAMPLE_MODES, base.play),
    kit: Object.fromEntries(
      LANES.drums.flatMap(({ id }) => {
        const sample = readSample(raw.kit?.[id]);
        return sample ? [[id, sample]] : [];
      }),
    ),
    mute: Boolean(raw.mute),
    solo: Boolean(raw.solo),
    patterns: Object.fromEntries(
      SLOTS.map((slot) => [
        slot,
        readPattern(raw.patterns?.[slot], role, meter, number(raw.length, base.length, 5, 100) / 100),
      ]),
    ),
  };
}

function readInput(raw) {
  const base = createInput();
  return {
    ...base,
    id: text(raw?.id, base.id),
    name: text(raw?.name, base.name),
    deviceId: text(raw?.deviceId, ""),
    deviceName: text(raw?.deviceName, ""),
    side: ["stereo", "left", "right"].includes(raw?.side) ? raw.side : "stereo",
    sound: readSound(raw?.sound, base.sound),
    mute: Boolean(raw?.mute ?? true),
    solo: Boolean(raw?.solo),
  };
}

function readEffects(raw) {
  const base = defaultEffects();
  return {
    volume: Math.round(number(raw?.volume, base.volume, -60, 10)),
    reverb: Math.round(number(raw?.reverb, base.reverb, -60, 10)),
    delay: Math.round(number(raw?.delay, base.delay, -60, 10)),
    time: Object.hasOwn(DELAY_TIMES, raw?.time) ? Number(raw.time) : base.time,
    feedback: Math.round(number(raw?.feedback, base.feedback, 0, 90)),
  };
}

function readSection(raw, project, index) {
  const base = createSection(`Section ${index + 1}`);
  const section = {
    ...base,
    id: text(raw?.id, base.id),
    name: text(raw?.name, base.name),
    bars: Math.round(number(raw?.bars, 4, 1, 64)),
    repeats: Math.round(number(raw?.repeats, 1, 1, 16)),
    keyShift: Math.round(number(raw?.keyShift, 0, -11, 11)),
    energyFrom: number(raw?.energyFrom, 80, 0, 100),
    energyTo: number(raw?.energyTo, 80, 0, 100),
    fresh: Boolean(raw?.fresh),
    rate: oneOf(raw?.rate, CHORD_RATES, "measure"),
    chords: list(raw?.chords)
      .slice(0, 64)
      .map((chord) => ({
        id: uid(),
        root: Math.round(number(chord?.root, 0, 0, 11)),
        type: oneOf(chord?.type, CHORD_TYPES, "maj"),
        beats: Math.round(number(chord?.beats, 4, 1, 96)),
        locked: Boolean(chord?.locked),
      })),
  };
  if (!section.chords.length) section.chords = writeChords(section, project, { reshape: true });
  for (const track of project.tracks) {
    const slot = raw?.parts?.[track.id];
    section.parts[track.id] = SLOTS.includes(slot) ? slot : null;
  }
  return section;
}

/** Rebuild a project from untrusted JSON. Throws if it is not a Celeste file at all. */
export function readProject(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks) || !Array.isArray(raw.sections)) {
    throw new Error("That file is not a Celeste project.");
  }
  const project = emptyProject(text(raw.name, "Untitled"));
  project.seed = Math.round(number(raw.seed, project.seed, 0, 0xffffffff));
  project.bpm = number(raw.bpm, 120, 20, 300);
  project.timeSignature = TIME_SIGNATURES.includes(raw.timeSignature)
    ? raw.timeSignature
    : "4/4";
  project.key = {
    root: Math.round(number(raw.key?.root, 0, 0, 11)),
    mode: oneOf(raw.key?.mode, MODES, "major"),
  };
  project.swing = number(raw.swing, 0, 0, 100);
  project.humanize = number(raw.humanize, 0, 0, 100);
  project.harmony = {
    complexity: number(raw.harmony?.complexity, 10, 1, 100),
    conventionalism: number(raw.harmony?.conventionalism, 90, 1, 100),
    modulate: Boolean(raw.harmony?.modulate ?? true),
  };
  project.clockOutput = text(raw.clockOutput, "");
  const meter = meterOf(project.timeSignature);
  project.tracks = raw.tracks.slice(0, 32).map((track) => readTrack(track, meter));
  project.sections = raw.sections
    .slice(0, 64)
    .map((section, i) => readSection(section, project, i));
  if (!project.sections.length) project.sections = [readSection({}, project, 0)];
  project.inputs = list(raw.inputs).slice(0, 16).map(readInput);
  project.effects = readEffects(raw.effects);
  return project;
}

export { BUILT_IN, COLOURS, SAMPLES };
