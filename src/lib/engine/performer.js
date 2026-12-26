// Plays a project one 16th at a time. It knows nothing about clocks or MIDI:
// ask for the next step and it says what should sound. Live playback and MIDI
// export both run through here, so what you hear is what you export.

import { meets } from "./conditions.js";
import { chooseModulation } from "./harmony.js";
import { infoOf, lengthOf } from "./notes.js";
import { isInternal, isControl, signalOf, SOUND_PARAMS, valueOf } from "./params.js";
import { LANES, LEVELS, meterOf, patternLength } from "./patterns.js";
import { writeChords } from "./project.js";
import { chance } from "./random.js";
import {
  clamp,
  foldIntoRange,
  lerp,
  lowestInRange,
  mod,
  normalizeRange,
  resolveChord,
  scaleOf,
} from "./theory.js";
import { voiceChord } from "./voicing.js";

// Parameters settle just before the note that wants them.
const LEAD = 0.02;

/** The octave of a pitch class that leaves a melody the most room. */
function centredRoot(pc, low, high) {
  let best = lowestInRange(pc, low, high);
  const centre = (low + high) / 2;
  for (let note = best; note + 12 <= high; note += 12) {
    if (Math.abs(note + 6 - centre) < Math.abs(best + 6 - centre)) best = note;
  }
  return best;
}

/** Gate only trims a note's last step, so a note lasts as long as it looks. */
const ringFor = (steps, gate) => Math.max(0.2, steps - 1 + gate);

function nearestTone(note, pcs, low, high) {
  for (let distance = 0; distance < 12; distance++) {
    for (const candidate of [note - distance, note + distance]) {
      if (candidate < low || candidate > high) continue;
      if (pcs.includes(mod(candidate, 12))) return candidate;
    }
  }
  return note;
}

export class Performer {
  /**
   * loop: "song", "section" or "once".
   * nextSeed: where fresh chords get their randomness.
   * onChords: told whenever a section's chords are rewritten mid-song.
   */
  constructor(getProject, { loop = "song", nextSeed = null, onChords = null } = {}) {
    this.getProject = getProject;
    this.loop = loop;
    this.nextSeed = nextSeed;
    this.onChords = onChords;
    /** Held down by the Fill button. */
    this.fill = false;
    /** Live MIDI knobs, controller number to 0..1. */
    this.knobs = null;
    this.start(0);
  }

  start(index = 0) {
    this.index = index;
    this.sectionId = null;
    this.repeat = 0;
    this.step = 0;
    this.absolute = 0;
    this.drift = 0;
    this.queued = null;
    this.pending = null;
    this.visits = new Map();
    this.tracks = new Map();
    this.chordToken = 0;
    this.ended = false;
    this.entering = true;
    this.streak = 0;
    /** How far ahead of its step the earliest note can land, in steps. */
    this.early = 0;
  }

  /** Jump to another section at the next bar line. */
  queue(index) {
    this.queued = index;
    this.pending = null;
  }

  /** Which section follows this one, or null at the end. */
  upcoming() {
    const { sections } = this.getProject();
    if (this.queued !== null && sections[this.queued]) return this.queued;
    if (this.loop === "section") return this.index;
    if (this.repeat + 1 < sections[this.index].repeats) return this.index;
    if (this.index + 1 < sections.length) return this.index + 1;
    return this.loop === "once" ? null : 0;
  }

  /** Write a fresh section's next chords early, so we can lead into them. */
  prepare(index) {
    const project = this.getProject();
    const section = project.sections[index];
    if (!section?.fresh || !this.visits.get(section.id)) return null;
    if (this.pending?.sectionId === section.id) return this.pending;
    const visit = this.visits.get(section.id);
    const seed = this.nextSeed
      ? this.nextSeed()
      : Math.floor(chance(project.seed, index, visit) * 1e9);
    const shift = project.harmony.modulate
      ? chooseModulation({ ...project.harmony, seed })
      : 0;
    this.pending = {
      sectionId: section.id,
      chords: writeChords(section, project, { seed }),
      drift: mod(this.drift + shift, 12),
    };
    return this.pending;
  }

