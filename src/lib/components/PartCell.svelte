<script>
  import { app } from "#lib/app.svelte.js";
  import { listNotes } from "#lib/engine/notes.js";
  import { LANES } from "#lib/engine/patterns.js";

  let { track, section } = $props();

  const slot = $derived(section.parts[track.id]);
  const held = $derived(track.role === "chords" && track.held);
  const selected = $derived(
    app.track?.id === track.id && app.section.id === section.id,
  );
  const quiet = $derived(
    track.mute || (!track.solo && app.project.tracks.some(({ solo }) => solo)),
  );
  const playing = $derived(app.frame?.sectionId === section.id && slot);

  /** A tiny picture of the pattern. */
  const marks = $derived.by(() => {
    if (!slot || held) return { marks: [], steps: 1, rows: 1 };
    const pattern = track.patterns[slot];
    const notes = listNotes(pattern).filter(({ info }) => !info.silent);
    const rows = [...new Set(notes.map(({ row }) => row))].sort((a, b) => a - b);
    return {
      steps: pattern.lanes[LANES[track.role][0].id].length,
      rows: Math.max(1, rows.length),
      marks: notes.map(({ row, step, length }) => ({ row: rows.indexOf(row), step, length })),
    };
  });

  function choose() {
    if (!slot) app.setPart(section.id, track.id, "A");
    app.select(section.id, track.id);
  }

  function clear(event) {
    event.preventDefault();
    app.setPart(section.id, track.id, null);
    app.select(section.id, track.id);
  }
</script>

<button
  type="button"
  class={[
    "flex h-9 min-w-0 items-center gap-1.5 rounded-md border px-2 transition-colors",
    selected
      ? "border-cyan-500 dark:border-cyan-400"
      : "border-transparent hover:border-slate-400 dark:hover:border-slate-500",
    slot ? "bg-slate-100 dark:bg-slate-800/70" : "bg-slate-50 dark:bg-slate-900/50",
    quiet && "opacity-40",
  ]}
  aria-pressed={selected}
  aria-label={`${track.name} in ${section.name}: ${slot ? `pattern ${slot}` : "off"}`}
  title={slot ? "Right-click to switch off" : "Click to switch on"}
  onclick={choose}
  oncontextmenu={clear}
  onkeydown={(event) => {
    if (event.key === "Delete" || event.key === "Backspace") clear(event);
  }}
>
  {#if slot}
    {#if !held}
      <span class="text-xs font-medium text-slate-900 dark:text-slate-100">{slot}</span>
    {/if}
    <svg
      viewBox={`0 0 ${marks.steps} ${marks.rows}`}
      preserveAspectRatio="none"
      class={["h-4 w-0 min-w-0 flex-1", !playing && "opacity-60"]}
      aria-hidden="true"
    >
      {#if held}
        <rect x="0" y="0.3" width="1" height="0.4" fill={track.colour} />
      {:else}
        {#each marks.marks as { row, step, length } (`${row}-${step}`)}
          <rect
            x={step}
            y={row + 0.1}
            width={length - 0.2}
            height="0.8"
            fill={track.colour}
          />
        {/each}
      {/if}
    </svg>
  {/if}
</button>
