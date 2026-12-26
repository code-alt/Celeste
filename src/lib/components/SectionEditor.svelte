<script>
  import { app } from "#lib/app.svelte.js";
  import { CHORD_RATES } from "#lib/engine/project.js";
  import {
    CHORD_TYPES,
    diatonicChord,
    mod,
    pitchName,
    resolveChord,
  } from "#lib/engine/theory.js";
  import Slider from "./Slider.svelte";

  const section = $derived(app.section);
  const project = $derived(app.project);
  const harmony = $derived(app.project.harmony);
  const index = $derived(project.sections.indexOf(section));
  // A section that has modulated while playing shows the key it is really in.
  const key = $derived(
    app.frame?.sectionId === section.id
      ? app.frame.key
      : { root: mod(project.key.root + section.keyShift, 12), mode: project.key.mode },
  );
  const chord = $derived(section.chords.find(({ id }) => id === app.chordId));
  const chordLevel = $derived(
    chord ? Math.max(0, CHORD_TYPES[chord.type].intervals.length - 3) : 0,
  );
  const palette = $derived(
    Array.from({ length: 7 }, (_, degree) => {
      const option = diatonicChord(project.key.mode, degree, Math.min(2, chordLevel));
      return { ...option, ...resolveChord(option, key), offset: option.root };
    }),
  );
  const progressionBars = $derived(
    section.chords.reduce((sum, { beats }) => sum + beats, 0) / app.meter.beats,
  );
  const lengths = $derived.by(() => {
    const { beats } = app.meter;
    const options = new Map();
    for (let n = 1; n < beats; n++) options.set(n, `${n} beat${n > 1 ? "s" : ""}`);
    for (const n of [1, 2, 4, 8]) {
      options.set(n * beats, `${n} bar${n > 1 ? "s" : ""}`);
    }
    if (chord && !options.has(chord.beats)) {
      options.set(chord.beats, `${chord.beats} beats`);
    }
    return [...options].sort(([a], [b]) => a - b);
  });

  const whole = (event, low, high, fallback) => {
    const value = Math.round(Number(event.currentTarget.value));
    const result = value ? Math.min(high, Math.max(low, value)) : fallback;
    event.currentTarget.value = result;
    return result;
  };
</script>

