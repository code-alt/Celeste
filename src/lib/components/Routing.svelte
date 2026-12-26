<script>
  // Inputs on the left, outputs on the right: anything that moves can move
  // anything that can be turned.
  import { app } from "#lib/app.svelte.js";
  import {
    LFO_RATES,
    LFO_SHAPES,
    SOURCES,
    describe,
    isUsed,
    paramsFor,
  } from "#lib/engine/params.js";
  import Slider from "./Slider.svelte";

  const track = $derived(app.track);
  const targets = $derived(paramsFor(track));
  const known = $derived(new Set(targets.flatMap(([, ids]) => ids)));
  const rateName = (bars) =>
    bars < 1 ? `1/${1 / bars} bar` : `${bars} bar${bars > 1 ? "s" : ""}`;

  /**
   * How lit a route's light is, 0 to 1. Playing, it is what the route is adding
   * at this moment. Stopped, it is the most the route could add.
   */
  function glow(route) {
    if (!isUsed(track, route.to)) return 0;
    const signal = app.playing ? (app.frame?.signals[track.id]?.[route.id] ?? 0) : 1;
    // Eyes notice dim lights more than half-bright ones, so low amounts get a lift.
    return Math.sqrt(Math.abs((route.amount / 100) * signal));
  }

  function remove(route) {
    if (app.learning === route.id) app.learning = "";
    track.routes.splice(track.routes.indexOf(route), 1);
  }
</script>

<details class="border-t border-slate-300 dark:border-slate-700/70" open>
  <summary class="panel-title p-3">Routing</summary>
  <div class="space-y-2 px-3 pb-3">
    {#each track.routes as route (route.id)}
      <div class="rounded-md bg-slate-100 p-2 dark:bg-slate-900" data-route>
        <div class="flex items-center gap-1.5">
          <select
            class="field h-8 w-0 min-w-0 flex-1"
            aria-label="Input"
            title={SOURCES[route.from].hint}
            bind:value={route.from}
          >
            {#each Object.entries(SOURCES) as [id, { label }] (id)}
              <option value={id}>{label}</option>
            {/each}
          </select>
          <span class="label" aria-hidden="true">→</span>
          <select class="field h-8 w-0 min-w-0 flex-1" aria-label="Output" bind:value={route.to}>
            {#each targets as [group, ids] (group)}
              <optgroup label={group}>
                {#each ids as id (id)}
                  <option value={id}>{describe(id).label}</option>
                {/each}
              </optgroup>
            {/each}
            {#if !known.has(route.to)}
              <option value={route.to}>
                {describe(route.to).label}{isUsed(track, route.to) ? "" : " (not used here)"}
              </option>
            {/if}
          </select>
          <button
            type="button"
            class="btn h-8 w-8 px-0"
            aria-label="Remove route"
            title="Remove"
            onclick={() => remove(route)}>×</button
          >
        </div>
        {#if route.from === "lfo"}
          <div class="mt-1.5 flex gap-1.5">
            <select class="field h-8 min-w-0 flex-1" aria-label="LFO shape" bind:value={route.shape}>
              {#each Object.entries(LFO_SHAPES) as [id, name] (id)}
                <option value={id}>{name}</option>
              {/each}
            </select>
            <select class="field h-8 min-w-0 flex-1" aria-label="LFO length" bind:value={route.rate}>
              {#each LFO_RATES as rate (rate)}
                <option value={rate}>{rateName(rate)}</option>
              {/each}
            </select>
          </div>
        {:else if route.from === "knob"}
          <div class="mt-1.5 flex items-center gap-1.5">
            <label class="label flex flex-1 items-center gap-1.5">
              CC
              <input
                type="number"
                min="0"
                max="127"
                class="field h-8 w-16"
                value={route.cc}
                onchange={(event) => {
                  route.cc = Math.min(127, Math.max(0, Math.round(event.currentTarget.value)));
                  event.currentTarget.value = route.cc;
                }}
              />
            </label>
            <button
              type="button"
              class={["btn h-8", app.learning === route.id && "btn-main"]}
              aria-pressed={app.learning === route.id}
              onclick={() => (app.learning = app.learning === route.id ? "" : route.id)}
            >
              {app.learning === route.id ? "Turn a knob…" : "Learn"}
            </button>
          </div>
        {/if}
        <div class="flex items-center gap-2">
          <span
            class="relative h-2.5 w-2.5 flex-none rounded-full ring-1 ring-slate-300 dark:ring-slate-700"
            title="How much this route is doing right now"
            aria-hidden="true"
          >
            <span
              class="absolute inset-0 rounded-full transition-opacity duration-100 ease-linear"
              style:background={track.colour}
              style:box-shadow={`0 0 6px 1px ${track.colour}`}
              style:opacity={glow(route)}
              data-light
            ></span>
          </span>
          <div class="min-w-0 flex-1">
            <Slider
              label="Amount"
              min={-100}
              max={100}
              format={(n) => `${n}%`.replace("-", "−")}
              bind:value={route.amount}
            />
          </div>
        </div>
      </div>
    {:else}
      <p class="text-xs text-slate-600 dark:text-slate-400">
        Let the section's energy, an LFO, chance or a MIDI knob move this track's settings.
      </p>
    {/each}
    <button
      type="button"
      class="btn"
      disabled={track.routes.length >= 16}
      onclick={() => app.addRoute(track)}>Add route</button
    >
  </div>
</details>
