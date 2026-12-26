import assert from "node:assert/strict";
import test from "node:test";

import { CONDITION_GROUPS, meets } from "#lib/engine/conditions.js";
import { NoteLedger, routesFor } from "#lib/engine/ledger.js";
import { performOnce, writeMidiFile } from "#lib/engine/midifile.js";
import {
  clonePattern,
  lengthOf,
  listNotes,
  noteAt,
  placeNote,
  removeNote,
  roomAt,
  setInfo,
} from "#lib/engine/notes.js";
import { createRoute, describe, lfo, valueOf } from "#lib/engine/params.js";
import { emptyPattern, meterOf, resizePattern, varyPattern } from "#lib/engine/patterns.js";
import { Performer } from "#lib/engine/performer.js";
import {
  SAMPLES,
  blankProject,
  composeSong,
  createSection,
  createTrack,
  fillPatterns,
  readProject,
} from "#lib/engine/project.js";

import { rootFromName } from "#lib/engine/sounds.js";

const meter = meterOf("4/4");
const copy = (value) => JSON.parse(JSON.stringify(value));

/** One track, one empty pattern, plain settings. */
function rig(role, { bars = 1, sectionBars = 1, repeats = 1, chords, ...options } = {}) {
  const project = blankProject();
  project.seed = 7;
  const track = createTrack(role, meter, {
    outputId: "port",
    held: false,
    length: 100,
    routes: [],
    fills: false,
    ...options,
  });
  track.patterns.A = emptyPattern(role, meter, bars);
  project.tracks = [track];
  project.sections = [
    createSection("A", {
      bars: sectionBars,
      repeats,
      energyFrom: 100,
      energyTo: 100,
      chords: chords ?? [{ id: "c", root: 0, type: "maj", beats: sectionBars * 4 }],
      parts: { [track.id]: "A" },
    }),
  ];
  return { project, track: project.tracks[0], pattern: project.tracks[0].patterns.A };
}

const played = (project, kind = "on") =>
  performOnce(project).messages.filter((message) => message.kind === kind);

/** Note-ons with how long each one rang. */
function notesOf(project) {
  const open = new Map();
  const notes = [];
  for (const { kind, note, position, velocity, locks } of performOnce(project).messages) {
    if (kind === "on") {
      const entry = { note, position, velocity, locks };
      open.set(note, entry);
      notes.push(entry);
    } else if (kind === "off") {
      open.get(note).length = position - open.get(note).position;
      open.delete(note);
    }
  }
  assert.equal(open.size, 0, "nothing left hanging");
  return notes;
}

const near = (actual, expected, tolerance = 0.03) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("a note lasts as long as it is drawn", () => {
  for (const length of [1, 2, 5, 16, 24]) {
    const { project, pattern } = rig("melody", { bars: 2, sectionBars: 2 });
    placeNote(pattern, "d1", 0, { length });
    const notes = notesOf(project);
    assert.equal(notes.length, 1);
    near(notes[0].length, length);
  }
});

test("gate trims only the last step", () => {
  const { project, pattern } = rig("melody", { length: 50 });
  placeNote(pattern, "d1", 0, { length: 8 });
  placeNote(pattern, "d2", 8, { length: 1 });
  const [long, short] = notesOf(project);
  near(long.length, 7.5);
  near(short.length, 0.5);
});

test("a long note stops where its section does", () => {
  const { project, pattern } = rig("melody", { bars: 4, sectionBars: 1 });
  placeNote(pattern, "d1", 8, { length: 40 });
  near(notesOf(project)[0].length, 8);
});

test("held notes follow the chord, or hold on if you ask", () => {
  const chords = [
    { id: "a", root: 0, type: "maj", beats: 4 },
    { id: "b", root: 5, type: "maj", beats: 4 },
  ];
  const follow = rig("bass", { bars: 2, sectionBars: 2, chords, over: "follow" });
  placeNote(follow.pattern, "d1", 0, { length: 32 });
  const moved = notesOf(follow.project);
  assert.deepEqual(moved.map(({ note }) => note % 12), [0, 5]);
  near(moved[0].length, 16);
  near(moved[1].position, 16);

  const hold = rig("bass", { bars: 2, sectionBars: 2, chords, over: "hold" });
  placeNote(hold.pattern, "d1", 0, { length: 32 });
  near(notesOf(hold.project)[0].length, 32);
});

