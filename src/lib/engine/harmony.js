// Writes chord progressions.
// Conventionalism decides how closely chords follow the usual routes.
// Complexity decides how rich each chord is and how much it borrows.

import { chance, createRng, pick, pickWeighted } from "./random.js";
import { clamp, diatonicChord, mod, scaleOf } from "./theory.js";

// Where each degree likes to go next, as [degree, weight].
const ROUTES = [
  [[3, 4], [4, 3], [5, 4], [1, 2], [2, 1]],
  [[4, 5], [3, 1], [6, 1], [0, 1]],
  [[5, 4], [3, 3], [1, 1]],
  [[4, 4], [0, 3], [1, 2], [5, 1]],
  [[0, 5], [5, 3], [3, 2]],
  [[3, 4], [1, 3], [4, 2], [2, 1]],
  [[0, 4], [2, 2], [5, 1]],
];

const FAMILIAR = {
  bright: [
    [0, 3, 4, 0],
    [0, 4, 5, 3],
    [5, 3, 0, 4],
    [0, 5, 3, 4],
    [0, 3, 5, 4],
    [3, 0, 4, 5],
    [0, 2, 3, 4],
  ],
  dark: [
    [0, 5, 2, 6],
    [0, 3, 5, 4],
    [0, 6, 5, 6],
    [0, 3, 0, 4],
    [5, 6, 0, 0],
    [0, 2, 6, 3],
    [0, 5, 3, 4],
  ],
};

const BORROWED = {
  bright: [
    { root: 5, type: "min", rich: "m6" },
    { root: 8, type: "maj", rich: "maj7" },
    { root: 10, type: "maj", rich: "9" },
    { root: 3, type: "maj", rich: "maj7" },
    { root: 2, type: "maj", rich: "7" },
  ],
  dark: [
    { root: 5, type: "maj", rich: "9" },
    { root: 7, type: "maj", rich: "7" },
    { root: 1, type: "maj", rich: "maj7" },
    { root: 9, type: "dim", rich: "m7b5" },
  ],
};

const isBright = (mode) => ["major", "lydian", "mixolydian"].includes(mode);
const ramp = (value, from, to) => clamp((value - from) / (to - from), 0, 1);

function chooseLevel(rng, complexity) {
  if (rng() < ramp(complexity, 65, 100)) return 2;
  if (rng() < ramp(complexity, 15, 55)) return 1;
  return 0;
}

function decorate(rng, chord, complexity) {
  // The space between plain triads and full sevenths: suspensions and added ninths.
  const colour = ramp(complexity, 10, 40) * (1 - ramp(complexity, 70, 100)) * 0.35;
  if (rng() >= colour) return chord;
  if (chord.type === "maj") {
    return { ...chord, type: pick(rng, ["add9", "sus2", "sus4", "add9"]) };
  }
  if (chord.type === "min") return { ...chord, type: "madd9" };
  if (chord.type === "7") return { ...chord, type: "7sus4" };
  return chord;
}

/**
 * Returns `count` chords as { root, type }, root relative to the tonic.
 * `fixed` is a sparse array of chords to keep in place.
 */
export function writeProgression({
  mode = "major",
  count = 4,
  complexity = 10,
  conventionalism = 90,
  seed = 1,
  fixed = [],
}) {
  const rng = createRng(seed);
  const scale = scaleOf(mode);
  const bright = isBright(mode);
  const strict = clamp(conventionalism / 100, 0, 1);
  const familiar =
    rng() < ramp(conventionalism, 55, 90)
      ? pick(rng, bright ? FAMILIAR.bright : FAMILIAR.dark)
      : null;

  const degrees = [];
  for (let i = 0; i < count; i++) {
    if (fixed[i] && scale.includes(fixed[i].root)) {
      degrees.push(scale.indexOf(fixed[i].root));
      continue;
    }
    if (familiar) {
      degrees.push(familiar[i % familiar.length]);
      continue;
    }
    if (i === 0) {
      degrees.push(rng() < 0.35 + strict * 0.6 ? 0 : pick(rng, [5, 3, 1, 2]));
      continue;
    }
    const from = degrees[i - 1];
    const usual = new Map(ROUTES[from]);
    degrees.push(
      pickWeighted(
        rng,
        Array.from({ length: 7 }, (_, degree) => {
          let weight =
            (usual.get(degree) ?? 0) * strict + (1 - strict) * 1.4 + 0.02;
          if (degree === from) weight *= 0.05;
          if (diatonicChord(mode, degree).type === "dim") weight *= 0.2;
          // Leave the loop somewhere to go when it comes back around.
          if (i === count - 1 && degree === degrees[0]) weight *= 0.2;
          return [degree, weight];
        }),
      ),
    );
  }

  const chords = degrees.map((degree) =>
    decorate(
      rng,
      diatonicChord(mode, degree, chooseLevel(rng, complexity)),
      complexity,
    ),
  );

  const adventure = (1 - strict) * (0.25 + (complexity / 100) * 0.75);
  for (let i = 1; i < count; i++) {
    if (fixed[i]) continue;
    const roll = rng();
    if (roll < adventure * 0.35) {
      const choice = pick(rng, bright ? BORROWED.bright : BORROWED.dark);
      chords[i] = {
        root: choice.root,
        type: complexity >= 35 ? choice.rich : choice.type,
      };
    } else if (roll < adventure * 0.6 && complexity >= 25) {
      // Secondary dominant: lean into whatever comes next.
      const target = fixed[i + 1] ?? chords[(i + 1) % count];
      chords[i] = {
        root: mod(target.root + 7, 12),
        type: complexity >= 75 ? "9" : "7",
      };
    }
  }

  return chords.map((chord, i) =>
    fixed[i] ? { root: fixed[i].root, type: fixed[i].type } : chord,
  );
}

/** Semitones to modulate by before the next pass, or 0 to stay put. */
export function chooseModulation({ complexity, conventionalism, seed }) {
  const likelihood =
    ramp(complexity, 35, 90) * (1 - ramp(conventionalism, 10, 80)) * 0.9;
  if (chance(seed, "modulate") >= likelihood) return 0;
  return pickWeighted(createRng(Math.floor(chance(seed, "target") * 1e9)), [
    [7, 4],
    [5, 3],
    [2, 2],
    [9, 1.5],
    [3, 1.5],
  ]);
}