  enter(index) {
    const project = this.getProject();
    const pending = this.prepare(index);
    this.index = index;
    this.step = 0;
    const section = project.sections[index];
    // Loop counts carry on while the same section keeps coming around.
    this.streak = this.sectionId === section.id ? this.streak + 1 : 0;
    this.sectionId = section.id;
    if (pending) {
      section.chords = pending.chords;
      this.drift = pending.drift;
      this.onChords?.(section.id);
    }
    this.pending = null;
    this.visits.set(section.id, (this.visits.get(section.id) ?? 0) + 1);
  }

  keyOf(section, drift = this.drift) {
    const { key } = this.getProject();
    return {
      root: mod(key.root + section.keyShift + (section.fresh ? drift : 0), 12),
      mode: key.mode,
    };
  }

  /** Find the chord at a step. Short progressions loop to fill the section. */
  chordAt(section, step, total, meter) {
    const lengths = section.chords.map((chord) =>
      Math.max(1, Math.round(chord.beats * meter.stepsPerBeat)),
    );
    const cycle = lengths.reduce((sum, length) => sum + length, 0);
    let position = step % cycle;
    let index = 0;
    while (position >= lengths[index]) position -= lengths[index++];
    return {
      index,
      chord: section.chords[index],
      into: position,
      remaining: Math.min(lengths[index] - position, total - step),
    };
  }

  nextChord(section, current, step, total, key) {
    if (step + current.remaining < total) {
      const chord = section.chords[(current.index + 1) % section.chords.length];
      return { ...resolveChord(chord, key), key };
    }
    const index = this.upcoming();
    if (index === null) return null;
    const next = this.getProject().sections[index];
    const pending = this.prepare(index);
    const nextKey = this.keyOf(next, pending?.drift ?? this.drift);
    const chord = (pending?.chords ?? next.chords)[0];
    return { ...resolveChord(chord, nextKey), key: nextKey };
  }

