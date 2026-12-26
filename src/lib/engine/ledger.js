// Keeps track of every sounding note, so each note-on gets exactly one note-off.
// Positions are in 16ths from the start of playback.

import { isInternal } from "./params.js";

// Chrome does not promise an order for messages that share a timestamp, so a
// note always lets go slightly before the same pitch starts again.
const GAP = 0.02;

export class NoteLedger {
  constructor() {
    this.active = new Map();
  }

  key(track, note) {
    return `${track.scope}|${note}`;
  }

  off(key, position, out) {
    const held = this.active.get(key);
    if (!held) return;
    this.active.delete(key);
    out.push({
      kind: "off",
      position: Math.max(held.from + GAP / 2, position),
      note: held.note,
      track: held.track,
    });
  }

  on(track, note, position, { velocity, length, lane, locks }, out) {
    const key = this.key(track, note);
    const held = this.active.get(key);
    if (held) {
      // A late note may still be on its way when an early one wants its key.
      position = Math.max(position, held.from + GAP * 1.5);
      this.off(key, Math.min(held.until, position - GAP), out);
    }
    this.active.set(key, { note, track, from: position, until: position + length });
    out.push({ kind: "on", position, note, velocity, lane, locks, track });
  }

  /**
   * Turn one step's events into ordered messages. `routes` comes from routesFor.
   * `early` is how far before its step a note may start: endings that close to
   * the next step wait, in case that note needs them sooner.
   */
  step(position, events, routes, early = 0) {
    const out = [];
    for (const event of events) {
      const at = position + (event.at ?? 0);
      const track = routes.get(event.trackId);

      if (event.type === "silence") {
        for (const [key, held] of [...this.active]) {
          if (held.track.id === event.trackId) this.off(key, at, out);
        }
        // Sound files playing to their end have already had their note-off.
        out.push({ kind: "cut", position: at, track: track ?? { id: event.trackId, internal: true } });
        continue;
      }
      if (!track) continue;

      if (event.type === "param") {
        const { param, value } = event;
        out.push({ kind: "param", position: at, param, value, track });
      } else if (event.type === "note") {
        this.on(track, event.note, at, event, out);
      } else if (event.type === "hold") {
        for (const held of this.active.values()) {
          if (held.track.id === track.id) held.until = at + event.length;
        }
      } else if (event.type === "chord") {
        const wanted = new Set(event.notes.map((note) => this.key(track, note)));
        for (const [key, held] of [...this.active]) {
          if (held.track.id !== track.id || wanted.has(key)) continue;
          this.off(key, Math.min(held.until, at - GAP), out);
        }
        for (const note of event.notes) {
          const held = this.active.get(this.key(track, note));
          if (event.tie && held?.track.id === track.id) held.until = at + event.length;
          else this.on(track, note, at, event, out);
        }
      }
    }

    // A note ending exactly on the next step waits, in case it gets tied over.
    for (const [key, held] of [...this.active]) {
      if (held.until < position + 1 - early) this.off(key, held.until, out);
    }
    return out.sort((a, b) => a.position - b.position || rank(a) - rank(b));
  }

  releaseAll(position) {
    const out = [];
    for (const key of [...this.active.keys()]) this.off(key, position, out);
    return out;
  }
}

const rank = (message) => ({ off: 0, cut: 0, param: 1, on: 2 })[message.kind];

/**
 * Where each track's notes go. Two tracks on one MIDI channel share its keys,
 * which is what `scope` is for. Tracks inside Celeste never collide.
 */
export function routesFor(project, { separate = false } = {}) {
  return new Map(
    project.tracks.map(({ id, role, outputId, outputName, channel }) => {
      const internal = isInternal(outputId);
      const scope = internal || separate ? id : `${outputId}|${channel}`;
      return [id, { id, role, outputId, outputName, channel, internal, scope }];
    }),
  );
}