<section class="panel" aria-label="Section">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
    <input
      class="field w-36 font-medium"
      aria-label="Section name"
      maxlength="40"
      bind:value={section.name}
    />
    <label class="label flex items-center gap-1.5">
      Bars
      <input
        type="number"
        min="1"
        max="64"
        class="field w-16 text-right tabular-nums"
        value={section.bars}
        onchange={(event) => (section.bars = whole(event, 1, 64, section.bars))}
      />
    </label>
    <label class="label flex items-center gap-1.5">
      Repeats
      <input
        type="number"
        min="1"
        max="16"
        class="field w-14 text-right tabular-nums"
        value={section.repeats}
        onchange={(event) => (section.repeats = whole(event, 1, 16, section.repeats))}
      />
    </label>
    <label class="label flex items-center gap-1.5">
      Key
      <select class="field" bind:value={section.keyShift}>
        {#each Array.from({ length: 23 }, (_, i) => 11 - i) as shift (shift)}
          <option value={shift}>
            {shift === 0 ? "Same" : shift > 0 ? `+${shift}` : `−${-shift}`} ({pitchName(
              project.key.root + shift,
              { root: mod(project.key.root + shift, 12), mode: project.key.mode },
            )})
          </option>
        {/each}
      </select>
    </label>
    <div class="ml-auto flex flex-wrap gap-2">
      <button
        type="button"
        class="btn px-2.5"
        aria-label="Move section earlier"
        title="Move earlier"
        disabled={index === 0}
        onclick={() => app.moveSection(-1)}>←</button
      >
      <button
        type="button"
        class="btn px-2.5"
        aria-label="Move section later"
        title="Move later"
        disabled={index === project.sections.length - 1}
        onclick={() => app.moveSection(1)}>→</button
      >
      <button type="button" class="btn" onclick={() => app.duplicateSection()}>
        Duplicate
      </button>
      <button
        type="button"
        class="btn btn-danger"
        disabled={project.sections.length < 2}
        onclick={() => app.removeSection()}>Delete</button
      >
    </div>
  </div>

  <div class="border-t border-slate-300 p-3 dark:border-slate-700/70">
    <div class="flex gap-1 overflow-x-auto pb-1">
      {#each section.chords as item (item.id)}
        {@const resolved = resolveChord(item, key)}
        {@const sounding = app.frame?.chordId === item.id}
        <button
          type="button"
          class={[
            "relative min-w-18 rounded-md border px-2 py-2 text-left transition-colors",
            app.chordId === item.id
              ? "border-cyan-500 dark:border-cyan-400"
              : "border-slate-300 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-500",
            sounding && "bg-cyan-100 dark:bg-cyan-400/20",
          ]}
          style:flex={`${item.beats} 1 0`}
          aria-pressed={app.chordId === item.id}
          onclick={() => (app.chordId = app.chordId === item.id ? "" : item.id)}
        >
          <span class="block truncate font-medium text-slate-900 dark:text-slate-100">
            {resolved.name}
          </span>
          <span class="block truncate text-xs text-slate-600 dark:text-slate-400">
            {resolved.roman}{item.locked ? " · locked" : ""}
          </span>
        </button>
      {/each}
      <button
        type="button"
        class="btn h-auto px-2.5"
        aria-label="Add chord"
        title="Add chord"
        disabled={section.chords.length >= 32}
        onclick={() => app.addChord()}>+</button
      >
    </div>
    {#if progressionBars < section.bars}
      <p class="mt-1 text-xs text-slate-600 dark:text-slate-400">
        These {section.chords.length === 1 ? "bars loop" : "chords loop"} to fill {section.bars}
        bars.
      </p>
    {:else if progressionBars > section.bars}
      <p class="mt-1 text-xs text-amber-700 dark:text-amber-300">
        These chords last {progressionBars} bars but the section is {section.bars}, so the
        end is cut off.
      </p>
    {/if}

    {#if chord}
      <div class="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-slate-100 p-2.5 dark:bg-slate-900">
        <select class="field" aria-label="Chord root" bind:value={chord.root}>
          {#each Array.from({ length: 12 }, (_, i) => i) as root (root)}
            <option value={root}>{pitchName(key.root + root, key)}</option>
          {/each}
        </select>
        <select class="field" aria-label="Chord type" bind:value={chord.type}>
          {#each Object.entries(CHORD_TYPES) as [id, type] (id)}
            <option value={id}>{type.label}</option>
          {/each}
        </select>
        <select class="field" aria-label="Chord length" bind:value={chord.beats}>
          {#each lengths as [beats, name] (beats)}
            <option value={beats}>{name}</option>
          {/each}
        </select>
        <label class="label flex items-center gap-1.5" title="Keep this chord when writing new ones">
          <input type="checkbox" class="h-4 w-4" bind:checked={chord.locked} />
          Lock
        </label>
        <button
          type="button"
          class="btn btn-danger"
          disabled={section.chords.length < 2}
          onclick={() => app.removeChord(chord.id)}>Remove</button
        >
        <div class="flex w-full flex-wrap gap-1" role="group" aria-label="Chords in this key">
          {#each palette as option (option.offset)}
            <button
              type="button"
              class="btn h-8 px-2.5"
              onclick={() => {
                chord.root = option.offset;
                chord.type = option.type;
              }}>{option.name}</button
            >
          {/each}
        </div>
      </div>
    {/if}

    <div class="mt-3 grid gap-x-8 gap-y-1 md:grid-cols-2">
      <div>
        <div class="mb-1 flex flex-wrap items-center gap-2">
          <button type="button" class="btn" onclick={() => app.rewriteChords()}>
            New chords
          </button>
          <label class="label flex items-center gap-1.5">
            Change chord
            <select
              class="field"
              value={section.rate}
              onchange={(event) => app.setRate(event.currentTarget.value)}
            >
              {#each Object.entries(CHORD_RATES) as [id, name] (id)}
                <option value={id}>{name}</option>
              {/each}
            </select>
          </label>
        </div>
        <label class="label flex min-h-8 items-center gap-2">
          <input type="checkbox" class="h-4 w-4" bind:checked={section.fresh} />
          Write new chords every time this section plays
        </label>
        {#if section.fresh}
          <label
            class="label flex min-h-8 items-center gap-2"
            title="Needs higher complexity and lower conventionalism to happen"
          >
            <input type="checkbox" class="h-4 w-4" bind:checked={harmony.modulate} />
            Allow modulations
          </label>
        {/if}
      </div>
      <div>
        <Slider
          label="Complexity"
          min={1}
          hint="How rich the next chords you write will be."
          bind:value={harmony.complexity}
        />
        <Slider
          label="Conventionalism"
          min={1}
          hint="How closely the next chords you write follow familiar routes."
          bind:value={harmony.conventionalism}
        />
        <Slider
          label="Energy at the start"
          hint="Loudness and brightness as the section begins."
          bind:value={section.energyFrom}
        />
        <Slider
          label="Energy at the end"
          hint="Set it higher than the start to build, lower to fall away."
          bind:value={section.energyTo}
        />
      </div>
    </div>
  </div>
</section>