  /** Everything that happens on the next 16th. */
  next() {
    const project = this.getProject();
    const meter = meterOf(project.timeSignature);
    if (this.ended || !project.sections.length) return { ended: true, events: [] };

    if (this.entering) {
      this.entering = false;
      this.enter(clamp(this.index, 0, project.sections.length - 1));
    } else {
      // Sections can be moved or deleted while we play, so follow the id.
      const at = project.sections.findIndex(({ id }) => id === this.sectionId);
      if (at === -1) this.enter(Math.min(this.index, project.sections.length - 1));
      else this.index = at;

      const total = project.sections[this.index].bars * meter.stepsPerBar;
      if (
        this.queued !== null &&
        (this.step % meter.stepsPerBar === 0 || this.step >= total)
      ) {
        const target = Math.min(this.queued, project.sections.length - 1);
        this.queued = null;
        this.repeat = 0;
        this.enter(target);
      } else if (this.step >= total) {
        const target = this.upcoming();
        if (target === null) {
          this.ended = true;
          return { ended: true, events: [] };
        }
        const again =
          this.loop !== "section" &&
          target === this.index &&
          this.repeat + 1 < project.sections[this.index].repeats;
        this.repeat = again ? this.repeat + 1 : 0;
        this.enter(target);
      }
    }

    const section = project.sections[this.index];
    const total = section.bars * meter.stepsPerBar;
    const step = this.step;
    const stepInBar = step % meter.stepsPerBar;
    const key = this.keyOf(section);
    const current = this.chordAt(section, step, total, meter);
    if (current.into === 0 || step === 0) this.chordToken++;
    const chord = resolveChord(current.chord, key);
    const next = this.nextChord(section, current, step, total, key);

    if (this.absolute % meter.stepsPerBeat === 0) this.early = this.earliest(project);
    const closing =
      this.loop === "section" ||
      this.queued !== null ||
      this.repeat >= section.repeats - 1;

    const moment = {
      project,
      meter,
      section,
      step,
      total,
      stepInBar,
      strong: meter.strong.has(stepInBar),
      key,
      chord,
      next,
      changed: current.into === 0,
      closing,
      filling:
        this.fill || (closing && section.bars > 1 && step >= total - meter.stepsPerBar),
      remaining: current.remaining,
      energy: lerp(section.energyFrom, section.energyTo, step / total),
      absolute: this.absolute,
    };

    const events = [];
    const soloing = [...project.tracks, ...(project.inputs ?? [])].some(({ solo }) => solo);
    const present = new Set();
    const signals = {};
    moment.neighbour = undefined;
    for (const track of project.tracks) {
      present.add(track.id);
      if (!this.tracks.has(track.id)) this.tracks.set(track.id, { rolling: [] });
      const memory = this.tracks.get(track.id);
      const slot = section.parts[track.id];
      const audible = slot && !track.mute && (!soloing || track.solo);
      if (!audible) {
        if (memory.sounding) events.push({ type: "silence", trackId: track.id, at: 0 });
        memory.sounding = false;
        memory.held = null;
        memory.holding = null;
        memory.rolling = [];
      } else {
        memory.sounding = true;
        this.playTrack(track, slot, memory, moment, events);
        signals[track.id] = memory.signals;
      }
      moment.neighbour = memory.passed;
    }
    for (const id of this.tracks.keys()) {
      if (present.has(id)) continue;
      events.push({ type: "silence", trackId: id, at: 0 });
      this.tracks.delete(id);
    }

    const frame = {
      ended: false,
      events,
      step: this.absolute,
      sectionId: section.id,
      sectionIndex: this.index,
      repeat: this.repeat,
      stepInSection: step,
      stepInBar,
      bar: Math.floor(step / meter.stepsPerBar),
      total,
      chordId: current.chord.id,
      chord: { name: chord.name, roman: chord.roman },
      next: next ? { name: next.name, roman: next.roman } : null,
      key,
      nextKey: next && next.key.root !== key.root ? next.key : null,
      sectionStart: step === 0,
      filling: moment.filling,
      /** Track id to route id to what is coming in, for the lights in Routing. */
      signals,
    };
    this.step++;
    this.absolute++;
    return frame;
  }

  earliest(project) {
    let early = 0;
    for (const track of project.tracks) {
      for (const pattern of Object.values(track.patterns)) {
        for (const { nudge } of Object.values(pattern.notes)) {
          if (nudge < 0) early = Math.max(early, -nudge / 100);
        }
      }
    }
    return early;
  }

