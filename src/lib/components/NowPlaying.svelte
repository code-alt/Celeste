<script>
  import { app } from "#lib/app.svelte.js";
  import Keyboard from "./Keyboard.svelte";

  const frame = $derived(app.frame);
  const section = $derived(
    frame && app.project.sections.find(({ id }) => id === frame.sectionId),
  );
</script>

<section class="panel p-4" aria-label="Now playing">
  <div class="flex min-h-18 flex-wrap items-end justify-between gap-x-6 gap-y-2">
    {#if frame}
      <div>
        <p class="text-4xl font-semibold text-cyan-700 dark:text-cyan-300">
          {frame.chord.name}
          <span class="ml-1 text-lg font-normal text-slate-600 dark:text-slate-400">
            {frame.chord.roman}
          </span>
        </p>
        <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {#if frame.next}
            Next: {frame.next.name}
          {:else}
            Last chord
          {/if}
          {#if frame.nextKey}
            <span class="text-amber-700 dark:text-amber-300">
              · Modulating to {app.keyName(frame.nextKey)}
            </span>
          {/if}
        </p>
      </div>
      <p class="text-sm text-slate-600 tabular-nums dark:text-slate-400">
        <span class="font-medium text-slate-900 dark:text-slate-100">{section?.name}</span>
        · bar {frame.bar + 1} of {section?.bars}
        {#if section?.repeats > 1 && app.loop !== "section"}
          · pass {frame.repeat + 1} of {section.repeats}
        {/if}
        · {app.keyName(frame.key)}
      </p>
    {:else}
      <div>
        <p class="text-4xl font-semibold text-slate-500 dark:text-slate-400">Stopped</p>
        <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Press Start or Space to play {app.project.name}
        </p>
      </div>
    {/if}
  </div>
  <Keyboard />
</section>
