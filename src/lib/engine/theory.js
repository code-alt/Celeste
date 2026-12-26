// Notes, scales and chords. Everything here is pure, no browser needed.

export const MODES = {
  major: { name: "Major", scale: [0, 2, 4, 5, 7, 9, 11], parent: 0 },
  minor: { name: "Minor", scale: [0, 2, 3, 5, 7, 8, 10], parent: 9 },
  dorian: { name: "Dorian", scale: [0, 2, 3, 5, 7, 9, 10], parent: 2 },
  phrygian: { name: "Phrygian", scale: [0, 1, 3, 5, 7, 8, 10], parent: 4 },
  lydian: { name: "Lydian", scale: [0, 2, 4, 6, 7, 9, 11], parent: 5 },
  mixolydian: { name: "Mixolydian", scale: [0, 2, 4, 5, 7, 9, 10], parent: 7 },
};

export const CHORD_TYPES = {
  maj: { label: "Major", suffix: "", intervals: [0, 4, 7] },
  min: { label: "Minor", suffix: "m", intervals: [0, 3, 7], minor: true },
  dim: { label: "Diminished", suffix: "°", intervals: [0, 3, 6], minor: true },
  aug: { label: "Augmented", suffix: "+", intervals: [0, 4, 8] },
  sus2: { label: "Sus 2", suffix: "sus2", intervals: [0, 2, 7] },
  sus4: { label: "Sus 4", suffix: "sus4", intervals: [0, 5, 7] },
  add9: { label: "Add 9", suffix: "add9", intervals: [0, 4, 7, 14] },
  madd9: {
    label: "Minor add 9",
    suffix: "m(add9)",
    intervals: [0, 3, 7, 14],
    minor: true,
  },
  6: { label: "6", suffix: "6", intervals: [0, 4, 7, 9] },
  m6: { label: "Minor 6", suffix: "m6", intervals: [0, 3, 7, 9], minor: true },
  maj7: { label: "Major 7", suffix: "maj7", intervals: [0, 4, 7, 11] },
  7: { label: "Dominant 7", suffix: "7", intervals: [0, 4, 7, 10] },
  min7: {
    label: "Minor 7",
    suffix: "m7",
    intervals: [0, 3, 7, 10],
    minor: true,
  },
  m7b5: {
    label: "Half-diminished",
    suffix: "m7b5",
    intervals: [0, 3, 6, 10],
    minor: true,
  },
  dim7: {
    label: "Diminished 7",
    suffix: "°7",
    intervals: [0, 3, 6, 9],
    minor: true,
  },
  "7sus4": { label: "7 sus 4", suffix: "7sus4", intervals: [0, 5, 7, 10] },
  maj9: { label: "Major 9", suffix: "maj9", intervals: [0, 4, 7, 11, 14] },
  9: { label: "Dominant 9", suffix: "9", intervals: [0, 4, 7, 10, 14] },
  min9: {
    label: "Minor 9",
    suffix: "m9",
    intervals: [0, 3, 7, 10, 14],
    minor: true,
  },
};

const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII"];
const NUMERAL_SUFFIX = { min: "", min7: "7", min9: "9", madd9: "add9", m6: "6", m7b5: "ø7" };

const MIXED = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const ROOT_LABELS = [
  "C",
  "C# / Db",
  "D",
  "D# / Eb",
  "E",
  "F",
  "F# / Gb",
  "G",
  "G# / Ab",
  "A",
  "A# / Bb",
  "B",
];

export const mod = (n, m) => ((n % m) + m) % m;
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const lerp = (a, b, t) => a + (b - a) * t;

export function scaleOf(mode) {
  return (MODES[mode] ?? MODES.major).scale;
}

/** Spell a pitch class the way the current key would. */
export function pitchName(pc, key = { root: 0, mode: "major" }) {
  const parent = mod(key.root - (MODES[key.mode] ?? MODES.major).parent, 12);
  const names =
    parent === 0 ? MIXED : [5, 10, 3, 8, 1].includes(parent) ? FLATS : SHARPS;
  return names[mod(pc, 12)];
}

/** middleC is the octave number MIDI note 60 gets. Kontakt and Ableton say 3. */
export function noteLabel(note, middleC = 4) {
  return `${MIXED[mod(note, 12)]}${Math.floor(note / 12) - 5 + middleC}`;
}