  playTrack(track, slot, memory, moment, events) {
    const { project, step, total, strong, energy, absolute, meter } = moment;
    const [low, high] = normalizeRange(track.low, track.high);
    const seed = project.seed;
    const human = project.humanize / 100;

    const sources = {
      energy,
      progress: step / total,
      bars: absolute / meter.stepsPerBar,
      velocity: 0.8,
      knobs: this.knobs,
      seed,
      note: 0,
      ...memory.trig,
    };
    const value = (id) => valueOf(track, id, sources);

    // Humanize never touches a velocity you locked yourself.
    const loudness = (amount, info = {}, salt = 0) =>
      info.locks?.velocity ??
      clamp(
        Math.round(
          value("velocity") *
            amount *
            (0.5 + energy / 200) *
            (1 + (chance(seed, track.id, absolute, "v", salt) - 0.5) * 0.24 * human),
        ),
        1,
        127,
      );
    const late =
      (step % 2 === 1 ? (project.swing / 100) * 0.34 : 0) +
      chance(seed, track.id, absolute, "t") * 0.12 * human;

    if (track.role === "chords" && track.held) {
      const notes = this.voicing(track, memory, moment, low, high);
      const signature = `${this.chordToken}|${notes.join()}|${track.outputId}|${track.channel}`;
      const starting = memory.held !== signature;
      if (starting) memory.trig = { velocity: 0.8, note: absolute };
      this.settleParams(track, memory, { ...sources, ...memory.trig }, meter, events, starting ? { at: 0 } : null);
      if (starting) {
        memory.held = signature;
        memory.holding = null;
        events.push({
          type: "chord",
          trackId: track.id,
          notes,
          velocity: loudness(0.9),
          at: 0,
          length: moment.remaining,
          tie: track.tie,
        });
      }
      return;
    }
    memory.held = null;

    const pattern = track.patterns[slot];
    const length = patternLength(pattern, meter);
    const at = step % length;
    const loops = Math.ceil(total / length);
    const situation = {
      loop: this.streak * loops + Math.floor(step / length),
      last: moment.closing && this.loop !== "section" && step - at + length >= total,
      fill: moment.filling,
      neighbour: moment.neighbour,
    };

    // Work out which steps play, then what they do to the parameters.
    const passes = (lane, info) => {
      const chosen =
        (info.chance ?? 100) < 100
          ? chance(seed, track.id, absolute, lane, "c") * 100 < info.chance
          : true;
      const result =
        meets(info.when, { ...situation, previous: memory.passed }) && chosen;
      const relative = info.when === "pre" || info.when === "notpre";
      if ((info.when || info.chance !== undefined) && !relative) memory.passed = result;
      const odds = value("chance");
      return (
        result && (odds >= 100 || chance(seed, track.id, absolute, lane, "o") * 100 < odds)
      );
    };

    const hits =
      track.role === "drums"
        ? this.drumHits(track, pattern, at, moment, memory, passes)
        : this.noteHits(track, pattern, at, moment, memory, passes);

    let trig = null;
    if (hits.length) {
      const locks = Object.assign({}, ...hits.map(({ info }) => info.locks));
      memory.trig = { velocity: LEVELS[Math.max(...hits.map(({ level }) => level))], note: absolute };
      Object.assign(sources, memory.trig);
      trig = {
        at: late + (hits[0].info.nudge ?? 0) / 100,
        locks,
        silent: hits.every(({ info }) => info.silent),
      };
    }
    this.settleParams(track, memory, sources, meter, events, trig);

    this.continueNote(track, pattern, slot, memory, moment, events, low, high);

    for (const hit of hits) {
      const { lane, info } = hit;
      if (info.silent) continue;
      const start = late + (info.nudge ?? 0) / 100;
      const steps = Math.min(hit.length, total - step);
      const gate = (info.locks?.gate ?? value("gate")) / 100;
      const velocity = loudness(LEVELS[hit.level], info, lane);
      const base = {
        trackId: track.id,
        locks: info.locks,
        ...(track.role === "drums"
          ? { type: "note", lane, note: track.drums[lane] }
          : { type: "chord", notes: this.pitches(track, lane, memory, moment, low, high) }),
      };

      if (info.roll > 1) {
        const slice = steps / info.roll;
        const ramp = (info.ramp ?? 0) / 100;
        memory.holding = null;
        for (let i = 0; i < info.roll; i++) {
          const place = i / (info.roll - 1);
          const shape = ramp >= 0 ? 1 - ramp * (1 - place) * 0.85 : 1 + ramp * place * 0.85;
          memory.rolling.push({
            position: absolute + start + i * slice,
            event: {
              ...base,
              velocity: clamp(Math.round(velocity * shape), 1, 127),
              length: Math.max(0.1, slice * (track.role === "drums" ? 0.5 : gate)),
            },
          });
        }
        continue;
      }

      const duration = track.role === "drums" ? 0.5 : ringFor(steps, gate);
      events.push({ ...base, velocity, at: start, length: duration });
      if (track.role !== "drums") {
        memory.holding = {
          slot,
          lane: hit.source ? null : lane,
          pitch: lane,
          step: at,
          length: hit.length,
          room: total - step,
          gate,
          velocity,
          locks: info.locks,
          notes: base.notes,
          from: absolute + start,
          until: absolute + start + duration,
        };
      }
    }

    // Rolls hand over one step's worth at a time, so Stop and Mute still work.
    memory.rolling = memory.rolling.filter(({ position, event }) => {
      if (position >= absolute + 1) return true;
      events.push({ ...event, at: position - absolute });
      return false;
    });
  }

