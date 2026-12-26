import assert from "node:assert/strict";
import test from "node:test";

import { writeProgression } from "#lib/engine/harmony.js";
import { NoteLedger, routesFor } from "#lib/engine/ledger.js";
import { performOnce, writeMidiFile } from "#lib/engine/midifile.js";
import { TIME_SIGNATURES, meterOf, resizePattern, writePattern } from "#lib/engine/patterns.js";
import { Performer } from "#lib/engine/performer.js";
import {
  changeMode,
  changeTimeSignature,
  composeSong,
  createSection,
  createTrack,
  driftProject,
  readProject,
  writeChords,
} from "#lib/engine/project.js";
import {
  CHORD_TYPES,
  MODES,
  diatonicChord,
  noteLabel,
  resolveChord,
} from "#lib/engine/theory.js";
import { RANGES, voiceChord } from "#lib/engine/voicing.js";

const copy = (value) => JSON.parse(JSON.stringify(value));

test("every voicing stays inside its range, for every chord, key and setting", () => {
  let checked = 0;
  for (const { low, high } of Object.values(RANGES)) {
    for (const type of Object.keys(CHORD_TYPES)) {
      for (let root = 0; root < 12; root++) {
        const { pcs } = resolveChord({ root, type }, { root: 0, mode: "major" });
        for (const voices of [1, 2, 3, 5, 8, 16]) {
          for (const spread of [1, 50, 100]) {
            const notes = voiceChord({ pcs, voices, low, high, spread });
            assert.ok(notes.length >= 1 && notes.length <= voices);
            assert.equal(new Set(notes).size, notes.length, "no doubled notes");
            for (const note of notes) {
              assert.ok(note >= low && note <= high, `${note} outside ${low}-${high}`);
              assert.ok(pcs.includes(note % 12));
            }
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 20000);
});

test("spread widens a voicing without moving the range", () => {
  const { pcs } = resolveChord({ root: 0, type: "maj7" }, { root: 0, mode: "major" });
  const span = (spread) => {
    const notes = voiceChord({ pcs, voices: 4, low: 48, high: 84, spread });
    return notes.at(-1) - notes[0];
  };
  assert.ok(span(1) <= 12);
  assert.ok(span(100) >= 24);
});

test("voice leading moves less than jumping to root position", () => {
  const key = { root: 0, mode: "major" };
  let previous = null;
  let total = 0;
  let moves = 0;
  for (const degree of [0, 3, 4, 5, 1, 4, 0]) {
    const { pcs } = resolveChord(diatonicChord("major", degree, 1), key);
    const notes = voiceChord({ pcs, voices: 4, low: 48, high: 67, spread: 20, previous });
    if (previous) {
      total += notes.reduce((sum, note, i) => sum + Math.abs(note - previous[i]), 0) / 4;
      moves++;
    }
    previous = notes;
  }
  assert.ok(total / moves < 4, `average move was ${total / moves}`);
});

test("a whole song never leaves any track's range", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const project = composeSong({ seed });
    for (const track of project.tracks) track.wander = seed % 2 ? 100 : 0;
    const byId = new Map(project.tracks.map((track) => [track.id, track]));
    const { messages } = performOnce(project);
    assert.ok(messages.length > 100);
    for (const { kind, note, velocity, track } of messages) {
      if (kind !== "on") continue;
      const { role, low, high, name } = byId.get(track.id);
      assert.ok(velocity >= 1 && velocity <= 127);
      if (role === "drums") continue;
      assert.ok(note >= low && note <= high, `${name} played ${note}, seed ${seed}`);
    }
  }
});

test("every note that starts also stops, once, in order", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const { messages } = performOnce(composeSong({ seed }));
    const sounding = new Set();
    for (const { kind, note, track, position } of messages) {
      const key = `${track.id}|${note}`;
      assert.ok(Number.isFinite(position));
      if (kind === "on") {
        assert.ok(!sounding.has(key), "started twice without stopping");
        sounding.add(key);
      } else if (kind === "off") {
        assert.ok(sounding.delete(key), "stopped without starting");
      }
    }
    assert.equal(sounding.size, 0, "stuck notes at the end");
  }
});

test("chords change exactly on the bar lines they are written on", () => {
  const project = driftProject();
  const performer = new Performer(() => project);
  const changes = [];
  let last = null;
  for (let step = 0; step < 16 * 8; step++) {
    const frame = performer.next();
    if (frame.chordId !== last) changes.push(step);
    last = frame.chordId;
  }
  assert.deepEqual(changes, [0, 16, 32, 48, 64, 80, 96, 112]);
});

test("fresh sections find new chords each pass and keep locked ones", () => {
  const project = driftProject();
  const [section] = project.sections;
  section.chords[1].locked = true;
  const locked = { root: section.chords[1].root, type: section.chords[1].type };
  const performer = new Performer(() => project, { nextSeed: Math.random.bind(Math, 0) });
  const seen = new Set();
  let seed = 0;
  performer.nextSeed = () => ++seed;
  for (let step = 0; step < section.bars * 16 * 12; step++) {
    const frame = performer.next();
    if (frame.sectionStart) {
      seen.add(section.chords.map(({ root, type }) => root + type).join());
      assert.equal(section.chords[1].root, locked.root);
      assert.equal(section.chords[1].type, locked.type);
    }
  }
  assert.ok(seen.size >= 5, `only ${seen.size} different progressions`);
});

