<script>
  // Every key from A0 to C8. Sounding notes light up in their track's colour,
  // and the bar underneath marks where the selected track is allowed to play.
  import { app } from "#lib/app.svelte.js";

  const FIRST = 21;
  const LAST = 108;
  const isBlack = (note) => [1, 3, 6, 8, 10].includes(note % 12);

  let whites = 0;
  const keys = Array.from({ length: LAST - FIRST + 1 }, (_, i) => {
    const note = FIRST + i;
    const black = isBlack(note);
    const x = black ? whites * 10 - 3 : whites++ * 10;
    return { note, black, x, width: black ? 6 : 10 };
  });
  const width = whites * 10;
  const ordered = [
    ...keys.filter(({ black }) => !black),
    ...keys.filter(({ black }) => black),
  ];

  const colours = $derived(
    new Map(app.project.tracks.map(({ id, colour }) => [id, colour])),
  );
  const lit = $derived(
    new Map(app.notes.map(({ note, id }) => [note, colours.get(id)])),
  );
  const range = $derived.by(() => {
    if (!app.track || ["drums", "sound"].includes(app.track.role)) return null;
    const edge = (note) => keys[Math.min(LAST, Math.max(FIRST, note)) - FIRST];
    const from = edge(app.track.low);
    const to = edge(app.track.high);
    return { x: from.x, width: to.x + to.width - from.x };
  });
</script>

<div class="mt-3">
  <svg
    viewBox={`0 0 ${width} 48`}
    preserveAspectRatio="none"
    class="block h-14 w-full"
    aria-hidden="true"
  >
    {#each ordered as key (key.note)}
      <rect
        x={key.x + 0.4}
        y="0"
        width={key.width - 0.8}
        height={key.black ? 24 : 40}
        data-note={lit.has(key.note) ? key.note : undefined}
        class={key.black
          ? "fill-slate-400 dark:fill-black"
          : "fill-slate-200 dark:fill-slate-800"}
        style:fill={lit.get(key.note)}
      />
    {/each}
    {#if range}
      <rect x={range.x} y="43" width={range.width} height="4" fill={app.track.colour} />
    {/if}
  </svg>
  <p class="mt-1 min-h-4 text-xs text-slate-600 dark:text-slate-400">
    {#if range}
      {app.track.name} stays between {app.label(app.track.low)} and {app.label(
        app.track.high,
      )}
    {/if}
  </p>
</div>