  /** Keep a long note honest: follow the chord, and follow edits made while it rings. */
  continueNote(track, pattern, slot, memory, moment, events, low, high) {
    const { holding } = memory;
    if (!holding) return;
    const { absolute } = moment;
    if (holding.until <= absolute + 0.01) {
      memory.holding = null;
      return;
    }

    if (holding.lane && holding.slot === slot) {
      const level = pattern.lanes[holding.lane][holding.step];
      const length = level ? lengthOf(pattern, holding.lane, holding.step) : 0;
      if (length !== holding.length) {
        const until = length
          ? holding.from + ringFor(Math.min(length, holding.room), holding.gate)
          : absolute;
        if (until <= absolute) {
          events.push({ type: "silence", trackId: track.id, at: 0 });
          memory.holding = null;
          return;
        }
        holding.length = length;
        holding.until = until;
        events.push({ type: "hold", trackId: track.id, at: 0, length: until - absolute });
      }
    }

    const follows = track.over === "follow" && holding.pitch !== "lead";
    if (!moment.changed || !follows || holding.from >= absolute) return;
    const notes =
      track.role === "arp"
        ? holding.notes.map((note) => nearestTone(note, moment.chord.pcs, low, high))
        : this.pitches(track, holding.pitch, memory, moment, low, high);
    if (notes.join() === holding.notes.join()) return;
    holding.notes = notes;
    events.push({
      type: "chord",
      trackId: track.id,
      notes,
      velocity: holding.velocity,
      locks: holding.locks,
      at: 0,
      length: holding.until - absolute,
      tie: true,
    });
  }

  /**
   * Send every parameter that has changed. A lock holds until the track's next
   * trig. Inside Celeste a lock belongs to its own note, so only locks that act
   * on the whole track, or on no note at all, need sending from here.
   */
  settleParams(track, memory, sources, meter, events, trig) {
    // A lock takes over from any route, so that route has nothing to show.
    if (trig) memory.overruled = trig.locks ?? {};
    memory.signals = Object.fromEntries(
      track.routes.map((route) => [
        route.id,
        memory.overruled?.[route.to] === undefined ? signalOf(track, route, sources) : 0,
      ]),
    );

    const internal = isInternal(track.outputId);
    const ids = internal
      ? Object.keys(SOUND_PARAMS)
      : [
          ...new Set([
            ...Object.keys(track.knobs),
            ...track.routes.map(({ to }) => to).filter(isControl),
            ...Object.keys(trig?.locks ?? {}).filter(isControl),
            ...Object.keys(memory.locked ?? {}),
          ]),
        ];
    const target = `${track.outputId}|${track.channel}`;
    if (memory.target !== target) {
      memory.target = target;
      memory.sent = {};
      memory.locked = {};
    }

    if (trig) {
      memory.locked = Object.fromEntries(
        Object.entries(trig.locks ?? {}).filter(
          ([id]) =>
            ids.includes(id) && (!internal || trig.silent || id === "volume"),
        ),
      );
    }
    const send = (id, value, at) => {
      if (memory.sent[id] === value) return;
      memory.sent[id] = value;
      events.push({ type: "param", trackId: track.id, param: id, value, at });
    };

    const moving = track.routes.some(({ from }) => from === "lfo");
    const moments = moving ? [0, 0.25, 0.5, 0.75] : [0];
    const times = trig
      ? [trig.at - LEAD, ...moments.filter((time) => time > trig.at)]
      : moments;
    for (const at of times) {
      const now = { ...sources, bars: sources.bars + at / meter.stepsPerBar };
      for (const id of ids) {
        send(id, memory.locked[id] ?? valueOf(track, id, now), at);
      }
    }
  }

