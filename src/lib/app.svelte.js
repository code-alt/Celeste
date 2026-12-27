// The one object the interface talks to: the project, what is selected, what is
// playing right now, and everything you can do to them.

import { untrack } from "svelte";
import { LiveInputs } from "./engine/live.js";
import { writeMidiFile } from "./engine/midifile.js";
import {
  ENERGY_TO_CUTOFF,
  createRoute,
  defaultRoutes,
  defaultSound,
  isInternal,
} from "./engine/params.js";
import {
  PATTERN_BARS,
  SLOTS,
  emptyPattern,
  meterOf,
  resizePattern,
  varyPattern,
  writePattern,
} from "./engine/patterns.js";
import {
  BUILT_IN,
  COLOURS,
  ROLES,
  SAMPLES,
  blankProject,
  changeMode,
  changeTimeSignature,
  composeSong,
  createInput,
  createSection,
  createTrack,
  driftProject,
  fillPatterns,
  freeChannel,
  readProject,
  soundsIn,
  uid,
  writeChords,
} from "./engine/project.js";
import { randomSeed } from "./engine/random.js";
import { keyName, noteLabel } from "./engine/theory.js";
import { Router } from "./engine/router.js";
import { Sounds, rootFromName } from "./engine/sounds.js";
import { Transport } from "./engine/transport.js";

// A website shares one storage between everything on it, so these say whose they are.
// The project keeps the name from before the rename, so older work still opens.
const STORE = "celest-project";
const THEME = "celeste-theme";
const MIDDLE_C = "celeste-middle-c";
const MIXER = "celeste-show-mixer";
const TIMING = "celeste-timing";
// Set while the project in this browser is also in a file, or has never been touched.
const FILED = "celeste-filed";
const HISTORY = 100;
const UNNAMED = "Unnamed MIDI device";
// The song a first visit opens with.
const FIRST_SONG = 51;

const plain = (value) => $state.snapshot(value);

class App {
  project = $state(composeSong({ seed: FIRST_SONG }));
  trackId = $state("");
  sectionId = $state("");
  chordId = $state("");

  playing = $state(false);
  loop = $state("song");
  queuedId = $state("");
  frame = $state.raw(null);
  notes = $state.raw([]);

  outputs = $state.raw([]);
  midiProblem = $state("");
  notice = $state("");
  themeMode = $state("auto");
  middleC = $state(4);
  showMixer = $state(true);
  /** MIDI device name to { ms, heard }. It belongs to the room, not the project. */
  timing = $state({});
  fill = $state(false);
  /** A copied step: { level, info }. */
  clip = $state.raw(null);
  /** The route waiting for someone to move a MIDI knob. */
  learning = $state("");
  inputDevices = $state.raw([]);
  inputStatus = $state.raw({});
  canUndo = $state(false);
  canRedo = $state(false);
  /** What to do once someone decides whether to save the project it replaces. */
  replacing = $state.raw(null);

  meter = $derived(meterOf(this.project.timeSignature));
  track = $derived(
    this.project.tracks.find(({ id }) => id === this.trackId) ??
      this.project.tracks[0],
  );
  section = $derived(
    this.project.sections.find(({ id }) => id === this.sectionId) ??
      this.project.sections[0],
  );
  slot = $derived(this.track ? this.section.parts[this.track.id] : null);
  pattern = $derived(this.slot ? this.track.patterns[this.slot] : null);

  #frames = [];
  #lights = [];
  #lit = new Map();
  #saved = "";
  /** The project as it was last saved to a file, opened or made. */
  #filed = "";
  #undo = [];
  #redo = [];
  #saveTimer;
  #quiet = false;
  #midi = null;
  #painter;
  #startAt = 0;
  #holding = false;
  #knobs = new Map();
  /** Ticks over whenever a sound file finishes loading. */
  #heard = $state(0);

