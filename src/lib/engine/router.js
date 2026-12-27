// Sends messages where they belong: a MIDI port or Celeste's own sound.

import { AudioEngine } from "./audio.js";
import { controlBytes } from "./control.js";
import { isInternal } from "./params.js";
import { MidiQueue } from "./timing.js";

export class Router {
  /** getTiming(deviceName) returns { ms, heard: "direct" or "input" }. */
  constructor(getProject, getBuffer, getTiming) {
    this.getProject = getProject;
    this.getTiming = getTiming;
    this.outputs = new Map();
    this.offsets = new Map();
    this.audio = new AudioEngine(getBuffer);
    this.queue = new MidiQueue((output, bytes, time) => this.send(output, bytes, time));
    /** How long after the beat the latest device still has messages to come, in ms. */
    this.tail = 0;
  }

  /** How far from the beat to cue a device so that it is heard on the beat, in ms. */
  offsetFor(output) {
    const { ms, heard } = this.getTiming(output.name);
    return heard === "input" ? ms - this.audio.latency - this.audio.inputLatency : ms;
  }

  /**
   * Runs before anything is scheduled. Returns how long before it is heard the
   * slowest thing in the project needs its cue, in ms.
   */
  prepare(now) {
    this.audio.clock?.watch(now);
    const { tracks, clockOutput } = this.getProject();
    const outside = tracks.filter(({ outputId }) => !isInternal(outputId));
    const used = new Set(outside.map((track) => this.find(track.outputId, track.outputName)));
    used.add(this.find(clockOutput, clockOutput));
    used.delete(null);
    this.offsets = new Map([...used].map((output) => [output, this.offsetFor(output)]));

    const offsets = [...this.offsets.values()];
    this.tail = Math.max(0, ...offsets);
    const builtIn = outside.length < tracks.length ? this.audio.latency : 0;
    return Math.max(builtIn, ...offsets.map((offset) => -offset));
  }

  /** time: when the message should be heard. */
  line(output, bytes, kind, time, key) {
    if (!output) return;
    const offset = this.offsets.get(output) ?? this.offsetFor(output);
    this.queue.add({ output, bytes, kind, key, time: time + offset });
  }

  flush(until) {
    this.queue.flush(until);
  }

  /** Outputs keep their id between visits, but fall back to the name if not. */
  find(id, name) {
    if (!id) return null;
    const exact = this.outputs.get(id);
    if (exact) return exact;
    if (!name) return null;
    return [...this.outputs.values()].find((output) => output.name === name) ?? null;
  }

  send(output, bytes, time) {
    try {
      output?.send(bytes, time); // in case someone trips over a cable
    } catch (error) {
      console.warn("MIDI message not sent:", error);
    }
  }

  play(message, time) {
    const { track, kind, note } = message;
    if (track.internal) {
      this.audio.play(message, time);
      return;
    }
    const output = this.find(track.outputId, track.outputName);
    const channel = track.channel - 1;
    const key = `${track.scope}|${note}`;
    if (kind === "on") this.line(output, [0x90 | channel, note, message.velocity], kind, time, key);
    else if (kind === "off") this.line(output, [0x80 | channel, note, 0], kind, time, key);
    else if (kind === "param") this.line(output, controlBytes(message, channel), kind, time);
  }

  clock(byte, time) {
    const { clockOutput } = this.getProject();
    this.line(this.find(clockOutput, clockOutput), [byte], "clock", time);
  }

  /** Returns a promise if the sound card needs a moment first, which is rare. */
  start() {
    this.audio.wake();
    this.audio.playing = true;
    const { clock } = this.audio;
    clock?.watch();
    const heard =
      this.audio.plugged.size > 0 ||
      this.getProject().tracks.some(({ outputId }) => isInternal(outputId));
    return heard && clock && !clock.settled ? this.audio.settle() : null;
  }

  /** Let go of everything. releases: the note-offs still owed. */
  stop(releases, clockByte, now) {
    this.queue.stop(now);
    for (const { track, note } of releases) {
      const output = track.internal ? null : this.find(track.outputId, track.outputName);
      if (output) this.queue.last(output, [0x80 | (track.channel - 1), note, 0], now);
    }
    const { clockOutput } = this.getProject();
    const clocked = this.find(clockOutput, clockOutput);
    if (clocked) this.queue.last(clocked, [clockByte], now);
    this.audio.release();
  }

  /** All sound off and all notes off, everywhere. */
  silence() {
    this.audio.silence();
    for (const output of this.outputs.values()) {
      for (let channel = 0; channel < 16; channel++) {
        this.send(output, [0xb0 | channel, 120, 0]);
        this.send(output, [0xb0 | channel, 123, 0]);
        // Pitch bend back to the middle.
        this.send(output, [0xe0 | channel, 0, 64]);
      }
    }
  }
}
