<script>
  import { app } from "#lib/app.svelte.js";
  import { LANES } from "#lib/engine/patterns.js";
  import { isInternal } from "#lib/engine/params.js";
  import { ARP_ORDERS, BUILT_IN, ROLES, SAMPLES } from "#lib/engine/project.js";
  import { MIN_SPAN, resolveChord } from "#lib/engine/theory.js";
  import { RANGES, rangeId, tonesInRange } from "#lib/engine/voicing.js";
  import DeviceTiming from "./DeviceTiming.svelte";
  import Routing from "./Routing.svelte";
  import Row from "./Row.svelte";
  import Slider from "./Slider.svelte";
  import SoundControls from "./SoundControls.svelte";
  import SoundFiles from "./SoundFiles.svelte";

  const track = $derived(app.track);
  const midi = $derived(!isInternal(track.outputId));
  const held = $derived(track.role === "chords" && track.held);
  const pitched = $derived(track.role !== "drums" && track.role !== "sound");
  const found = $derived(
    app.outputs.find(({ id }) => id === track.outputId) ??
      app.outputs.find(({ name }) => name === track.outputName),
  );
  const shared = $derived(app.sharing(track));
  const range = $derived(rangeId(track.low, track.high));
  const chordal = $derived(track.role === "chords" || track.role === "arp");

  // The fewest and most chord tones any chord in the song has room for here.
  const room = $derived.by(() => {
    const counts = app.project.sections.flatMap((section) =>
      section.chords.map(
        (chord) =>
          tonesInRange(
            resolveChord(chord, {
              root: app.project.key.root + section.keyShift,
              mode: app.project.key.mode,
            }).pcs,
            track.low,
            track.high,
          ).length,
      ),
    );
    return { least: Math.min(...counts), most: Math.max(...counts) };
  });

  function setRange(id) {
    if (!RANGES[id]) return;
    track.low = RANGES[id].low;
    track.high = RANGES[id].high;
  }

  function setEdge(edge, value) {
    if (edge === "low") {
      track.low = Math.min(value, 127 - MIN_SPAN);
      track.high = Math.max(track.high, track.low + MIN_SPAN);
    } else {
      track.high = Math.max(value, MIN_SPAN);
      track.low = Math.min(track.low, track.high - MIN_SPAN);
    }
  }
</script>

<section
  class="panel min-[1000px]:sticky min-[1000px]:top-2.5 min-[1000px]:max-h-[min(100%,calc(100vh-20px))] min-[1000px]:overflow-y-auto"
  aria-label="Track"