  noteHits(track, pattern, at, moment, memory, passes) {
    const { project, strong, step, absolute } = moment;
    const seed = project.seed;
    let hit = null;
    for (const { id } of LANES[track.role]) {
      const level = pattern.lanes[id][at];
      if (!level) continue;
      const info = infoOf(pattern, id, at);
      hit = { lane: id, level, info, length: lengthOf(pattern, id, at) };
      break;
    }
    if (hit && !passes(hit.lane, hit.info)) return [];

    // Wander: skip, bend or add notes, differently on every pass.
    const wander = track.wander / 100;
    if (wander > 0 && !hit?.info.silent) {
      const roll = chance(seed, track.id, absolute, "w");
      const lanes = LANES[track.role].filter(({ id }) => id !== "lead");
      if (hit && !strong && roll < wander * 0.3) return [];
      if (hit && hit.lane !== "lead" && roll > 1 - wander * 0.35) {
        const from = lanes.findIndex(({ id }) => id === hit.lane);
        const direction = chance(seed, track.id, absolute, "d") < 0.5 ? -1 : 1;
        const lane = lanes[clamp(from + direction, 0, lanes.length - 1)].id;
        return [{ ...hit, lane, source: hit.lane }];
      }
      const ringing = memory.holding && memory.holding.until > absolute + 0.05;
      if (!hit && !ringing && step % 2 === 0 && roll < wander * 0.08) {
        const choice = Math.floor(chance(seed, track.id, absolute, "g") * lanes.length);
        return [{ lane: lanes[choice].id, level: 1, info: {}, length: 1, source: "ghost" }];
      }
    }
    return hit ? [hit] : [];
  }

  pitches(track, lane, memory, moment, low, high) {
    if (track.role === "bass") return [this.bassNote(lane, moment, low, high)];
    if (track.role === "melody") {
      return [this.melodyNote(track, lane, moment, low, high)];
    }
    // A sound plays as recorded, whatever the chord is doing.
    if (track.role === "sound") return [60];
    const notes = this.voicing(track, memory, moment, low, high);
    return track.role === "arp" ? [this.arpNote(track, notes, memory, moment)] : notes;
  }

  /** One voicing per chord, reworked only if the chord or the settings change. */
  voicing(track, memory, { chord }, low, high) {
    const signature = [
      this.chordToken,
      chord.name,
      low,
      high,
      track.voices,
      track.spread,
    ].join();
    if (memory.voicingKey !== signature) {
      memory.voicingKey = signature;
      memory.voicing = voiceChord({
        pcs: chord.pcs,
        voices: track.voices,
        low,
        high,
        spread: track.spread,
        previous: memory.voicing,
      });
    }
    return memory.voicing;
  }

  arpNote(track, notes, memory, { project, absolute }) {
    if (memory.arpToken !== this.chordToken) {
      memory.arpToken = this.chordToken;
      memory.arpIndex = 0;
    }
    const index = memory.arpIndex++;
    const count = notes.length;
    if (track.order === "random") {
      return notes[Math.floor(chance(project.seed, track.id, absolute, "a") * count)];
    }
    if (track.order === "down") return notes[count - 1 - (index % count)];
    if (track.order === "updown" && count > 1) {
      const turn = index % (count * 2 - 2);
      return notes[turn < count ? turn : count * 2 - 2 - turn];
    }
    return notes[index % count];
  }