test("stretching, shortening or deleting a ringing note is heard straight away", () => {
  const run = (edit) => {
    const { project, track, pattern } = rig("melody");
    placeNote(pattern, "d1", 0, { length: 8 });
    const performer = new Performer(() => project, { loop: "once" });
    const ledger = new NoteLedger();
    const messages = [];
    for (let step = 0; step < 16; step++) {
      if (step === 4) edit(track.patterns.A);
      messages.push(...ledger.step(step, performer.next().events, routesFor(project)));
    }
    return messages.find(({ kind }) => kind === "off").position;
  };
  near(run((pattern) => placeNote(pattern, "d1", 0, { length: 12 })), 12);
  near(run((pattern) => placeNote(pattern, "d1", 0, { length: 6 })), 6);
  near(run((pattern) => placeNote(pattern, "d1", 0, { length: 2 })), 4);
  near(run((pattern) => removeNote(pattern, "d1", 0)), 4);
});

test("notes make room for each other", () => {
  const pattern = emptyPattern("melody", meter, 1);
  placeNote(pattern, "d1", 0, { length: 8 });
  placeNote(pattern, "d5", 4, { length: 4 });
  assert.equal(lengthOf(pattern, "d1", 0), 4, "cut short, as only one plays at a time");
  placeNote(pattern, "d3", 2, { length: 6 });
  assert.equal(pattern.lanes.d5[4], 0, "covered notes go");
  assert.equal(roomAt(pattern, "d1", 0), 2);
  assert.deepEqual(noteAt(pattern, "d3", 7), { lane: "d3", step: 2, length: 6 });
  assert.equal(noteAt(pattern, "d3", 8), null);
});

test("extra note settings survive resizing, varying, copying and saving", () => {
  const { project, track, pattern } = rig("melody");
  setInfo(pattern, "d1", 0, {});
  placeNote(pattern, "d1", 0, { length: 6, when: "1:2", roll: 3, nudge: -20, locks: { "cc:74": 90 } });
  const wide = resizePattern(pattern, meter, meter, 8);
  assert.equal(listNotes(wide).length, 8);
  assert.deepEqual(wide.notes["d1:112"], pattern.notes["d1:0"]);
  assert.notEqual(wide.notes["d1:112"].locks, wide.notes["d1:0"].locks, "not shared");
  const cloned = clonePattern(pattern);
  cloned.notes["d1:0"].locks["cc:74"] = 1;
  assert.equal(pattern.notes["d1:0"].locks["cc:74"], 90);

  track.patterns.A = wide;
  assert.deepEqual(readProject(copy(project)).tracks[0].patterns.A, wide);

  for (let seed = 0; seed < 60; seed++) {
    const varied = varyPattern({ role: "melody", pattern: wide, meter, seed });
    for (const { lane, step, length } of listNotes(varied)) {
      assert.ok(step + length <= 128 && length <= roomAt(varied, lane, step));
    }
  }
});

test("conditions count loops the way the menu says", () => {
  const at = (when, options) =>
    [0, 1, 2, 3, 4, 5].map((loop) => meets(when, { loop, ...options }));
  assert.deepEqual(at("1:2"), [true, false, true, false, true, false]);
  assert.deepEqual(at("3:4"), [false, false, true, false, false, false]);
  assert.deepEqual(at("first"), [true, false, false, false, false, false]);
  assert.deepEqual(at("notfirst"), [false, true, true, true, true, true]);
  for (const [, items] of CONDITION_GROUPS) {
    for (const [id] of items) assert.equal(typeof meets(id, { loop: 0, last: false, fill: false }), "boolean", id);
  }
});

