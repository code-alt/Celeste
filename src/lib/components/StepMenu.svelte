<script>
  // Everything one step can do beyond playing its note. Opens on right-click.
  import { app } from "#lib/app.svelte.js";
  import { CONDITION_GROUPS } from "#lib/engine/conditions.js";
  import {
    cloneInfo,
    infoOf,
    lengthOf,
    placeNote,
    removeNote,
    roomAt,
    setInfo,
  } from "#lib/engine/notes.js";
  import { baseOf, describe, isInternal, paramsFor } from "#lib/engine/params.js";
  import { LANES } from "#lib/engine/patterns.js";
  import Row from "./Row.svelte";
  import Slider from "./Slider.svelte";

  let { pattern, lane, step, x, y, onclose } = $props();

  let root;
  let width = $state(0);
  let height = $state(0);
  let innerWidth = $state(0);
  let innerHeight = $state(0);
  let askingFor = $state(false);

  const track = $derived(app.track);
  const drums = $derived(track.role === "drums");
  const label = $derived.by(() => {
    const { label } = LANES[track.role].find(({ id }) => id === lane);
    return track.role === "melody" ? `Note ${label}` : label;
  });
  const level = $derived(pattern.lanes[lane]?.[step] ?? 0);
  const info = $derived(infoOf(pattern, lane, step));
  const length = $derived(lengthOf(pattern, lane, step));
  const steps = $derived(pattern.lanes[lane].length);
  const locks = $derived(Object.entries(info.locks ?? {}));
  const phone = $derived(innerWidth < 640);

  const lockable = $derived(
    paramsFor(track, { locks: true }).map(([group, ids]) => [
      group,
      ids.filter((id) => info.locks?.[id] === undefined),
    ]),
  );
  const repeats = $derived.by(() => {
    const { stepsPerBeat, stepsPerBar } = app.meter;
    const names = new Map([
      [1, "Every step"],
      [2, "Every 2 steps"],
      [3, "Every 3 steps"],
      [stepsPerBeat, "Every beat"],
      [stepsPerBeat * 2, "Every 2 beats"],
      [stepsPerBar, "Every bar"],
    ]);
    return [...names].filter(([every]) => step + every < steps).sort(([a], [b]) => a - b);
  });

  const change = (changes) => setInfo(pattern, lane, step, { ...info, ...changes });

  const setLock = (id, value) => change({ locks: { ...info.locks, [id]: value } });

  function removeLock(id) {
    const rest = { ...info.locks };
    delete rest[id];
    change({ locks: rest });
  }

  function addLock(event) {
    const id = event.currentTarget.value;
    event.currentTarget.value = "";
    if (id === "other") askingFor = true;
    else if (id) setLock(id, baseOf(track, id));
  }

  const copy = () => $state.snapshot({ level, info: { ...info, length } });

  function repeat(event) {
    const every = Number(event.currentTarget.value);
    event.currentTarget.value = "";
    if (!every) return;
    const from = copy();
    for (let at = step + every; at < steps; at += every) {
      placeNote(pattern, lane, at, { ...cloneInfo(from.info), level: from.level });
    }
  }

  function paste() {
    const { level, info } = app.clip;
    placeNote(pattern, lane, step, {
      ...cloneInfo(info),
      level,
      length: drums ? 1 : info.length,
    });
  }

  const signed = (n) => (n > 0 ? `+${n}%` : n < 0 ? `−${-n}%` : "0");
</script>

<svelte:window
  bind:innerWidth
  bind:innerHeight
  onpointerdown={(event) => {
    // The grid closes the menu itself, so that click does not also draw.
    if (!root.contains(event.target) && !event.target.closest?.("[data-board]")) onclose();
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") onclose();
  }}
/>

<div
  bind:this={root}
  bind:offsetWidth={width}
  bind:offsetHeight={height}
  class={[
    "fixed z-40 overflow-y-auto border border-slate-300 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-950",
    phone ? "inset-x-0 bottom-0 max-h-[70vh] rounded-t-lg" : "max-h-[calc(100vh-16px)] w-84 rounded-lg",
  ]}
  style:left={phone ? null : `${Math.max(8, Math.min(x + 6, innerWidth - width - 8))}px`}
  style:top={phone ? null : `${Math.max(8, Math.min(y + 6, innerHeight - height - 8))}px`}
  role="dialog"
  aria-label={`${label}, step ${step + 1}`}
