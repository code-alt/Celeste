<script>
  // Your own sound files on a track. Drop them in or pick them.
  import { app } from "#lib/app.svelte.js";
  import { LANES } from "#lib/engine/patterns.js";
  import { SAMPLE_MODES } from "#lib/engine/project.js";
  import Row from "./Row.svelte";

  const track = $derived(app.track);
  const drums = $derived(track.role === "drums");
  const one = $derived(track.role === "sound");
  const roots = Array.from({ length: 97 }, (_, i) => 12 + i);

  let picker;
  let lane = null;
  let hover = $state(null);

  function choose(forLane = null) {
    lane = forLane;
    picker.click();
  }

  function drop(event, forLane = null) {
    event.preventDefault();
    event.stopPropagation();
    hover = null;
    app.addSounds(track, [...event.dataTransfer.files], forLane);
  }

  const warm = "outline-2 outline-dashed outline-cyan-600 dark:outline-cyan-400";
</script>

{#snippet play(options, sample)}
  <button
    type="button"
    class="btn h-7 w-7 flex-none px-0"
    aria-label={`Hear ${sample?.name ?? "the built-in sound"}`}
    title="Hear it"
    onclick={() => app.preview(track, options)}
  >
    <svg viewBox="0 0 10 10" class="h-2.5 w-2.5" aria-hidden="true">
      <path d="M1.5 0.5 9 5 1.5 9.5Z" fill="currentColor" />
    </svg>
  </button>
{/snippet}

{#snippet name(sample)}
  {@const status = app.soundStatus(sample.soundId)}
  <span
    class={[
      "min-w-0 flex-1 truncate text-sm",
      status === "missing"
        ? "text-amber-700 dark:text-amber-300"
        : "text-slate-900 dark:text-slate-100",
    ]}
    title={status === "missing"
      ? `${sample.name} is not on this computer. Add it again.`
      : sample.name}
  >
    {status === "missing" ? "Missing: " : ""}{sample.name}
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={["rounded-md", hover === "all" && warm]}
  ondragover={(event) => {
    event.preventDefault();
    if (!drums) hover = "all";
  }}
  ondragleave={() => (hover = null)}
  ondrop={(event) => drop(event)}
>
  {#if drums}
    {#each LANES.drums as { id, label } (id)}
      {@const sample = track.kit[id]}
      <div
        class={["flex min-h-9 items-center gap-1.5 rounded-md", hover === id && warm]}
        ondragover={(event) => {
          event.preventDefault();
          event.stopPropagation();
          hover = id;
        }}
        ondrop={(event) => drop(event, id)}
      >
        {@render play({ lane: id }, sample)}
        <span class="label w-16 flex-none">{label}</span>
        {#if sample}
          {@render name(sample)}
          <button
            type="button"
            class="btn h-7 w-7 px-0"
            aria-label={`Remove ${sample.name}`}
            title="Back to the built-in sound"
            onclick={() => delete track.kit[id]}>×</button
          >
        {:else}
          <button
            type="button"
            class="min-w-0 flex-1 truncate text-left text-sm text-slate-600 hover:text-cyan-700 dark:text-slate-400 dark:hover:text-cyan-300"
            onclick={() => choose(id)}>Built-in. Choose a file…</button
          >
        {/if}
      </div>
    {/each}
  {:else}
    {#each track.samples as sample, i (sample)}
      <div class="flex min-h-9 items-center gap-1.5">
        {@render play({ note: one ? 60 : sample.root }, sample)}
        {@render name(sample)}
        {#if !one}
          <select
            class="field h-8"
            aria-label={`Note ${sample.name} was recorded at`}
            title="The note it was recorded at"
            bind:value={sample.root}
          >
            {#each roots as note (note)}
              <option value={note}>{app.label(note)}</option>
            {/each}
          </select>
        {/if}
        <button
          type="button"
          class="btn h-7 w-7 flex-none px-0"
          aria-label={`Remove ${sample.name}`}
          title="Remove"
          onclick={() => track.samples.splice(i, 1)}>×</button
        >
      </div>
    {/each}
    <button type="button" class="btn w-full" onclick={() => choose()}>
      {one ? (track.samples.length ? "Replace file" : "Choose or drop a sound file") : "Add or drop sound files"}
    </button>
    {#if !one && track.samples.length}
      <p class="mt-1 text-xs text-slate-600 dark:text-slate-400">
        Set the note each file was recorded at. Every note uses the closest file.
      </p>
    {/if}
  {/if}
  <input
    bind:this={picker}
    type="file"
    accept="audio/*"
    multiple={!drums && !one}
    class="hidden"
    aria-label="Sound files"
    onchange={(event) => {
      app.addSounds(track, [...event.currentTarget.files], lane);
      event.currentTarget.value = "";
    }}
  />
</div>
{#if !drums}
  <Row label="Plays" for="sample-mode">
    <select id="sample-mode" class="field max-w-52 min-w-0" bind:value={track.play}>
      {#each Object.entries(SAMPLE_MODES) as [id, label] (id)}
        <option value={id}>{label}</option>
      {/each}
    </select>
  </Row>
{/if}
