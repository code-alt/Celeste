<script>
  // The whole song at a glance: sections across, tracks down. Each cell says
  // which pattern a track plays in that section, or nothing.
  import { app } from "#lib/app.svelte.js";
  import { ROLES } from "#lib/engine/project.js";
  import PartCell from "./PartCell.svelte";

  const project = $derived(app.project);
  const frame = $derived(app.frame);

  const toggle =
    "h-6 w-6 rounded text-xs font-medium text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800";
</script>

<section class="panel" aria-label="Song">
  <div class="overflow-x-auto p-3">
    <div
      class="grid min-w-max gap-1"
      style:grid-template-columns={`9.5rem repeat(${project.sections.length}, minmax(6.5rem, 1fr)) 2.25rem`}
    >
      <h2 class="panel-title pinned flex items-end pb-1.5">Song</h2>
      {#each project.sections as section (section.id)}
        {@const current = frame?.sectionId === section.id}
        {@const selected = app.section.id === section.id}
        <div
          class={[
            "relative flex items-stretch overflow-hidden rounded-md border",
            selected
              ? "border-cyan-500 bg-cyan-50 dark:border-cyan-400 dark:bg-cyan-400/10"
              : "border-slate-300 dark:border-slate-700",
          ]}
        >
          <button
            type="button"
            class="min-w-0 flex-1 px-2 py-1.5 text-left"
            aria-pressed={selected}
            onclick={() => app.select(section.id)}
          >
            <span class="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">
              {section.name}
            </span>
            <span class="block text-xs text-slate-600 tabular-nums dark:text-slate-400">
              {section.bars} bar{section.bars === 1 ? "" : "s"}{section.repeats > 1
                ? ` ×${section.repeats}`
                : ""}
            </span>
          </button>
          <button
            type="button"
            class={[
              "w-7 text-xs hover:text-cyan-700 dark:hover:text-cyan-300",
              app.queuedId === section.id
                ? "animate-pulse text-amber-700 dark:text-amber-300"
                : "text-slate-600 dark:text-slate-400",
            ]}
            aria-label={app.playing
              ? `Jump to ${section.name} at the next bar`
              : `Start from ${section.name}`}
            title={app.playing ? "Jump here at the next bar" : "Start from here"}
            onclick={() => app.launch(section.id)}
          >
            <svg viewBox="0 0 10 10" class="mx-auto h-2.5 w-2.5" aria-hidden="true">
              <path d="M1.5 0.5 9 5 1.5 9.5Z" fill="currentColor" />
            </svg>
          </button>
          {#if current}
            <div
              class="absolute bottom-0 left-0 h-1 bg-cyan-500"
              style:width={`${((frame.stepInSection + 1) / frame.total) * 100}%`}
            ></div>
          {/if}
        </div>
      {/each}
      <button
        type="button"
        class="btn h-full px-0"
        aria-label="Add section"
        title="Add section"
        onclick={() => app.addSection()}>+</button
      >

      {#each project.tracks as track (track.id)}
        <div
          class={[
            "pinned flex items-center gap-1 rounded-md border pr-1",
            app.track?.id === track.id
              ? "border-cyan-500 dark:border-cyan-400"
              : "border-transparent",
          ]}
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 self-stretch pl-2 text-left text-sm text-slate-900 dark:text-slate-100"
            aria-pressed={app.track?.id === track.id}
            onclick={() => (app.trackId = track.id)}
          >
            <span
              class="h-2.5 w-2.5 flex-none rounded-full"
              style:background={track.colour}
            ></span>
            <span class="truncate" title={track.name}>{track.name}</span>
          </button>
          <button
            type="button"
            class={[toggle, track.mute && "bg-red-600 text-white hover:bg-red-600 dark:bg-red-600 dark:text-white"]}
            aria-pressed={track.mute}
            aria-label={`Mute ${track.name}`}
            title="Mute"
            onclick={() => (track.mute = !track.mute)}>M</button
          >
          <button
            type="button"
            class={[toggle, track.solo && "bg-amber-400 text-slate-950 hover:bg-amber-400 dark:bg-amber-400 dark:text-slate-950"]}
            aria-pressed={track.solo}
            aria-label={`Solo ${track.name}`}
            title="Solo"
            onclick={() => (track.solo = !track.solo)}>S</button
          >
        </div>
        {#each project.sections as section (section.id)}
          <PartCell {track} {section} />
        {/each}
        <span></span>
      {/each}
    </div>
  </div>

  <div
    class="flex flex-wrap items-center gap-2 border-t border-slate-300 p-3 dark:border-slate-700/70"
  >
    <span class="label mr-1">Add track</span>
    {#each Object.entries(ROLES) as [role, info] (role)}
      <button
        type="button"
        class="btn"
        title={role === "sound" ? "Plays a sound file of yours" : undefined}
        onclick={() => app.addTrack(role)}
      >
        {info.name}
      </button>
    {/each}
  </div>
</section>