>
  <div class="flex items-center gap-2 p-3">
    <span
      class="h-2.5 w-2.5 flex-none rounded-full"
      style:background={track.colour}
    ></span>
    <input
      class="field min-w-0 flex-1 font-medium"
      aria-label="Track name"
      maxlength="40"
      bind:value={track.name}
    />
    <span class="label">{ROLES[track.role].name}</span>
  </div>

  <div class="space-y-1.5 border-t border-slate-300 p-3 dark:border-slate-700/70">
    <Row label="Plays through" for="track-output">
      <select
        id="track-output"
        class="field max-w-48 min-w-0"
        value={found?.id ?? track.outputId}
        onchange={(event) => app.setOutput(track, event.currentTarget.value)}
      >
        {#if track.role !== "sound"}
          <option value={BUILT_IN}>Built-in sound</option>
        {/if}
        <option value={SAMPLES}>My sound files</option>
        {#if midi && !found}
          <option value={track.outputId}>{track.outputName || "Device"} (missing)</option>
        {/if}
        {#each app.outputs as output (output.id)}
          <option value={output.id}>{output.name}</option>
        {/each}
      </select>
    </Row>
    {#if track.outputId === SAMPLES}
      <SoundFiles />
    {:else if app.midiProblem}
      <p class="text-xs text-amber-700 dark:text-amber-300">{app.midiProblem}</p>
    {:else if !app.outputs.length && !midi}
      <p class="text-xs text-slate-600 dark:text-slate-400">
        No MIDI devices found. They appear here as soon as you connect one.
      </p>
    {/if}
    {#if midi}
      <Row label="Channel" for="track-channel">
        <select id="track-channel" class="field" bind:value={track.channel}>
          {#each Array.from({ length: 16 }, (_, i) => i + 1) as channel (channel)}
            <option value={channel}>{channel}</option>
          {/each}
        </select>
      </Row>
      {#if found}
        <DeviceTiming device={found.name} />
      {:else}
        <p class="text-xs text-amber-700 dark:text-amber-300">
          This device is not connected, so the track is silent.
        </p>
      {/if}
      {#if shared.length}
        <p class="text-xs text-amber-700 dark:text-amber-300">
          {shared.map(({ name }) => name).join(", ")}
          {shared.length > 1 ? "are" : "is"} on the same channel, so shared notes will cut each
          other off.
        </p>
      {/if}
    {/if}
  </div>

  {#if pitched}
    <div class="space-y-1.5 border-t border-slate-300 p-3 dark:border-slate-700/70">
      <Row label="Range" for="track-range">
        <select
          id="track-range"
          class="field"
          value={range}
          onchange={(event) => setRange(event.currentTarget.value)}
        >
          {#each Object.entries(RANGES) as [id, { name }] (id)}
            <option value={id}>{name}</option>
          {/each}
          {#if range === "custom"}
            <option value="custom">Custom</option>
          {/if}
        </select>
      </Row>
      <Slider
        label="Lowest note"
        min={12}
        max={115}
        format={(note) => app.label(note)}
        bind:value={() => track.low, (note) => setEdge("low", note)}
      />
      <Slider
        label="Highest note"
        min={23}
        max={127}
        format={(note) => app.label(note)}
        bind:value={() => track.high, (note) => setEdge("high", note)}
      />
      {#if chordal}
        <Slider label="Voices" min={1} max={16} bind:value={track.voices} />
        {#if track.voices > 1 && track.voices > room.least}
          <p class="text-xs text-amber-700 dark:text-amber-300">
            This range fits {room.least === room.most
              ? room.least
              : `${room.least} to ${room.most}`} of those voices, depending on the chord. Widen
            it to hear them all.
          </p>
        {/if}
        <Slider
          label="Voice spread"
          hint="How far apart the voices sit inside the range."
          bind:value={track.spread}
        />
      {/if}
    </div>
  {/if}

  <div class="space-y-1.5 border-t border-slate-300 p-3 dark:border-slate-700/70">
    {#if track.role === "arp"}
      <Row label="Order" for="track-order">
        <select id="track-order" class="field" bind:value={track.order}>
          {#each Object.entries(ARP_ORDERS) as [id, name] (id)}
            <option value={id}>{name}</option>
          {/each}
        </select>
      </Row>
    {/if}
    {#if track.role === "melody"}
      <Row label="Follows" for="track-follow">
        <select id="track-follow" class="field" bind:value={track.follow}>
          <option value="key">The key</option>
          <option value="chord">Each chord</option>
        </select>
      </Row>
    {/if}
    {#if held}
      <label
        class="label flex min-h-8 items-center gap-2"
        title="Notes that belong to both chords ring through instead of starting again"
      >
        <input type="checkbox" class="h-4 w-4" bind:checked={track.tie} />
        Hold notes both chords share
      </label>
    {/if}
    {#if track.role === "drums"}
      <label class="label flex min-h-8 items-center gap-2">
        <input type="checkbox" class="h-4 w-4" bind:checked={track.fills} />
        Fill into the next section
      </label>
    {/if}
    <Slider label="Velocity" min={1} max={127} bind:value={track.velocity} />
    {#if track.role !== "drums" && !held}
      <Slider
        label="Gate"
        min={5}
        hint="How much of its last step a note holds. Drag notes in the pattern to make them longer."
        format={(n) => `${n}%`}
        bind:value={track.length}
      />
    {/if}
    {#if pitched && !held}
      <Row label="If the chord changes" for="track-over">
        <select id="track-over" class="field" bind:value={track.over}>
          <option value="follow">Notes follow it</option>
          <option value="hold">Notes hold on</option>
        </select>
      </Row>
    {/if}
    {#if !held}
      <Slider
        label="Wander"
        hint="Skips, bends and adds notes, differently every time around."
        bind:value={track.wander}
      />
    {/if}
  </div>

  <SoundControls />
  <Routing />

  {#if track.role === "drums" && midi}
    <details class="border-t border-slate-300 dark:border-slate-700/70">
      <summary class="panel-title p-3">Drum notes</summary>
      <div class="grid grid-cols-2 gap-x-4 gap-y-1.5 px-3 pb-3">
        {#each LANES.drums as lane (lane.id)}
          <label class="label flex items-center justify-between gap-2">
            {lane.label}
            <input
              type="number"
              min="0"
              max="127"
              class="field w-16 text-right tabular-nums"
              value={track.drums[lane.id]}
              onchange={(event) => {
                const note = Math.round(Number(event.currentTarget.value));
                track.drums[lane.id] = Math.min(127, Math.max(0, note || 0));
                event.currentTarget.value = track.drums[lane.id];
              }}
            />
          </label>
        {/each}
      </div>
    </details>
  {/if}

  <div class="flex gap-2 border-t border-slate-300 p-3 dark:border-slate-700/70">
    <button type="button" class="btn" onclick={() => app.duplicateTrack()}>Duplicate</button>
    <button type="button" class="btn btn-danger" onclick={() => app.removeTrack()}>
      Delete
    </button>
  </div>
</section>