  constructor() {
    this.sounds = new Sounds(() => this.#heard++);
    this.router = new Router(
      () => this.project,
      (id) => this.sounds.buffer(id),
      (name) => this.timingOf(name || UNNAMED),
    );
    this.live = new LiveInputs(this.router.audio, () => {
      this.inputDevices = this.live.devices;
      this.inputStatus = Object.fromEntries(this.live.status);
    });
    this.transport = new Transport({
      getProject: () => this.project,
      router: this.router,
      onFrame: (frame, time, messages) => this.#receive(frame, time, messages),
      onEnd: () => this.#ended(),
      // Chords the song writes for itself are not something to undo.
      onChords: () => (this.#quiet = true),
      nextSeed: randomSeed,
    });
    this.transport.knobs = this.#knobs;
  }

  /** Runs once the page is up. Returns the clean-up. */
  mount() {
    this.themeMode = localStorage.getItem(THEME) ?? "auto";
    this.applyTheme();
    this.middleC = localStorage.getItem(MIDDLE_C) === "3" ? 3 : 4;
    this.showMixer = localStorage.getItem(MIXER) !== "no";
    this.timing = JSON.parse(localStorage.getItem(TIMING)) ?? {};
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => this.applyTheme();
    scheme.addEventListener("change", onScheme);

    let filed = true;
    try {
      const stored = localStorage.getItem(STORE);
      filed = !stored || localStorage.getItem(FILED) === "yes";
      if (stored) this.project = readProject(JSON.parse(stored));
    } catch (error) {
      console.warn("Could not load the last project:", error);
      this.notice = "Your last project could not be read, so this is a new one.";
    }
    this.#saved = JSON.stringify(plain(this.project));
    this.#filed = filed ? this.#saved : "";
    this.sounds.sweep(soundsIn(this.project).map(({ soundId }) => soundId));
    this.live.resume(plain(this.project.inputs));

    const stopWatching = $effect.root(() => {
      $effect(() => {
        const json = JSON.stringify(plain(this.project));
        untrack(() => this.#changed(json));
      });
      $effect(() => {
        this.transport.loop = this.loop;
      });
      $effect(() => this.router.audio.sync(this.#mix()));
      $effect(() => {
        this.sounds.prepare(soundsIn(this.project).map(({ soundId }) => soundId));
      });
      $effect(() => {
        const ids = new Set(this.project.inputs.map(({ id }) => id));
        untrack(() => this.live.keepOnly(ids));
      });
      $effect(() => this.#listen());
    });

    const flush = () => this.#commit();
    window.addEventListener("pagehide", flush);
    // Browsers keep sound off until the first click. Waking on any click gives the
    // sound card time to settle before Start.
    const wake = () => this.router.audio.wake();
    window.addEventListener("pointerdown", wake);
    this.#connectMidi();

    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pointerdown", wake);
      this.live.close();
      scheme.removeEventListener("change", onScheme);
      stopWatching();
      this.transport.destroy();
      cancelAnimationFrame(this.#painter);
      if (this.#midi) {
        this.#midi.onstatechange = null;
        for (const input of this.#midi.inputs.values()) input.onmidimessage = null;
      }
    };
  }

  // --- Playing ---------------------------------------------------------------

  toggle() {
    if (this.playing) this.stop();
    else this.play();
  }

  play(index = 0) {
    this.#clearView();
    this.playing = true;
    this.#startAt = index;
    const settling = this.router.start();
    if (settling) settling.then(() => this.#begin());
    else this.#begin();
  }

  #begin() {
    // Someone may have pressed Stop, or Stop and Start, while we waited.
    if (!this.playing || this.transport.playing) return;
    this.transport.start(this.#startAt);
    this.#paint();
  }

  stop() {
    if (this.transport.playing) this.transport.stop();
    else this.router.audio.release();
    this.#ended();
  }

  /** Start from a section, or line it up for the next bar if already playing. */
  launch(sectionId) {
    const index = this.project.sections.findIndex(({ id }) => id === sectionId);
    if (index === -1) return;
    if (!this.playing) {
      this.play(index);
      return;
    }
    if (!this.transport.playing) {
      this.#startAt = index;
      return;
    }
    this.queuedId = sectionId;
    this.transport.queue(index);
  }

  setFill(on) {
    this.fill = on;
    this.transport.fill = on;
  }

  cutOffAllVoices() {
    this.stop();
    this.router.silence();
  }

  #ended() {
    this.playing = false;
    cancelAnimationFrame(this.#painter);
    this.#clearView();
    document.title = "Celeste";
  }

  #clearView() {
    this.#frames = [];
    this.#lights = [];
    this.#lit.clear();
    this.frame = null;
    this.notes = [];
    this.queuedId = "";
  }

  #receive(frame, time, messages) {
    this.#frames.push({ frame, time });
    for (const { kind, note, track, time: at } of messages) {
      if ((kind !== "on" && kind !== "off") || ["drums", "sound"].includes(track.role)) continue;
      this.#lights.push({ at, on: kind === "on", note, id: track.id });
    }
    // Nothing repaints while hidden, so keep up from here instead.
    if (document.hidden) this.#catchUp();
  }

  #paint() {
    this.#painter = requestAnimationFrame(() => {
      if (!this.playing) return;
      this.#catchUp();
      this.#paint();
    });
  }

  /** Show whatever has actually been heard by now. */
  #catchUp() {
    const now = performance.now();
    let latest = null;
    while (this.#frames[0]?.time <= now) latest = this.#frames.shift().frame;
    if (latest) {
      this.frame = latest;
      if (latest.sectionId === this.queuedId && latest.stepInSection < this.meter.stepsPerBar) {
        this.queuedId = "";
      }
      document.title = `${latest.chord.name} · Celeste`;
    }

    const due = this.#lights.filter(({ at }) => at <= now);
    if (!due.length) return;
    this.#lights = this.#lights.filter(({ at }) => at > now);
    due.sort((a, b) => a.at - b.at);
    for (const { on, note, id } of due) {
      const key = `${id}|${note}`;
      if (on) this.#lit.set(key, { note, id });
      else this.#lit.delete(key);
    }
    this.notes = [...this.#lit.values()];
  }

  // --- Saving and undo -------------------------------------------------------

  /** One long drag is one thing to undo. Call hold when it starts... */
  hold() {
    this.#commit();
    this.#holding = true;
  }

  /** ...and letGo when it ends. */
  letGo() {
    if (!this.#holding) return;
    this.#holding = false;
    this.#commit();
  }

  #changed(json) {
    clearTimeout(this.#saveTimer);
    if (json === this.#saved || this.#holding) return;
    this.#saveTimer = setTimeout(() => this.#commit(), 350);
  }

  #commit() {
    clearTimeout(this.#saveTimer);
    const json = JSON.stringify(plain(this.project));
    if (json === this.#saved) return;
    if (!this.#quiet) {
      this.#undo.push(this.#saved);
      if (this.#undo.length > HISTORY) this.#undo.shift();
      this.#redo = [];
    } else if (this.#saved === this.#filed) {
      // Chords a song writes for itself are not changes anyone needs to save.
      this.#filed = json;
    }
    this.#quiet = false;
    this.#remember(json);
  }

  #remember(json) {
    this.#saved = json;
    this.canUndo = this.#undo.length > 0;
    this.canRedo = this.#redo.length > 0;
    try {
      localStorage.setItem(STORE, json);
      this.#markFiled();
    } catch {
      this.notice = "This browser is out of storage. Save your project to a file.";
    }
  }

  #markFiled() {
    if (this.#saved === this.#filed) localStorage.setItem(FILED, "yes");
    else localStorage.removeItem(FILED);
  }

  /** True when closing or replacing the project would leave changes in no file. */
  hasUnsavedChanges() {
    this.#commit();
    return this.#saved !== this.#filed;
  }

  undo() {
    if (this.#holding) return;
    this.#commit();
    this.#travel(this.#undo, this.#redo);
  }

  redo() {
    if (this.#holding) return;
    this.#commit();
    this.#travel(this.#redo, this.#undo);
  }

  #travel(from, to) {
    if (!from.length) return;
    to.push(this.#saved);
    const json = from.pop();
    this.project = JSON.parse(json);
    this.#remember(json);
  }

  // --- Projects and files ----------------------------------------------------

  /** Runs the action now, or after asking if there are changes to save first. */
  #replace(action) {
    if (this.hasUnsavedChanges()) this.replacing = action;
    else action();
  }

  open(project) {
    const restart = this.playing;
    if (restart) this.stop();
    this.#commit();
    this.project = project;
    this.#filed = JSON.stringify(plain(this.project));
    // Store it before it plays, or chords it writes at once would hide this from undo.
    this.#quiet = false;
    this.#commit();
    this.trackId = project.tracks[0]?.id ?? "";
    this.sectionId = project.sections[0].id;
    this.chordId = "";
    this.notice = "";
    if (restart) this.play();
  }

  /** The same rig includes the mixer and the clock, not just the tracks. */
  #keepRig(project) {
    const { inputs, effects, clockOutput } = plain(this.project);
    return Object.assign(project, { inputs, effects, clockOutput });
  }

  newSong({ keepTracks }) {
    this.#replace(() => {
      if (!keepTracks) this.open(composeSong());
      else {
        const tracks = this.project.tracks.length ? plain(this.project.tracks) : null;
        this.open(this.#keepRig(composeSong({ tracks })));
      }
    });
  }

  newDrift({ keepTracks }) {
    this.#replace(() => this.#drift(keepTracks));
  }

  #drift(keepTracks) {
    const tracks = keepTracks ? plain(this.project.tracks) : null;
    // Existing patterns follow the current time signature; drift is in 4/4.
    if (tracks) {
      const to = meterOf("4/4");
      for (const track of tracks) {
        for (const slot of SLOTS) {
          track.patterns[slot] = resizePattern(track.patterns[slot], this.meter, to);
        }
      }
    }
    const project = driftProject(tracks);
    this.open(keepTracks ? this.#keepRig(project) : project);
  }

  newBlank() {
    this.#replace(() => this.open(blankProject()));
  }

  #download(contents, type, extension) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const name = this.project.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Celeste";
    link.href = url;
    link.download = `${name}${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /** Sound files go along for the ride, so the file works on another computer. */
  async saveFile() {
    this.#commit();
    const project = plain(this.project);
    const json = this.#saved;
    const sounds = await this.sounds.pack(soundsIn(project).map(({ soundId }) => soundId));
    const contents = JSON.stringify(sounds.length ? { ...project, sounds } : project, null, 1);
    this.#download(contents, "application/json", ".celeste.json");
    this.#filed = json;
    this.#markFiled();
  }

  exportMidi() {
    this.#download(writeMidiFile(plain(this.project)), "audio/midi", ".mid");
  }

  async openFile(file) {
    if (!file) return;
    let raw, project;
    try {
      raw = JSON.parse(await file.text());
      project = readProject(raw);
    } catch {
      this.notice = `${file.name} is not a Celeste project.`;
      return;
    }
    this.#replace(async () => {
      const ids = await this.sounds.unpack(raw.sounds);
      for (const sound of soundsIn(project)) {
        sound.soundId = ids.get(sound.soundId) ?? sound.soundId;
      }
      this.open(project);
      this.live.resume(plain(project.inputs));
    });
  }

  /** Files dropped anywhere: a project opens, sounds become new tracks. */
  async dropFiles(files) {
    const project = files.find(({ name }) => name.endsWith(".json"));
    if (project) return this.openFile(project);
    for (const file of files) {
      const sound = await this.#read(file);
      if (!sound) continue;
      this.addTrack("sound");
      const { track } = this;
      track.name = sound.name.replace(/\.[^.]+$/, "").slice(0, 40);
      this.#useSound(track, sound);
    }
  }

  // --- Song settings ---------------------------------------------------------

  setTimeSignature(value) {
    changeTimeSignature(this.project, value);
  }

  setMode(mode) {
    changeMode(this.project, mode);
  }

  // --- Sections --------------------------------------------------------------

  select(sectionId, trackId = this.trackId) {
    if (sectionId !== this.section.id) this.chordId = "";
    this.sectionId = sectionId;
    this.trackId = trackId;
  }

  addSection() {
    const { sections } = this.project;
    const from = this.section;
    const section = createSection(`Section ${sections.length + 1}`, {
      bars: from.bars,
      rate: from.rate,
      energyFrom: from.energyTo,
      energyTo: from.energyTo,
      parts: { ...plain(from.parts) },
    });
    section.chords = writeChords(section, this.project, { reshape: true });
    sections.splice(sections.indexOf(from) + 1, 0, section);
    this.select(section.id);
  }

  duplicateSection() {
    const { sections } = this.project;
    const copy = plain(this.section);
    copy.id = uid();
    copy.name = `${copy.name} copy`;
    for (const chord of copy.chords) chord.id = uid();
    sections.splice(sections.indexOf(this.section) + 1, 0, copy);
    this.select(copy.id);
  }

  removeSection() {
    const { sections } = this.project;
    if (sections.length < 2) return;
    const index = sections.indexOf(this.section);
    sections.splice(index, 1);
    this.select(sections[Math.max(0, index - 1)].id);
  }

  moveSection(by) {
    const { sections } = this.project;
    const index = sections.indexOf(this.section);
    const target = index + by;
    if (target < 0 || target >= sections.length) return;
    const [section] = sections.splice(index, 1);
    sections.splice(target, 0, section);
    this.sectionId = section.id;
  }

  setPart(sectionId, trackId, slot) {
    const section = this.project.sections.find(({ id }) => id === sectionId);
    if (section) section.parts[trackId] = slot;
  }

  // --- Chords ----------------------------------------------------------------

  rewriteChords({ reshape = false } = {}) {
    const chords = writeChords(plain(this.section), plain(this.project), { reshape });
    const index = this.section.chords.findIndex(({ id }) => id === this.chordId);
    this.section.chords = chords;
    this.chordId = chords[index]?.id ?? "";
  }

  setRate(rate) {
    this.section.rate = rate;
    this.rewriteChords({ reshape: true });
  }

  addChord() {
    const { chords } = this.section;
    const last = chords[chords.length - 1];
    const chord = { ...plain(last), id: uid(), locked: false };
    chords.push(chord);
    this.chordId = chord.id;
  }

  removeChord(id) {
    const { chords } = this.section;
    if (chords.length < 2) return;
    const index = chords.findIndex((chord) => chord.id === id);
    chords.splice(index, 1);
    this.chordId = chords[Math.min(index, chords.length - 1)].id;
  }

  // --- Tracks and patterns ---------------------------------------------------

  addTrack(role) {
    const { tracks, sections } = this.project;
    const same = tracks.filter((track) => track.role === role).length;
    const used = new Set(tracks.map(({ colour }) => colour));
    const from = this.track?.outputId ?? BUILT_IN;
    const outputId = role === "sound" ? SAMPLES : from === SAMPLES ? BUILT_IN : from;
    const track = createTrack(role, this.meter, {
      name: same ? `${ROLES[role].name} ${same + 1}` : ROLES[role].name,
      colour: used.has(ROLES[role].colour)
        ? (COLOURS.find((colour) => !used.has(colour)) ?? ROLES[role].colour)
        : ROLES[role].colour,
      outputId,
      outputName: isInternal(outputId) ? "" : this.track.outputName,
    });
    if (role !== "drums") track.channel = freeChannel(this.project, outputId);
    track.patterns = fillPatterns(track, this.meter, randomSeed());
    for (const section of sections) section.parts[track.id] = "A";
    tracks.push(track);
    this.trackId = track.id;
  }

  duplicateTrack() {
    const { tracks, sections } = this.project;
    const copy = plain(this.track);
    copy.id = uid();
    copy.name = `${copy.name} copy`;
    for (const route of copy.routes) route.id = uid();
    if (copy.role !== "drums") {
      copy.channel = freeChannel(this.project, copy.outputId);
    }
    for (const section of sections) section.parts[copy.id] = section.parts[this.track.id];
    tracks.splice(tracks.indexOf(this.track) + 1, 0, copy);
    this.trackId = copy.id;
  }

  removeTrack() {
    const { tracks, sections } = this.project;
    const { id } = this.track;
    const index = tracks.indexOf(this.track);
    tracks.splice(index, 1);
    for (const section of sections) delete section.parts[id];
    this.trackId = tracks[Math.min(index, tracks.length - 1)]?.id ?? "";
  }

  setOutput(track, outputId) {
    const files = outputId === SAMPLES;
    if (files !== (track.outputId === SAMPLES) && track.role !== "drums") {
      // Your own sounds start out as recorded. The built-in synths want shaping.
      track.sound.cutoff = files ? 100 : defaultSound(track.role).cutoff;
    }
    if ((outputId === BUILT_IN) !== (track.outputId === BUILT_IN)) {
      const isDefault = ({ from, to, amount }) =>
        from === "energy" && to === "cutoff" && amount === ENERGY_TO_CUTOFF;
      track.routes = track.routes.filter((route) => !isDefault(route));
      if (outputId === BUILT_IN) track.routes.push(...defaultRoutes(track.role));
    }
    track.outputId = outputId;
    track.outputName = this.outputs.find(({ id }) => id === outputId)?.name ?? "";
    const clash = this.project.tracks.some(
      (other) =>
        other.id !== track.id &&
        other.outputId === outputId &&
        other.channel === track.channel,
    );
    if (clash && !isInternal(outputId) && track.role !== "drums") {
      track.channel = freeChannel(this.project, outputId, track.id);
    }
  }

  /** Other tracks sending to the same place, which would fight over notes. */
  sharing(track) {
    if (isInternal(track.outputId)) return [];
    return this.project.tracks.filter(
      (other) =>
        other.id !== track.id &&
        other.outputId === track.outputId &&
        other.channel === track.channel,
    );
  }

  generatePattern() {
    const { track, slot } = this;
    track.patterns[slot] = writePattern({
      role: track.role,
      meter: this.meter,
      bars: track.patterns[slot].bars,
      density: track.density / 100,
      feel: track.feel,
      gate: track.length / 100,
      seed: randomSeed(),
    });
  }

  varyPattern() {
    this.track.patterns[this.slot] = varyPattern({
      role: this.track.role,
      pattern: plain(this.pattern),
      meter: this.meter,
      seed: randomSeed(),
    });
  }

  clearPattern() {
    for (const lane of Object.values(this.pattern.lanes)) lane.fill(0);
    this.pattern.notes = {};
  }

  copyPattern(slot) {
    this.track.patterns[slot] = plain(this.pattern);
    this.setPart(this.section.id, this.track.id, slot);
  }

  setPatternBars(bars) {
    this.track.patterns[this.slot] = resizePattern(
      plain(this.pattern),
      this.meter,
      this.meter,
      bars,
    );
  }

  // --- Your own sounds -------------------------------------------------------

  /** Everything the mixer needs, as plain data. */
  #mix() {
    const { tracks, inputs, effects, bpm } = this.project;
    return plain({
      tracks: tracks.map(({ id, role, outputId, sound, samples, kit, play, solo }) => ({
        id,
        role,
        outputId,
        sound,
        samples,
        kit,
        play,
        solo,
      })),
      inputs,
      effects,
      stepSeconds: 15 / Math.min(300, Math.max(20, Number(bpm) || 120)),
    });
  }

  async #read(file) {
    try {
      const sound = await this.sounds.add(file.name, new Uint8Array(await file.arrayBuffer()));
      if (!sound.stored) {
        this.notice = `${file.name} could not be stored, so save your project to keep it.`;
      }
      return sound;
    } catch (error) {
      this.notice = error.message;
      return null;
    }
  }

  #useSound(track, { id, name, duration }) {
    const sample = { soundId: id, name, root: rootFromName(name, this.middleC) ?? 60 };
    if (track.role !== "sound") {
      track.samples.push(sample);
      return;
    }
    // Give a new sound enough bars to play through before it comes around again.
    if (!track.samples.length) {
      const bar = (this.meter.stepsPerBar * 15) / this.project.bpm;
      const bars = PATTERN_BARS.find((n) => n * bar >= duration * 0.95) ?? 8;
      for (const slot of SLOTS) {
        const pattern = emptyPattern("sound", this.meter, bars);
        pattern.lanes.hit[0] = 3;
        track.patterns[slot] = pattern;
      }
    }
    track.samples = [sample];
  }

  /** lane: which drum the file is for, on a drum track. */
  async addSounds(track, files, lane = null) {
    for (const file of files) {
      const sound = await this.#read(file);
      if (!sound) continue;
      if (lane) track.kit[lane] = { soundId: sound.id, name: sound.name, root: 60 };
      else this.#useSound(track, sound);
      if (lane || track.role === "sound") break;
    }
    if (track.samples.length || lane) this.preview(track, { lane: lane ?? undefined });
  }

  /** "ready", "loading" or "missing" */
  soundStatus(id) {
    void this.#heard;
    if (this.sounds.buffer(id)) return "ready";
    return this.sounds.missing.has(id) ? "missing" : "loading";
  }

  preview(track, options) {
    this.router.audio.wake();
    this.router.audio.sync(this.#mix());
    this.router.audio.preview(track.id, options);
  }

  // --- Live inputs -----------------------------------------------------------

  async addInput() {
    this.project.inputs.push(
      createInput({ name: `Input ${this.project.inputs.length + 1}` }),
    );
    await this.connectInput(this.project.inputs.at(-1));
  }

  removeInput(input) {
    this.project.inputs.splice(this.project.inputs.indexOf(input), 1);
  }

  async connectInput(input) {
    this.router.audio.wake();
    const deviceId = await this.live.open(plain(input));
    const device = this.inputDevices.find(({ id }) => id === deviceId);
    if (!device) return;
    // Picking the default device should not become something to undo.
    if (input.deviceId !== device.id || input.deviceName !== device.name) this.#quiet = true;
    input.deviceId = device.id;
    input.deviceName = device.name;
  }

  setInput(input, changes) {
    Object.assign(input, changes);
    return this.connectInput(input);
  }

  // --- Preferences -----------------------------------------------------------

  setShowMixer(on) {
    this.showMixer = on;
    localStorage.setItem(MIXER, on ? "yes" : "no");
  }

  /** Until told otherwise, a device is heard through a live input if one is on. */
  timingOf(name) {
    const listening = this.project.inputs.some(
      ({ id, mute }) => !mute && this.inputStatus[id] === "live",
    );
    return { ms: 0, heard: listening ? "input" : "direct", ...this.timing[name] };
  }

  setTiming(name, changes) {
    this.timing[name] = { ...this.timing[name], ...changes };
    localStorage.setItem(TIMING, JSON.stringify(this.timing));
  }

  setTheme(mode) {
    this.themeMode = mode;
    localStorage.setItem(THEME, mode);
    this.applyTheme();
  }

  applyTheme() {
    const dark =
      this.themeMode === "dark" ||
      (this.themeMode === "auto" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
    // The title bar of the installed app.
    document.querySelector("[name=theme-color]").content = dark ? "#000000" : "#ffffff";
  }

  setMiddleC(octave) {
    this.middleC = octave;
    localStorage.setItem(MIDDLE_C, String(octave));
  }

  label(note) {
    return noteLabel(note, this.middleC);
  }

  keyName(key) {
    return keyName(key);
  }

  // --- MIDI ------------------------------------------------------------------

  async #connectMidi() {
    if (!navigator.requestMIDIAccess) {
      this.midiProblem =
        "This browser has no Web MIDI, so only the built-in sound will play. Chrome, Edge and Firefox have it.";
      return;
    }
    try {
      this.#midi = await navigator.requestMIDIAccess();
      const update = () => {
        this.#listen();
        this.router.outputs = new Map(this.#midi.outputs);
        this.outputs = Array.from(this.#midi.outputs.values(), ({ id, name }) => ({
          id,
          name: name || UNNAMED,
        }));
      };
      update();
      this.#midi.onstatechange = update;
    } catch {
      this.midiProblem =
        "MIDI access was denied, so only the built-in sound will play. Check your browser permissions.";
    }
  }

  /** Follow MIDI knobs, but only while something is routed from one. */
  #listen() {
    const { tracks } = this.project;
    const wanted =
      Boolean(this.learning) ||
      tracks.some(({ routes }) => routes.some(({ from }) => from === "knob"));
    // A loopback port would feed our own messages straight back to us.
    const own = new Set(tracks.map(({ outputName }) => outputName).filter(Boolean));
    for (const input of this.#midi?.inputs.values() ?? []) {
      input.onmidimessage =
        wanted && !own.has(input.name) ? ({ data }) => this.#turn(data) : null;
    }
  }

  #turn([status, cc, value]) {
    if ((status & 0xf0) !== 0xb0) return;
    this.#knobs.set(cc, value / 127);
    if (!this.learning) return;
    for (const { routes } of this.project.tracks) {
      const route = routes.find(({ id }) => id === this.learning);
      if (route) route.cc = cc;
    }
    this.learning = "";
  }

  addRoute(track) {
    const internal = isInternal(track.outputId);
    track.routes.push(createRoute({ to: internal ? "cutoff" : "cc:74" }));
  }
}

export const app = new App();