test("conditions run across bars, repeats and the end of a section", () => {
  const bars = (when, options) => {
    const { project, pattern } = rig("melody", { sectionBars: 2, repeats: 2, ...options });
    placeNote(pattern, "d1", 0, { when });
    return played(project).map(({ position }) => Math.round(position / 16));
  };
  assert.deepEqual(bars("1:2"), [0, 2]);
  assert.deepEqual(bars("2:4"), [1]);
  assert.deepEqual(bars("first"), [0]);
  assert.deepEqual(bars("last"), [3]);
  assert.deepEqual(bars("notlast"), [0, 1, 2]);
  assert.deepEqual(bars("fill"), [3]);
  assert.deepEqual(bars("notfill"), [0, 1, 2]);
});

test("the Fill button plays fill steps on demand", () => {
  const { project, pattern } = rig("drums", { sectionBars: 1 });
  placeNote(pattern, "snare", 0, { when: "fill" });
  placeNote(pattern, "kick", 0, { when: "notfill" });
  const performer = new Performer(() => project);
  const bar = () => {
    const lanes = [];
    for (let i = 0; i < 16; i++) {
      lanes.push(...performer.next().events.filter(({ type }) => type === "note").map(({ lane }) => lane));
    }
    return lanes;
  };
  assert.deepEqual(bar(), ["kick"]);
  performer.fill = true;
  assert.deepEqual(bar(), ["snare"]);
  performer.fill = false;
  assert.deepEqual(bar(), ["kick"]);
});

test("steps can depend on the condition before them, or on the track above", () => {
  const { project, track, pattern } = rig("melody", { sectionBars: 2 });
  placeNote(pattern, "d1", 0, { when: "1:2" });
  placeNote(pattern, "d2", 4, { when: "pre" });
  placeNote(pattern, "d3", 8, { when: "notpre" });
  const below = createTrack("melody", meter, { outputId: "port", channel: 5, routes: [] });
  below.patterns.A = emptyPattern("melody", meter, 1);
  placeNote(below.patterns.A, "d5", 12, { when: "nei" });
  project.tracks.push(below);
  project.sections[0].parts[below.id] = "A";
  const steps = (id) =>
    played(project).filter((message) => message.track.id === id).map(({ position }) => position);
  assert.deepEqual(steps(track.id), [0, 4, 24]);
  assert.deepEqual(steps(below.id), [12]);
});

test("chance plays about as often as it says", () => {
  const { project, pattern } = rig("drums", { sectionBars: 64, repeats: 8 });
  for (let step = 0; step < 16; step++) placeNote(pattern, "hat", step, { chance: 25 });
  const share = played(project).length / (64 * 8 * 16);
  assert.ok(share > 0.22 && share < 0.28, `${share}`);
});

test("rolls divide the note and can swell", () => {
  const { project, pattern } = rig("melody");
  placeNote(pattern, "d1", 0, { length: 4, roll: 4, ramp: 100 });
  const notes = notesOf(project);
  assert.equal(notes.length, 4);
  notes.forEach(({ position }, i) => near(position, i));
  assert.ok(notes[0].velocity < notes[1].velocity && notes[2].velocity < notes[3].velocity);

  const drums = rig("drums");
  placeNote(drums.pattern, "snare", 15, { roll: 3 });
  assert.deepEqual(
    played(drums.project).map(({ position }) => Number(position.toFixed(2))),
    [15, 15.33, 15.67],
  );
});

test("nudged notes move off the grid without tripping over each other", () => {
  const { project, pattern } = rig("melody", { sectionBars: 2 });
  for (let step = 0; step < 16; step++) placeNote(pattern, "d1", step, { nudge: step % 2 ? -50 : 0 });
  const { messages } = performOnce(project);
  let sounding = 0;
  for (const { kind } of messages.sort((a, b) => a.position - b.position)) {
    if (kind === "on") sounding++;
    if (kind === "off") sounding--;
    assert.ok(sounding === 0 || sounding === 1, "one at a time");
  }
  const steps = played(project).map(({ position }) => position);
  assert.ok(steps.includes(0.5) && steps.includes(2));
});

test("a parameter lock arrives before its note and lets go at the next one", () => {
  const { project, pattern } = rig("melody", { knobs: { "cc:74": 20 } });
  placeNote(pattern, "d1", 0);
  placeNote(pattern, "d1", 4, { locks: { "cc:74": 111, velocity: 77 } });
  placeNote(pattern, "d1", 8);
  const { messages } = performOnce(project);
  const controls = messages.filter(({ kind }) => kind === "param");
  assert.deepEqual(controls.map(({ value }) => value), [20, 111, 20]);
  assert.ok(controls[1].position < 4 && controls[1].position > 3.9);
  assert.ok(controls[2].position < 8 && controls[2].position > 7.9);
  assert.equal(played(project)[1].velocity, 77);
});

