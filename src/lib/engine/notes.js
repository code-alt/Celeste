// Notes inside a pattern. A lane holds how hard each step hits; anything else
// about a note lives in pattern.notes under "lane:step":
//   length  steps it lasts           when    condition id
//   chance  0 to 99, 100 if absent   roll    2 to 8 hits instead of one
//   ramp    -100 to 100, roll shape  nudge   -50 to 50, percent of a step
//   silent  locks only, no note      locks   { parameter id: value }

import { clamp } from "./theory.js";

export const noteKey = (lane, step) => `${lane}:${step}`;

/** Bass and melody play one note at a time, whichever lane it is in. */
export const isMono = (pattern) => "d1" in pattern.lanes;

const rivals = (pattern, lane) =>
  isMono(pattern) ? Object.keys(pattern.lanes) : [lane];

export const infoOf = (pattern, lane, step) => pattern.notes[noteKey(lane, step)] ?? {};
export const lengthOf = (pattern, lane, step) => infoOf(pattern, lane, step).length ?? 1;

/** Drop anything that is just the default, so patterns stay small. */
function tidy(info) {
  const out = {};
  if (info.length > 1) out.length = info.length;
  if (info.when) out.when = info.when;
  if (info.chance !== undefined && info.chance < 100) out.chance = info.chance;
  if (info.roll > 1) out.roll = info.roll;
  if (info.roll > 1 && info.ramp) out.ramp = info.ramp;
  if (info.nudge) out.nudge = info.nudge;
  if (info.silent) out.silent = true;
  if (info.locks && Object.keys(info.locks).length) out.locks = { ...info.locks };
  return out;
}

export function setInfo(pattern, lane, step, info) {
  const clean = tidy(info);
  if (Object.keys(clean).length) pattern.notes[noteKey(lane, step)] = clean;
  else delete pattern.notes[noteKey(lane, step)];
}

export function removeNote(pattern, lane, step) {
  pattern.lanes[lane][step] = 0;
  delete pattern.notes[noteKey(lane, step)];
}

/** The note sounding at a step, even if it started earlier. */
export function noteAt(pattern, lane, step) {
  for (let from = step; from >= 0; from--) {
    if (!pattern.lanes[lane][from]) continue;
    const length = lengthOf(pattern, lane, from);
    return from + length > step ? { lane, step: from, length } : null;
  }
  return null;
}

/**
 * Put a note down. Notes it lands on make way: anything starting underneath it
 * goes, and anything running into it is cut short.
 */
export function placeNote(pattern, lane, step, { level = 2, ...info } = {}) {
  const steps = pattern.lanes[lane].length;
  const length = clamp(Math.round(info.length ?? 1), 1, steps - step);
  for (const id of rivals(pattern, lane)) {
    for (let at = 0; at < step + length; at++) {
      if (!pattern.lanes[id][at]) continue;
      if (at >= step) removeNote(pattern, id, at);
      else if (at + lengthOf(pattern, id, at) > step) {
        setInfo(pattern, id, at, { ...infoOf(pattern, id, at), length: step - at });
      }
    }
  }
  pattern.lanes[lane][step] = level;
  setInfo(pattern, lane, step, { ...info, length });
}

export function listNotes(pattern) {
  return Object.entries(pattern.lanes).flatMap(([lane, levels], row) =>
    levels.flatMap((level, step) =>
      level
        ? [{ lane, row, step, level, info: infoOf(pattern, lane, step), length: lengthOf(pattern, lane, step) }]
        : [],
    ),
  );
}

/** Steps from a note to whatever comes after it: another note or the end. */
export function roomAt(pattern, lane, step) {
  const others = rivals(pattern, lane).map((id) => pattern.lanes[id]);
  let room = 1;
  while (
    step + room < pattern.lanes[lane].length &&
    !others.some((levels) => levels[step + room])
  ) {
    room++;
  }
  return room;
}

/** Let every note fill some of the gap before the next one, or its bar's end. */
export function fillGaps(pattern, stepsPerBar, amount = 1) {
  for (const lane of Object.keys(pattern.lanes)) {
    pattern.lanes[lane].forEach((level, step) => {
      if (!level) return;
      const gap = Math.min(roomAt(pattern, lane, step), stepsPerBar - (step % stepsPerBar));
      const length = Math.max(1, Math.ceil(gap * amount - 0.001));
      setInfo(pattern, lane, step, { ...infoOf(pattern, lane, step), length });
    });
  }
  return pattern;
}

/** Shorten anything that runs into the next note or off the end. */
export function settle(pattern) {
  for (const { lane, step, length, info } of listNotes(pattern)) {
    const room = roomAt(pattern, lane, step);
    if (room < length) setInfo(pattern, lane, step, { ...info, length: room });
  }
  return pattern;
}

export const cloneInfo = (info) => ({
  ...info,
  ...(info.locks ? { locks: { ...info.locks } } : {}),
});

export function clonePattern(pattern) {
  return {
    bars: pattern.bars,
    lanes: Object.fromEntries(
      Object.entries(pattern.lanes).map(([id, lane]) => [id, [...lane]]),
    ),
    notes: Object.fromEntries(
      Object.entries(pattern.notes).map(([key, info]) => [key, cloneInfo(info)]),
    ),
  };
}
