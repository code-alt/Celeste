// Sends messages where they belong: a MIDI port or Celeste's own sound.

import { AudioEngine } from "./audio.js";
import { controlBytes } from "./control.js";

export class Router {
  constructor(getProject, getBuffer) {
    this.getProject = getProject;
    this.outputs = new Map();
    this.audio = new AudioEngine(getBuffer);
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
    if (!output) return;
    const channel = track.channel - 1;
    if (kind === "on") this.send(output, [0x90 | channel, note, message.velocity], time);
    else if (kind === "off") this.send(output, [0x80 | channel, note, 0], time);
    else if (kind === "param") this.send(output, controlBytes(message, channel), time);
  }

  clock(byte, time) {
    const { clockOutput } = this.getProject();
    if (!clockOutput) return;
    this.send(this.find(clockOutput, clockOutput), [byte], time);
  }

  start() {
    this.audio.wake();
    this.audio.playing = true;
  }

  stop() {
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