test("a step can change a parameter without playing", () => {
  const { project, pattern } = rig("melody", { knobs: { "cc:1": 0 } });
  placeNote(pattern, "d1", 6, { silent: true, locks: { "cc:1": 99 } });
  const { messages } = performOnce(project);
  assert.equal(messages.filter(({ kind }) => kind === "on").length, 0);
  assert.deepEqual(messages.filter(({ kind }) => kind === "param").map(({ value }) => value), [0, 99]);
});

test("a step that does not play does not lock anything either", () => {
  const { project, pattern } = rig("melody", { knobs: { "cc:1": 0 } });
  placeNote(pattern, "d1", 0, { when: "2:2", locks: { "cc:1": 99 } });
  assert.deepEqual(played(project, "param").map(({ value }) => value), [0]);
});

test("built-in locks travel with their own note", () => {
  const { project, pattern } = rig("melody", { outputId: "built-in" });
  placeNote(pattern, "d1", 0, { locks: { cutoff: 5, volume: -20 } });
  placeNote(pattern, "d1", 8);
  const { messages } = performOnce(project);
  const [first, second] = messages.filter(({ kind }) => kind === "on");
  assert.equal(first.locks.cutoff, 5);
  assert.equal(second.locks, undefined);
  const params = messages.filter(({ kind }) => kind === "param");
  assert.ok(!params.some(({ param, value }) => param === "cutoff" && value === 5));
  assert.deepEqual(params.filter(({ param }) => param === "volume").map(({ value }) => value), [-20, 0]);
});

test("routes move their target and stay inside its limits", () => {
  const track = createTrack("melody", meter, { routes: [] });
  track.sound.cutoff = 50;
  const sources = { energy: 100, progress: 0.5, velocity: 0.8, bars: 0, seed: 1, note: 3 };
  assert.equal(valueOf(track, "cutoff", sources), 50);
  track.routes = [createRoute({ from: "energy", to: "cutoff", amount: 20 })];
  assert.equal(valueOf(track, "cutoff", sources), 70);
  track.routes = [createRoute({ from: "progress", to: "cutoff", amount: -100 })];
  assert.equal(valueOf(track, "cutoff", sources), 0);
  track.routes = [createRoute({ from: "knob", to: "pan", cc: 9, amount: 50 })];
  assert.equal(valueOf(track, "pan", { ...sources, knobs: new Map([[9, 1]]) }), 100);
  for (const shape of ["sine", "triangle", "rise", "fall", "square"]) {
    for (let phase = 0; phase < 3; phase += 0.01) {
      assert.ok(Math.abs(lfo(shape, phase)) <= 1.000001);
    }
  }
});

test("an LFO sweeps a MIDI control smoothly and sends nothing twice", () => {
  const { project, pattern } = rig("melody", {
    routes: [createRoute({ from: "lfo", to: "cc:74", amount: 50, rate: 1 })],
  });
  placeNote(pattern, "d1", 0);
  const values = played(project, "param").map(({ value }) => value);
  assert.ok(values.length > 40 && values.length <= 66);
  assert.ok(Math.max(...values) > 120 && Math.min(...values) < 6);
  values.forEach((value, i) => assert.notEqual(value, values[i - 1]));
  // And it lands in the exported file as controller 74.
  const bytes = writeMidiFile(project);
  let found = 0;
  bytes.forEach((byte, i) => {
    if ((byte & 0xf0) === 0xb0 && bytes[i + 1] === 74) found++;
  });
  assert.ok(found > 40);
});

