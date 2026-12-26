// Turns a parameter message into MIDI bytes. channel counts from 0.

export function controlBytes({ param, value }, channel) {
  if (param === "pressure") return [0xd0 | channel, value];
  if (param === "bend") {
    const bend = Math.min(16383, Math.round(8192 + (value / 100) * 8192));
    return [0xe0 | channel, bend & 127, bend >> 7];
  }
  return [0xb0 | channel, Number(param.slice(3)), value];
}