  bassNote(lane, { chord, next, key }, low, high) {
    const root = lowestInRange(chord.rootPc, low, high);
    const scale = scaleOf(key.mode).map((interval) => mod(key.root + interval, 12));
    if (lane === "lead") {
      if (!next || next.rootPc === chord.rootPc) {
        return foldIntoRange(root + chord.intervals[2], low, high);
      }
      // Step into the next root from inside the key, from below when there is room.
      const target = lowestInRange(next.rootPc, low, high);
      const steps = [-1, -2, 2, 1].map((offset) => target + offset);
      const inside = steps.filter((note) => note >= low && note <= high);
      return inside.find((note) => scale.includes(mod(note, 12))) ?? inside[0];
    }
    const interval = {
      d1: 0,
      d3: chord.intervals[1],
      d5: chord.intervals[2],
      d7:
        chord.intervals[3] >= 9 && chord.intervals[3] < 12
          ? chord.intervals[3]
          : scale.includes(mod(chord.rootPc + 10, 12))
            ? 10
            : 11,
      d8: 12,
    }[lane];
    return foldIntoRange(root + interval, low, high);
  }

  melodyNote(track, lane, { chord, key, strong }, low, high) {
    const scale = scaleOf(key.mode);
    const degree = Number(lane.slice(1)) - 1;
    let from = 0;
    if (track.follow === "chord") {
      const offset = mod(chord.rootPc - key.root, 12);
      from = scale.indexOf(offset);
      if (from === -1) from = Math.max(0, scale.findIndex((s) => s > offset) - 1);
    }
    const base = centredRoot(key.root + scale[from], low, high);
    const interval =
      scale[(from + degree) % 7] +
      12 * Math.floor((from + degree) / 7) -
      scale[from];
    const note = foldIntoRange(base + interval, low, high);
    if (chord.pcs.includes(mod(note, 12))) return note;

    // Land on the chord where it counts, and never rub against a borrowed note.
    const inKey = (pc) => scale.includes(mod(pc - key.root, 12));
    const clashes = chord.pcs.some(
      (pc) => !inKey(pc) && [1, 11].includes(mod(note - pc, 12)),
    );
    return strong || clashes ? nearestTone(note, chord.pcs, low, high) : note;
  }

  drumHits(track, pattern, at, moment, memory, passes) {
    const { project, meter, section, step, total, stepInBar, strong, absolute } = moment;
    const hits = [];
    const add = (lane, level) => hits.push({ lane, level, info: {}, length: 1 });

    if (stepInBar === 0 && memory.filled) {
      add("crash", 3);
      memory.filled = false;
    }

    // A fill into the next section, or for as long as the Fill button is held.
    // Patterns with fill steps of their own look after themselves.
    const lastGroup = meter.groups[meter.groups.length - 1];
    const own = Object.values(pattern.notes).some(({ when }) => when === "fill");
    if (
      track.fills &&
      !own &&
      (this.fill ||
        (moment.closing && section.bars >= 2 && step >= total - lastGroup))
    ) {
      const from = meter.stepsPerBar - lastGroup;
      const progress =
        stepInBar >= from ? (stepInBar - from) / lastGroup : (stepInBar % 4) / 8;
      memory.filled = true;
      if (progress === 0) add("kick", 2);
      if (chance(project.seed, track.id, absolute, "f") < 0.85) {
        add(progress < 0.5 ? "snare" : "tom", progress < 0.4 ? 1 : progress < 0.75 ? 2 : 3);
      }
      return hits;
    }

    const wander = track.wander / 100;
    for (const { id } of LANES.drums) {
      const level = pattern.lanes[id][at];
      const roll = wander > 0 ? chance(project.seed, track.id, absolute, id) : 1;
      if (level) {
        const info = infoOf(pattern, id, at);
        if (!passes(id, info)) continue;
        if (!strong && !info.silent && roll < wander * 0.3) continue;
        hits.push({ lane: id, level, info, length: lengthOf(pattern, id, at) });
      } else if (["snare", "kick", "hat", "perc"].includes(id)) {
        if (stepInBar > 0 && roll < wander * 0.05) add(id, 1);
      }
    }
    return hits;
  }
}
