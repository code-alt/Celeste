<script>
  // One mixer channel. The meter is drawn by the mixer, straight to the element.
  import { SOUND_PARAMS } from "#lib/engine/params.js";
  import Knob from "./Knob.svelte";

  let {
    name,
    colour = "",
    level = $bindable(),
    sound = null,
    owner = null,
    meter,
    head = null,
    knobs = null,
    wide = false,
    onselect = null,
  } = $props();

  const decibels = (n) => (n > 0 ? `+${n}` : `${n}`.replace("-", "−"));
  const { volume, pan } = SOUND_PARAMS;
</script>

<div
  class={[
    "flex flex-none flex-col items-center gap-1.5 rounded-md border border-slate-300 p-2 dark:border-slate-700",
    wide ? "w-40" : "w-31",
  ]}
  role="group"
  aria-label={name}
  data-strip={name}
>
  {#if head}
    {@render head()}
  {:else}
    <button
      type="button"
      class="flex w-full items-center justify-center gap-1.5 text-sm font-medium text-slate-900 disabled:cursor-default dark:text-slate-100"
      disabled={!onselect}
      onclick={onselect}
    >
      {#if colour}
        <span class="h-2.5 w-2.5 flex-none rounded-full" style:background={colour}></span>
      {/if}
      <span class="truncate" title={name}>{name}</span>
    </button>
  {/if}

  {#if sound}
    <div class="flex">
      {#each [["low", "Low"], ["mid", "Mid"], ["high", "High"]] as [id, label] (id)}
        <Knob {label} of={name} min={-12} max={12} format={decibels} bind:value={sound[id]} />
      {/each}
    </div>
    <div class="flex">
      <Knob label="Pan" of={name} min={-100} max={100} format={pan.format} bind:value={sound.pan} />
      <Knob label="Reverb" of={name} bind:value={sound.reverb} />
      <Knob label="Delay" of={name} bind:value={sound.delay} />
    </div>
  {/if}
  {@render knobs?.()}

  <div class="mt-auto flex h-34 items-stretch gap-2 pt-1">
    <input
      type="range"
      class="fader"
      min={volume.min}
      max={volume.max}
      aria-label={`${name} volume`}
      aria-valuetext={volume.format(level)}
      title="Double-click for 0 dB"
      bind:value={level}
      ondblclick={() => (level = 0)}
    />
    <div
      class="relative w-2 overflow-hidden rounded-sm bg-slate-200 dark:bg-slate-800"
      aria-hidden="true"
    >
      <div
        class="absolute inset-0 bg-linear-to-t from-emerald-600 from-65% via-amber-400 via-86% to-red-500"
        style:clip-path="inset(100% 0 0 0)"
        data-meter
        use:meter
      ></div>
    </div>
  </div>
  <span class="text-xs text-slate-900 tabular-nums dark:text-slate-100">
    {volume.format(level)}
  </span>

  {#if owner}
    <div class="flex gap-1">
      <button
        type="button"
        class={[
          "h-6 w-8 rounded text-xs font-medium",
          owner.mute
            ? "bg-red-600 text-white"
            : "text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800",
        ]}
        aria-pressed={owner.mute}
        aria-label={`Mute ${name}`}
        title="Mute"
        onclick={() => (owner.mute = !owner.mute)}>M</button
      >
      <button
        type="button"
        class={[
          "h-6 w-8 rounded text-xs font-medium",
          owner.solo
            ? "bg-amber-400 text-slate-950"
            : "text-slate-600 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800",
        ]}
        aria-pressed={owner.solo}
        aria-label={`Solo ${name}`}
        title="Solo"
        onclick={() => (owner.solo = !owner.solo)}>S</button
      >
    </div>
  {:else}
    <div class="h-6"></div>
  {/if}
</div>
