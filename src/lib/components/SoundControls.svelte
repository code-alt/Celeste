<script>
  // Every parameter you can lock or route to: the sound inside Celeste, or MIDI
  // controls on whatever the track is plugged into.
  import { app } from "#lib/app.svelte.js";
  import {
    COMMON_CONTROLS,
    SOUND_PARAMS,
    describe,
    isInternal,
    paramsFor,
    restOf,
  } from "#lib/engine/params.js";
  import Slider from "./Slider.svelte";

  const MIXED = ["volume", "pan", "reverb", "delay"];

  const track = $derived(app.track);
  const internal = $derived(isInternal(track.outputId));
  // The mixer has these already, when it is showing.
  const params = $derived(
    paramsFor(track)[1][1].filter((id) => !app.showMixer || !MIXED.includes(id)),
  );
  let asking = $state(false);

  function add(event) {
    const id = event.currentTarget.value;
    event.currentTarget.value = "";
    if (id === "other") asking = true;
    else if (id) track.knobs[id] = restOf(id);
  }
</script>

<details class="border-t border-slate-300 dark:border-slate-700/70" open={internal}>
  <summary class="panel-title p-3">{internal ? "Sound" : "MIDI controls"}</summary>
  <div class="space-y-1.5 px-3 pb-3">
    {#if internal}
      {#each params as id (id)}
        {@const { label, min, max, step, format } = SOUND_PARAMS[id]}
        <Slider {label} {min} {max} {step} {format} bind:value={track.sound[id]} />
      {/each}
    {:else}
      {#each Object.keys(track.knobs) as id (id)}
        {@const { label, min, max, step, format } = describe(id)}
        <div class="flex items-center gap-1.5">
          <div class="min-w-0 flex-1">
            <Slider {label} {min} {max} {step} {format} bind:value={track.knobs[id]} />
          </div>
          <button
            type="button"
            class="btn h-7 w-7 px-0"
            aria-label={`Stop sending ${label}`}
            title="Stop sending this"
            onclick={() => delete track.knobs[id]}>×</button
          >
        </div>
      {/each}
      {#if asking}
        <form
          class="flex min-h-9 items-center gap-2"
          onsubmit={(event) => {
            event.preventDefault();
            const cc = Math.min(127, Math.max(0, Math.round(Number(event.target.cc.value))));
            track.knobs[`cc:${cc}`] ??= restOf(`cc:${cc}`);
            asking = false;
          }}
        >
          <label class="label flex flex-1 items-center gap-2">
            CC number
            <input name="cc" type="number" min="0" max="127" required class="field w-20" />
          </label>
          <button class="btn">Add</button>
        </form>
      {/if}
      <select class="field w-full" aria-label="Add a control" value="" onchange={add}>
        <option value="">Add a control…</option>
        {#each COMMON_CONTROLS.filter((id) => track.knobs[id] === undefined) as id (id)}
          <option value={id}>{describe(id).label}</option>
        {/each}
        <option value="other">Another CC…</option>
      </select>
      <p class="text-xs text-slate-600 dark:text-slate-400">
        Sent while playing. Lock any of them on a step, or move them with a route.
      </p>
    {/if}
  </div>
</details>