test("shared notes are held through a chord change, or retriggered if you ask", () => {
  for (const tie of [true, false]) {
    const meter = meterOf("4/4");
    const project = driftProject([createTrack("chords", meter, { voices: 3, tie })]);
    const [section] = project.sections;
    section.fresh = false;
    section.chords = [
      { id: "a", root: 0, type: "maj", beats: 4 },
      { id: "b", root: 9, type: "min", beats: 4 },
    ];
    const performer = new Performer(() => project);
    const ledger = new NoteLedger();
    const started = [];
    for (let step = 0; step < 32; step++) {
      for (const message of ledger.step(step, performer.next().events, routesFor(project))) {
        if (message.kind === "on" && message.position >= 16) started.push(message.note);
      }
    }
    assert.equal(started.length, tie ? 1 : 3);
  }
});

test("muting, deleting and rerouting mid-chord never leaves a note hanging", () => {
  for (const change of [
    (project) => (project.tracks[0].mute = true),
    (project) => project.tracks.splice(0, 1),
    (project) => (project.sections[0].parts[project.tracks[0].id] = null),
    (project) => (project.tracks[0].channel = 7),
  ]) {
    const project = driftProject([createTrack("chords", meterOf("4/4"), { outputId: "x" })]);
    const { id } = project.tracks[0];
    const performer = new Performer(() => project);
    const ledger = new NoteLedger();
    for (let step = 0; step < 4; step++) {
      ledger.step(step, performer.next().events, routesFor(project));
    }
    assert.ok(ledger.active.size > 0);
    change(project);
    ledger.step(4, performer.next().events, routesFor(project));
    const left = [...ledger.active.values()].filter(
      ({ track }) => track.id === id && track.channel === 1,
    );
    assert.equal(left.length, 0);
  }
});

test("queued sections start on the next bar line", () => {
  const project = composeSong({ seed: 4 });
  const performer = new Performer(() => project);
  const { stepsPerBar } = meterOf(project.timeSignature);
  for (let step = 0; step < 5; step++) performer.next();
  performer.queue(3);
  let arrived = null;
  for (let step = 5; step < 100 && arrived === null; step++) {
    if (performer.next().sectionIndex === 3) arrived = step;
  }
  assert.equal(arrived, stepsPerBar);
});

test("deleting the section that is playing moves on instead of crashing", () => {
  const project = composeSong({ seed: 2 });
  const performer = new Performer(() => project);
  for (let step = 0; step < 10; step++) performer.next();
  project.sections.splice(0, 1);
  assert.equal(performer.next().sectionIndex, 0);
  project.sections.splice(1);
  for (let step = 0; step < 400; step++) assert.ok(!performer.next().ended);
});

test("conventional settings stay in key and wild ones leave it", () => {
  const outside = (complexity, conventionalism) => {
    let count = 0;
    for (let seed = 0; seed < 200; seed++) {
      for (const { root } of writeProgression({ complexity, conventionalism, seed, count: 8 })) {
        if (!MODES.major.scale.includes(root)) count++;
      }
    }
    return count;
  };
  assert.equal(outside(10, 100), 0);
  assert.ok(outside(90, 5) > 200);
});

test("complexity decides how rich the chords are", () => {
  const size = (complexity) => {
    let notes = 0;
    for (let seed = 0; seed < 100; seed++) {
      for (const { type } of writeProgression({ complexity, conventionalism: 100, seed })) {
        notes += CHORD_TYPES[type].intervals.length;
      }
    }
    return notes / 400;
  };
  assert.equal(size(1), 3);
  assert.ok(size(50) > 3.5);
  assert.ok(size(100) > 4.4);
});

test("patterns fit every time signature and survive changing it", () => {
  for (const signature of TIME_SIGNATURES) {
    const meter = meterOf(signature);
    assert.equal(meter.groups.reduce((a, b) => a + b, 0), meter.stepsPerBar);
    for (const role of ["chords", "bass", "arp", "melody", "drums"]) {
      for (const bars of [1, 2, 4]) {
        for (let seed = 0; seed < 10; seed++) {
          const pattern = writePattern({ role, meter, bars, density: seed / 9, seed });
          for (const lane of Object.values(pattern.lanes)) {
            assert.equal(lane.length, bars * meter.stepsPerBar);
            assert.ok(lane.every((value) => [0, 1, 2, 3].includes(value)));
          }
        }
      }
    }
    const project = composeSong({ seed: 9 });
    changeTimeSignature(project, signature);
    assert.ok(performOnce(project).messages.length > 0);
  }
  const four = meterOf("4/4");
  const pattern = writePattern({ role: "bass", meter: four, bars: 1, seed: 3 });
  const doubled = resizePattern(pattern, four, four, 2);
  assert.deepEqual(doubled.lanes.d1.slice(16), pattern.lanes.d1);
});