export function keyName(key) {
  return `${pitchName(key.root, key)} ${(MODES[key.mode] ?? MODES.major).name}`;
}

/** level: 0 triad, 1 seventh, 2 ninth. Returns { root, type }, root relative to the tonic. */
export function diatonicChord(mode, degree, level = 0) {
  const scale = scaleOf(mode);
  const d = mod(degree, 7);
  const at = (k) => scale[(d + k) % 7] + 12 * Math.floor((d + k) / 7) - scale[d];
  const third = at(2);
  const fifth = at(4);
  const seventh = at(6);
  const ninth = at(8);
  const triad =
    fifth === 6 ? "dim" : fifth === 8 ? "aug" : third === 4 ? "maj" : "min";
  let type = triad;

  if (level > 0) {
    type =
      triad === "maj"
        ? seventh === 11
          ? "maj7"
          : "7"
        : triad === "min"
          ? "min7"
          : triad === "dim"
            ? "m7b5"
            : "aug";
    // A flat ninth is a very specific taste, so those degrees stay sevenths.
    if (level > 1 && ninth === 14) {
      type = { maj7: "maj9", 7: "9", min7: "min9" }[type] ?? type;
    }
  }

  return { root: scale[d], type };
}

/** 0 triad, 1 seventh, 2 ninth. Used when moving a chord between modes. */
function chordLevel(type) {
  const { intervals } = CHORD_TYPES[type];
  return intervals.length >= 5 ? 2 : intervals.length === 4 ? 1 : 0;
}

/** Keep a chord's function when the mode changes; leave borrowed chords alone. */
export function remapChord(chord, fromMode, toMode) {
  const degree = scaleOf(fromMode).indexOf(chord.root);
  if (degree === -1) return { root: chord.root, type: chord.type };
  const level = chordLevel(chord.type);
  const home = diatonicChord(fromMode, degree, level);
  const moved = diatonicChord(toMode, degree, level);
  return {
    root: moved.root,
    type: home.type === chord.type ? moved.type : chord.type,
  };
}

export function romanNumeral(chord, mode) {
  const scale = scaleOf(mode);
  const info = CHORD_TYPES[chord.type] ?? CHORD_TYPES.maj;
  let degree = scale.indexOf(chord.root);
  let accidental = "";
  if (degree === -1) {
    if ([4, 6, 9, 11].includes(chord.root) && scale.includes(chord.root - 1)) {
      degree = scale.indexOf(chord.root - 1);
      accidental = "#";
    } else {
      degree = scale.indexOf(mod(chord.root + 1, 12));
      accidental = "b";
    }
  }
  const numeral = NUMERALS[degree] ?? "?";
  const suffix = NUMERAL_SUFFIX[chord.type] ?? info.suffix;
  return `${accidental}${info.minor ? numeral.toLowerCase() : numeral}${suffix}`;
}

/** Turn a stored chord into real pitches for a key. */
export function resolveChord(chord, key) {
  const info = CHORD_TYPES[chord.type] ?? CHORD_TYPES.maj;
  const rootPc = mod(key.root + chord.root, 12);
  return {
    rootPc,
    type: chord.type,
    intervals: info.intervals,
    pcs: info.intervals.map((interval) => mod(rootPc + interval, 12)),
    name: `${pitchName(rootPc, key)}${info.suffix}`,
    roman: romanNumeral(chord, key.mode),
  };
}

/** Eleven semitones is the narrowest range that still holds every pitch class. */
export const MIN_SPAN = 11;

export function normalizeRange(low, high) {
  const a = clamp(Math.round(Number(low) || 0), 0, 127 - MIN_SPAN);
  const b = clamp(Math.round(Number(high) || 0), a + MIN_SPAN, 127);
  return [a, b];
}

/** Move a note by octaves until it sits inside the range. */
export function foldIntoRange(note, low, high) {
  let result = note;
  while (result < low) result += 12;
  while (result > high) result -= 12;
  return result;
}

/** The lowest note of a pitch class that the range allows. */
export function lowestInRange(pc, low, high) {
  return foldIntoRange(low + mod(pc - low, 12), low, high);
}