test("each step reports what every route is doing, for its light", () => {
  const { project, track, pattern } = rig("melody", {
    routes: [
      createRoute({ id: "wave", from: "lfo", to: "cc:1", rate: 1 }),
      createRoute({ id: "power", from: "energy", to: "cc:74" }),
    ],
  });
  placeNote(pattern, "d1", 8, { locks: { "cc:74": 5 } });
  placeNote(pattern, "d1", 12);
  const performer = new Performer(() => project);
  const steps = Array.from({ length: 16 }, () => performer.next().signals[track.id]);
  near(steps[0].wave, 0);
  near(steps[4].wave, 1);
  near(steps[12].wave, -1);
  assert.deepEqual([0, 7, 8, 11, 12].map((step) => steps[step].power), [1, 1, 0, 0, 1]);
  track.mute = true;
  assert.equal(performer.next().signals[track.id], undefined);
});

test("a sound track plays its file the same way over any chord", () => {
  const { project, pattern } = rig("sound", { outputId: SAMPLES, sectionBars: 2 });
  placeNote(pattern, "hit", 0, { length: 4 });
  project.sections[0].chords = [
    { id: "a", root: 0, type: "maj", beats: 4 },
    { id: "b", root: 7, type: "min", beats: 4 },
  ];
  assert.deepEqual(played(project).map(({ note }) => note), [60, 60]);
});

test("a new song leaves sound files playing the way they were", () => {
  const track = createTrack("sound", meter);
  for (const slot of ["A", "B", "C", "D"]) {
    track.patterns[slot] = emptyPattern("sound", meter, 8);
    placeNote(track.patterns[slot], "hit", 0, { when: "1:2" });
  }
  for (let seed = 1; seed <= 12; seed++) {
    const song = composeSong({ seed, tracks: [track] });
    const { A } = song.tracks[0].patterns;
    assert.equal(A.bars, 8);
    assert.equal(A.lanes.hit.length, 8 * meterOf(song.timeSignature).stepsPerBar);
    assert.deepEqual(listNotes(A).map(({ step, info }) => [step, info.when]), [[0, "1:2"]]);
  }
});

test("silencing a track also cuts sound files that ring past their note", () => {
  const { project, track, pattern } = rig("sound", { outputId: SAMPLES, sectionBars: 4 });
  placeNote(pattern, "hit", 0);
  const performer = new Performer(() => project);
  const ledger = new NoteLedger();
  const step = (n) => ledger.step(n, performer.next().events, routesFor(project));
  for (let n = 0; n < 5; n++) step(n);
  track.mute = true;
  assert.deepEqual(step(5).map(({ kind }) => kind), ["cut"]);
  project.tracks = [];
  performer.tracks.set(track.id, { rolling: [] });
  assert.ok(step(6).some(({ kind, track: from }) => kind === "cut" && from.id === track.id));
});

test("sound files are tuned from their names", () => {
  assert.equal(rootFromName("Cello F#2 soft.wav"), 42);
  assert.equal(rootFromName("Cello F#2 soft.wav", 3), 54);
  assert.equal(rootFromName("pad_Bb3.flac"), 58);
  assert.equal(rootFromName("C4.wav"), 60);
  for (const name of ["Drum loop 120.wav", "ABC4D.wav", "take 2.wav", "Rain.mp3"]) {
    assert.equal(rootFromName(name), null, name);
  }
});

test("generated notes are drawn as long as they sound", () => {
  const track = createTrack("chords", meter, { held: false, density: 0, length: 60 });
  const { A } = fillPatterns(track, meter, 3);
  assert.equal(lengthOf(A, "hit", 0), 10);
});

test("older projects gain note lengths and keep their energy control", () => {
  const project = composeSong({ seed: 3 });
  const old = copy(project);
  for (const track of old.tracks) {
    for (const pattern of Object.values(track.patterns)) delete pattern.notes;
    delete track.sound;
    delete track.routes;
    delete track.knobs;
    track.cc = 11;
  }
  delete old.inputs;
  delete old.effects;
  const loaded = readProject(old);
  const bass = loaded.tracks.find(({ role }) => role === "bass");
  assert.ok(listNotes(bass.patterns.A).some(({ length }) => length > 1));
  assert.ok(bass.routes.some(({ from, to, amount }) => from === "energy" && to === "cc:11" && amount === 100));
  assert.ok(performOnce(loaded).messages.length > 100);

  old.tracks[1].outputId = "port";
  assert.deepEqual(
    readProject(old).tracks[1].routes.map(({ to }) => to),
    ["cc:11"],
    "a MIDI track has no built-in cutoff to move",
  );
});

