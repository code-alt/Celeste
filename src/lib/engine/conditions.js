// Rules that decide whether a step plays this time around.

const ordinal = (n) => ["", "1st", "2nd", "3rd"][n] ?? `${n}th`;

const CYCLES = [2, 3, 4, 6, 8].map((of) => [
  `Every ${of} loops`,
  Array.from({ length: of }, (_, i) => [
    `${i + 1}:${of}`,
    `${i + 1}:${of}, the ${ordinal(i + 1)} of ${of}`,
  ]),
]);

/** [group, [id, label][]][] in menu order. */
export const CONDITION_GROUPS = [
  [
    "Loops",
    [
      ["first", "First loop only"],
      ["notfirst", "Every loop but the first"],
      ["last", "Last loop before the next section"],
      ["notlast", "Every loop but the last"],
    ],
  ],
  ...CYCLES,
  [
    "Fills",
    [
      ["fill", "Only during a fill"],
      ["notfill", "Except during a fill"],
    ],
  ],
  [
    "Other steps",
    [
      ["pre", "If the last condition here passed"],
      ["notpre", "If the last condition here failed"],
      ["nei", "If the track above's last condition passed"],
      ["notnei", "If the track above's last condition failed"],
    ],
  ],
];

const LABELS = new Map(CONDITION_GROUPS.flatMap(([, items]) => items));
export const isCondition = (id) => LABELS.has(id);

const SHORT = {
  first: "1ST",
  notfirst: "!1ST",
  last: "LST",
  notlast: "!LST",
  fill: "FILL",
  notfill: "!FILL",
  pre: "PRE",
  notpre: "!PRE",
  nei: "NEI",
  notnei: "!NEI",
};
export const shortCondition = (id) => SHORT[id] ?? id;

/** loop counts from 0. previous and neighbour are the last results, or undefined. */
export function meets(when, { loop, last, fill, previous, neighbour }) {
  if (!when) return true;
  if (when.includes(":")) {
    const [nth, of] = when.split(":").map(Number);
    return loop % of === nth - 1;
  }
  switch (when) {
    case "first":
      return loop === 0;
    case "notfirst":
      return loop > 0;
    case "last":
      return last;
    case "notlast":
      return !last;
    case "fill":
      return fill;
    case "notfill":
      return !fill;
    case "pre":
      return Boolean(previous);
    case "notpre":
      return !previous;
    case "nei":
      return Boolean(neighbour);
    case "notnei":
      return !neighbour;
    default:
      return true;
  }
}