>
  <div class="mb-1.5 flex items-center justify-between">
    <h3 class="panel-title">{label}, step {step + 1}</h3>
    <button type="button" class="btn h-7 px-2" onclick={onclose}>Close</button>
  </div>

  {#if !level}
    <p class="label mb-2">Nothing here yet.</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="btn" onclick={() => placeNote(pattern, lane, step)}>
        Add note
      </button>
      <button
        type="button"
        class="btn"
        title="Changes parameters at this step without playing anything"
        onclick={() => placeNote(pattern, lane, step, { silent: true })}>Add locks only</button
      >
      {#if app.clip}
        <button type="button" class="btn" onclick={paste}>Paste</button>
      {/if}
    </div>
  {:else}
    {#if !info.silent}
      <div class="flex min-h-9 items-center justify-between gap-3">
        <span class="label">Strength</span>
        <div class="flex" role="group" aria-label="Strength">
          {#each [[1, "Soft"], [2, "Normal"], [3, "Accent"]] as [value, name] (value)}
            <button
              type="button"
              class="segment h-8"
              aria-pressed={level === value}
              onclick={() => (pattern.lanes[lane][step] = value)}>{name}</button
            >
          {/each}
        </div>
      </div>
      {#if !drums}
        <Slider
          label="Length in steps"
          hint="Goes as far as the next note. Drag its edge in the grid to go over others."
          min={1}
          max={Math.max(length, roomAt(pattern, lane, step))}
          bind:value={() => length, (length) => change({ length })}
        />
      {/if}
    {/if}

    <Row label="Plays" for="step-when">
      <select
        id="step-when"
        class="field max-w-52 min-w-0"
        value={info.when ?? ""}
        onchange={(event) => change({ when: event.currentTarget.value || undefined })}
      >
        <option value="">Every time</option>
        {#each CONDITION_GROUPS as [group, items] (group)}
          <optgroup label={group}>
            {#each items as [id, name] (id)}
              <option value={id}>{name}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
    </Row>
    <Slider
      label="Chance"
      format={(n) => `${n}%`}
      bind:value={() => info.chance ?? 100, (chance) => change({ chance })}
    />
    {#if !info.silent}
      <Row label="Roll" for="step-roll" hint="Splits the note into quick repeats.">
        <select
          id="step-roll"
          class="field"
          value={info.roll ?? 1}
          onchange={(event) => change({ roll: Number(event.currentTarget.value) })}
        >
          <option value={1}>Off</option>
          {#each [2, 3, 4, 5, 6, 7, 8] as hits (hits)}
            <option value={hits}>{hits} hits</option>
          {/each}
        </select>
      </Row>
      {#if info.roll > 1}
        <Slider
          label="Roll fade"
          hint="Right to swell, left to die away."
          min={-100}
          max={100}
          format={signed}
          bind:value={() => info.ramp ?? 0, (ramp) => change({ ramp })}
        />
      {/if}
    {/if}
    <Slider
      label="Nudge"
      hint="Early or late, in percent of a step."
      min={-50}
      max={50}
      format={signed}
      bind:value={() => info.nudge ?? 0, (nudge) => change({ nudge })}
    />

    <div class="mt-2 border-t border-slate-300 pt-2 dark:border-slate-700/70">
      {#each locks as [id, value] (id)}
        {@const { label, min, max, step: by, format } = describe(id)}
        <div class="flex items-center gap-1.5">
          <div class="min-w-0 flex-1">
            <Slider
              {label}
              {min}
              {max}
              step={by}
              {format}
              bind:value={() => value, (next) => setLock(id, next)}
            />
          </div>
          <button
            type="button"
            class="btn h-7 w-7 px-0"
            aria-label={`Unlock ${label}`}
            title="Unlock"
            onclick={() => removeLock(id)}>×</button
          >
        </div>
      {/each}
      {#if askingFor}
        <form
          class="flex min-h-9 items-center gap-2"
          onsubmit={(event) => {
            event.preventDefault();
            const cc = Math.min(127, Math.max(0, Math.round(Number(event.target.cc.value))));
            setLock(`cc:${cc}`, baseOf(track, `cc:${cc}`));
            askingFor = false;
          }}
        >
          <label class="label flex flex-1 items-center gap-2">
            CC number
            <input name="cc" type="number" min="0" max="127" required class="field w-20" />
          </label>
          <button class="btn">Lock</button>
        </form>
      {/if}
      <select class="field mt-1 w-full" aria-label="Lock a parameter" value="" onchange={addLock}>
        <option value="">Lock a parameter…</option>
        {#each lockable as [group, ids] (group)}
          <optgroup label={group}>
            {#each ids as id (id)}
              <option value={id}>{describe(id).label}</option>
            {/each}
            {#if group === "MIDI"}
              <option value="other">Another CC…</option>
            {/if}
          </optgroup>
        {/each}
      </select>
      <p class="mt-1 text-xs text-slate-600 dark:text-slate-400">
        {isInternal(track.outputId)
          ? "A locked parameter changes for this step only."
          : "A locked parameter holds until this track's next step."}
      </p>
      {#if locks.length || info.silent}
        <label class="label flex min-h-8 items-center gap-2">
          <input
            type="checkbox"
            class="h-4 w-4"
            checked={Boolean(info.silent)}
            onchange={(event) => change({ silent: event.currentTarget.checked })}
          />
          Locks only, no note
        </label>
      {/if}
    </div>

    <div class="mt-2 flex flex-wrap gap-2 border-t border-slate-300 pt-3 dark:border-slate-700/70">
      <button type="button" class="btn h-8 px-2.5" onclick={() => (app.clip = copy())}>Copy</button>
      <button type="button" class="btn h-8 px-2.5" disabled={!app.clip} onclick={paste}>
        Paste
      </button>
      <button
        type="button"
        class="btn h-8 px-2.5"
        title="Back to a plain note of the same length"
        onclick={() => {
          pattern.lanes[lane][step] = 2;
          setInfo(pattern, lane, step, { length });
        }}>Reset</button
      >
      <button
        type="button"
        class="btn btn-danger h-8 px-2.5"
        onclick={() => {
          removeNote(pattern, lane, step);
          onclose();
        }}>Delete</button
      >
      {#if repeats.length}
        <select
          class="field h-8 w-full"
          aria-label="Repeat this step to the end of the pattern"
          value=""
          onchange={repeat}
        >
          <option value="">Repeat to the end…</option>
          {#each repeats as [every, name] (every)}
            <option value={every}>{name}</option>
          {/each}
        </select>
      {/if}
    </div>
  {/if}
</div>
