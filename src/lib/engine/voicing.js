// Places a chord inside a range.
// The range is a hard limit: we only ever choose from chord tones that are
// already inside it, so nothing can stack its way out of the top.

import { lowestInRange, mod, normalizeRange } from "./theory.js";

export const RANGES = {
  sub: { name: "Sub Bass", low: 24, high: 43 },
  bass: { name: "Bass", low: 36, high: 55 },
  "mid-low": { name: "Mid - Low", low: 48, high: 67 },
  "mid-high": { name: "Mid - High", low: 60, high: 79 },
  treble: { name: "Treble", low: 72, high: 96 },
  wide: { name: "Wide", low: 36, high: 84 },
};

export function rangeId(low, high) {
  return (
    Object.keys(RANGES).find(
      (id) => RANGES[id].low === low && RANGES[id].high === high,
    ) ?? "custom"
  );
}

const MAX_SEARCH = 3000;

export function tonesInRange(pcs, low, high) {
  const wanted = new Set(pcs.map((pc) => mod(pc, 12)));
  const notes = [];
  for (let note = low; note <= high; note++) {
    if (wanted.has(note % 12)) notes.push(note);
  }
  return notes;
}

function countCombinations(n, k) {
  let total = 1;
  for (let i = 1; i <= k; i++) {
    total = (total * (n - k + i)) / i;
    if (total > MAX_SEARCH) return Infinity;
  }
  return total;
}

function* combinations(notes, size, start = 0, chosen = []) {
  if (chosen.length === size) {
    yield chosen;
    return;
  }
  for (let i = start; i <= notes.length - (size - chosen.length); i++) {
    yield* combinations(notes, size, i + 1, [...chosen, notes[i]]);
  }
}

/** For big voicings: every evenly spaced window through the available tones. */
function* windows(notes, size) {
  for (let from = 0; from + size <= notes.length; from++) {
    for (let to = from + size - 1; to < notes.length; to++) {
      yield Array.from(
        { length: size },
        (_, i) => notes[from + Math.round((i * (to - from)) / (size - 1))],
      );
    }
  }
}

const nearest = (note, others) =>
  others.reduce((best, other) => Math.min(best, Math.abs(other - note)), 99);

function scoreVoicing(notes, context) {
  const { pcs, targetSpan, centre, previous } = context;
  const present = notes.map((note) => note % 12);
  let score = 0;

  // Root, third, fifth, seventh, ninth: how much we would miss each one.
  const importance = [6, 9, 2, 7, 5];
  pcs.forEach((pc, i) => {
    if (!present.includes(pc)) score += importance[i] ?? 4;
  });
  if (present.filter((pc) => pc === pcs[1]).length > 1) score += 0.6;
  if (present[0] !== pcs[0]) score += previous?.length ? 0.3 : 1.2;

  const span = notes[notes.length - 1] - notes[0];
  score += Math.abs(span - targetSpan) * (previous?.length ? 0.35 : 0.55);

  const average = span / Math.max(1, notes.length - 1);
  for (let i = 1; i < notes.length; i++) {
    const gap = notes[i] - notes[i - 1];
    score += Math.max(0, gap - average - 3) * 0.2;
    // Close intervals turn to mud down low.
    if (notes[i - 1] < 48 && gap < 5) score += (5 - gap) * 1.4;
  }

  const middle = notes.reduce((sum, note) => sum + note, 0) / notes.length;
  score += Math.abs(middle - centre) * (previous?.length ? 0.12 : 0.3);

  if (previous?.length) {
    const forward = notes.reduce((sum, note) => sum + nearest(note, previous), 0);
    const back = previous.reduce((sum, note) => sum + nearest(note, notes), 0);
    score += (forward / notes.length + back / previous.length) * 0.9;
    // Every voice sliding the same way sounds like one finger on a pitch wheel.
    if (notes.length === previous.length && notes.length > 2) {
      const moves = notes.map((note, i) => Math.sign(note - previous[i]));
      if (moves[0] !== 0 && moves.every((move) => move === moves[0])) score += 1;
    }
  }
  return score;
}

/**
 * pcs: chord tones with the root first. spread: 0 to 100.
 * previous: the last voicing this track played, for smooth voice leading.
 */
export function voiceChord({
  pcs,
  voices,
  low,
  high,
  spread = 20,
  previous = null,
}) {
  const [bottom, top] = normalizeRange(low, high);
  if (voices <= 1) return [lowestInRange(pcs[0], bottom, top)];

  const available = tonesInRange(pcs, bottom, top);
  const size = Math.min(voices, available.length);
  if (size === available.length) return available;
  if (size <= 1) return [lowestInRange(pcs[0], bottom, top)];

  let tightest = Infinity;
  for (let i = 0; i + size <= available.length; i++) {
    tightest = Math.min(tightest, available[i + size - 1] - available[i]);
  }
  const widest = available[available.length - 1] - available[0];
  const context = {
    pcs,
    previous,
    centre: (bottom + top) / 2,
    targetSpan: tightest + (widest - tightest) * (Number(spread) / 100),
  };

  const options =
    countCombinations(available.length, size) <= MAX_SEARCH
      ? combinations(available, size)
      : windows(available, size);

  let best = null;
  let bestScore = Infinity;
  for (const option of options) {
    const score = scoreVoicing(option, context);
    if (score < bestScore) {
      best = option;
      bestScore = score;
    }
  }
  return best;
}
