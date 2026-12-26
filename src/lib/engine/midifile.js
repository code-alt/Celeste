// Writes the whole song as a standard MIDI file, one track per part.

import { controlBytes } from "./control.js";
import { NoteLedger, routesFor } from "./ledger.js";
import { Performer } from "./performer.js";
import { MODES, mod } from "./theory.js";

const PPQ = 480;
const TICKS_PER_STEP = PPQ / 4;
// About five hours at 120 BPM. Only here so a mistake can't run forever.
const MAX_STEPS = 150000;

const ascii = (text) =>
  Array.from(new TextEncoder().encode(text)).slice(0, 127);
const uint32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const uint16 = (n) => [(n >>> 8) & 255, n & 255];

function variableLength(value) {
  const bytes = [value & 127];
  let rest = value >>> 7;
  while (rest > 0) {
    bytes.unshift((rest & 127) | 128);
    rest >>>= 7;
  }
  return bytes;
}

const meta = (type, data) => [0xff, type, ...variableLength(data.length), ...data];

function chunk(events, length) {
  const bytes = [];
  let last = 0;
  // Sorting is stable, so note-offs stay ahead of note-ons on the same tick.
  for (const { tick, data } of [...events].sort((a, b) => a.tick - b.tick)) {
    bytes.push(...variableLength(tick - last), ...data);
    last = tick;
  }
  bytes.push(...variableLength(Math.max(0, length - last)), ...meta(0x2f, []));
  const out = [...ascii("MTrk"), ...uint32(bytes.length)];
  for (const byte of bytes) out.push(byte);
  return out;
}

function keySignature({ root, mode }) {
  const major = mod(root - (MODES[mode]?.parent ?? 0), 12);
  const sharps = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][major];
  return meta(0x59, [sharps & 255, mode === "minor" ? 1 : 0]);
}

/** Play the project once, start to finish, and collect what happened. */
export function performOnce(project) {
  const copy = JSON.parse(JSON.stringify(project));
  const performer = new Performer(() => copy, { loop: "once" });
  const ledger = new NoteLedger();
  // Each track gets its own lane in the file, whatever it is plugged into.
  const routes = routesFor(copy, { separate: true });
  const messages = [];
  const markers = [];
  let steps = 0;
  for (; steps < MAX_STEPS; steps++) {
    const frame = performer.next();
    if (frame.ended) break;
    if (frame.sectionStart && frame.repeat === 0) {
      markers.push({ position: steps, name: copy.sections[frame.sectionIndex].name });
    }
    messages.push(...ledger.step(steps, frame.events, routes, performer.early));
  }
  messages.push(...ledger.releaseAll(steps));
  return { messages, markers, steps };
}

export function writeMidiFile(project) {
  const { messages, markers, steps } = performOnce(project);
  const toTick = (position) => Math.max(0, Math.round(position * TICKS_PER_STEP));
  const length = toTick(steps);
  const [beats, denominator] = project.timeSignature.split("/").map(Number);

  const conductor = [
    { tick: 0, data: meta(0x03, ascii(project.name)) },
    {
      tick: 0,
      data: meta(0x51, uint32(Math.round(60000000 / project.bpm)).slice(1)),
    },
    { tick: 0, data: meta(0x58, [beats, Math.log2(denominator), 24, 8]) },
    { tick: 0, data: keySignature(project.key) },
    ...markers.map(({ position, name }) => ({
      tick: toTick(position),
      data: meta(0x06, ascii(name)),
    })),
  ];

  const chunks = [chunk(conductor, length)];
  for (const track of project.tracks) {
    const channel = track.channel - 1;
    const events = [{ tick: 0, data: meta(0x03, ascii(track.name)) }];
    for (const message of messages) {
      if (message.track.id !== track.id) continue;
      const tick = toTick(message.position);
      if (message.kind === "on") {
        events.push({ tick, data: [0x90 | channel, message.note, message.velocity] });
      } else if (message.kind === "off") {
        events.push({ tick, data: [0x80 | channel, message.note, 0] });
      } else if (message.kind === "param" && !message.track.internal) {
        events.push({ tick, data: controlBytes(message, channel) });
      }
    }
    chunks.push(chunk(events, length));
  }

  return new Uint8Array([
    ...ascii("MThd"),
    ...uint32(6),
    ...uint16(1),
    ...uint16(chunks.length),
    ...uint16(PPQ),
    ...chunks.flat(),
  ]);
}