test("changing mode keeps each chord's job", () => {
  const project = driftProject();
  project.sections[0].chords = [
    { id: "a", root: 0, type: "maj7", beats: 4 },
    { id: "b", root: 9, type: "min", beats: 4 },
    { id: "c", root: 10, type: "maj", beats: 4 },
  ];
  changeMode(project, "minor");
  assert.deepEqual(
    project.sections[0].chords.map(({ root, type }) => [root, type]),
    [[0, "min7"], [8, "maj"], [10, "maj"]],
  );
});

test("the same seed composes the same song", () => {
  const shape = (project) =>
    project.sections.map(({ name, chords }) => [name, chords.map(({ root, type }) => [root, type])]);
  assert.deepEqual(shape(composeSong({ seed: 12 })), shape(composeSong({ seed: 12 })));
  const notes = (seed) => performOnce(composeSong({ seed })).messages.length;
  assert.notEqual(notes(12), notes(13));
});

test("a new song on an existing rig keeps the routing", () => {
  const tracks = [
    createTrack("chords", meterOf("4/4"), { name: "Kontakt", outputId: "loop", channel: 3, low: 40, high: 60 }),
  ];
  const [track] = composeSong({ seed: 5, tracks }).tracks;
  assert.deepEqual(
    [track.name, track.outputId, track.channel, track.low, track.high],
    ["Kontakt", "loop", 3, 40, 60],
  );
});

test("projects survive saving, and junk gets repaired or refused", () => {
  const project = composeSong({ seed: 21 });
  const loaded = readProject(copy(project));
  const strip = ({ sections, ...rest }) => ({
    ...rest,
    sections: sections.map((section) => ({
      ...section,
      chords: section.chords.map(({ id, ...chord }) => chord),
    })),
  });
  assert.deepEqual(strip(loaded), strip(copy(project)));
  assert.throws(() => readProject({ hello: 1 }), /not a Celeste project/);
  assert.throws(() => readProject(null), /not a Celeste project/);

  const mess = copy(project);
  mess.bpm = "fast";
  mess.tracks[0].low = 120;
  mess.tracks[0].high = -4;
  mess.tracks[1].patterns = null;
  mess.sections[0].chords = [{ root: 99, type: "nope", beats: -1 }];
  mess.sections[1].parts = { [mess.tracks[0].id]: "Z" };
  assert.ok(performOnce(readProject(mess)).messages.length > 0);
});

test("chords can be written for any section length and rate", () => {
  const project = driftProject();
  for (const rate of ["beat", "measure", "two-measures", "four-measures", "eight-measures"]) {
    for (const bars of [1, 3, 4, 8, 16]) {
      const section = createSection("x", { bars, rate });
      const chords = writeChords(section, project, { reshape: true });
      assert.ok(chords.length >= 1 && chords.length <= 8);
    }
  }
});

test("the MIDI file is well formed", () => {
  const project = composeSong({ seed: 7 });
  project.tracks[0].cc = 11;
  const bytes = writeMidiFile(project);
  const view = new DataView(bytes.buffer);
  const tag = (at) => String.fromCharCode(...bytes.slice(at, at + 4));
  assert.equal(tag(0), "MThd");
  assert.equal(view.getUint16(8), 1);
  assert.equal(view.getUint16(10), project.tracks.length + 1);
  assert.equal(view.getUint16(12), 480);

  let at = 14;
  const lengths = [];
  while (at < bytes.length) {
    assert.equal(tag(at), "MTrk");
    const end = at + 8 + view.getUint32(at + 4);
    let position = at + 8;
    let tick = 0;
    let sounding = 0;
    const variable = () => {
      let value = 0;
      let byte;
      do {
        byte = bytes[position++];
        value = (value << 7) | (byte & 127);
      } while (byte & 128);
      return value;
    };
    while (position < end) {
      tick += variable();
      const status = bytes[position++];
      if (status === 0xff) {
        position++;
        const size = variable();
        position += size;
      } else {
        assert.ok(bytes[position] < 128 && bytes[position + 1] < 128);
        if ((status & 0xf0) === 0x90) sounding++;
        if ((status & 0xf0) === 0x80) sounding--;
        assert.ok(sounding >= 0);
        position += 2;
      }
    }
    assert.equal(position, end);
    assert.equal(sounding, 0);
    lengths.push(tick);
    at = end;
  }
  const { stepsPerBar } = meterOf(project.timeSignature);
  const bars = project.sections.reduce((sum, s) => sum + s.bars * s.repeats, 0);
  assert.ok(lengths.every((length) => length === bars * stepsPerBar * 120));
});

test("notes are named for either octave convention", () => {
  assert.equal(noteLabel(60), "C4");
  assert.equal(noteLabel(60, 3), "C3");
  assert.equal(noteLabel(21), "A0");
});