test("junk in the new fields is repaired", () => {
  const { project, track, pattern } = rig("melody");
  placeNote(pattern, "d1", 0, { length: 4 });
  const raw = copy(project);
  Object.assign(raw.tracks[0], {
    routes: [{ from: "nope", to: "__proto__", amount: 1e9, rate: 77 }, null],
    knobs: { "cc:74": 999, cutoff: 5, constructor: 1 },
    samples: [null, { soundId: 5 }, { soundId: "ok", root: 900 }],
    kit: { kick: { soundId: "k" }, bogus: { soundId: "z" } },
    sound: { volume: 400, cutoff: "hello" },
    play: "backwards",
  });
  raw.tracks[0].patterns.A.notes = {
    "d1:0": { length: 9999, when: "sometimes", roll: 400, nudge: -999, locks: { "cc:74": -5, x: 1 } },
    "d1:3": { length: 4 },
    "zz:1": "?",
  };
  raw.inputs = [{ side: "up", sound: { volume: -999 } }, null];
  raw.effects = { time: 99, feedback: 100 };
  const loaded = readProject(raw);
  const fixed = loaded.tracks[0];
  assert.deepEqual(fixed.patterns.A.notes, {
    "d1:0": { length: 16, roll: 8, nudge: -50, locks: { "cc:74": 0 } },
  });
  assert.deepEqual(fixed.knobs, { "cc:74": 127 });
  assert.equal(fixed.routes.length, 2);
  for (const { from, to } of fixed.routes) assert.ok(from && describe(to).label);
  assert.deepEqual(fixed.samples, [{ soundId: "ok", name: "Sound", root: 127 }]);
  assert.deepEqual(Object.keys(fixed.kit), ["kick"]);
  assert.equal(fixed.sound.volume, 10);
  assert.equal(fixed.play, track.play);
  assert.equal(loaded.inputs.length, 2);
  assert.equal(loaded.effects.time, 3);
  assert.equal(loaded.effects.feedback, 90);
  assert.ok(performOnce(loaded).messages.length);
  // Loading twice changes nothing more.
  assert.deepEqual(copy(readProject(copy(loaded))).tracks, copy(loaded).tracks);
});

test("anything you can do to a note still leaves every note closed", () => {
  const conditions = CONDITION_GROUPS.flatMap(([, items]) => items.map(([id]) => id));
  for (let seed = 1; seed <= 25; seed++) {
    const project = composeSong({ seed });
    let n = seed;
    const roll = (max) => (n = (n * 7919 + 13) % 104729) % max;
    for (const track of project.tracks) {
      track.held = false;
      track.wander = roll(60);
      track.length = 5 + roll(95);
      if (roll(2)) track.outputId = "port";
      for (const pattern of Object.values(track.patterns)) {
        for (const { lane, step, level, info } of listNotes(pattern)) {
          if (!pattern.lanes[lane][step]) continue;
          placeNote(pattern, lane, step, {
            ...info,
            level,
            length: 1 + roll(12),
            when: roll(3) ? undefined : conditions[roll(conditions.length)],
            chance: roll(3) ? 100 : roll(100),
            roll: roll(3) ? 1 : 2 + roll(7),
            ramp: roll(200) - 100,
            nudge: roll(100) - 50,
            locks: roll(3) ? undefined : { "cc:74": roll(127), cutoff: roll(100) },
          });
        }
      }
    }
    const byId = new Map(project.tracks.map((track) => [track.id, track]));
    const { messages } = performOnce(project);
    const open = new Set();
    for (const { kind, note, track, position } of messages.sort((a, b) => a.position - b.position)) {
      assert.ok(Number.isFinite(position));
      const key = `${track.id}|${note}`;
      if (kind === "on") {
        assert.ok(!open.has(key), "never on twice");
        open.add(key);
        const { role, low, high } = byId.get(track.id);
        if (role !== "drums") assert.ok(note >= low && note <= high);
      } else if (kind === "off") {
        assert.ok(open.delete(key), "never off twice");
      }
    }
    assert.equal(open.size, 0);
  }
});
