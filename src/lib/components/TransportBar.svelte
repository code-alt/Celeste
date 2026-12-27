<script>
  import { app } from "#lib/app.svelte.js";
  import { TIME_SIGNATURES } from "#lib/engine/patterns.js";
  import { MODES, ROOT_LABELS } from "#lib/engine/theory.js";
  import { offline } from "#lib/offline.svelte.js";
  import DeviceTiming from "./DeviceTiming.svelte";
  import Menu from "./Menu.svelte";
  import Row from "./Row.svelte";
  import Slider from "./Slider.svelte";

  let fileInput;
  const project = $derived(app.project);
  const position = $derived(
    app.frame
      ? `${app.frame.bar + 1}.${Math.floor(app.frame.stepInBar / app.meter.stepsPerBeat) + 1}`
      : "1.1",
  );
  const clockName = $derived(
    app.outputs.find(({ id, name }) => [id, name].includes(project.clockOutput))
      ?.name ?? "",
  );
  const item =
    "block w-full rounded-md px-2.5 py-2 text-left text-sm text-slate-900 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800";
  const about = "mt-0.5 block text-xs text-slate-600 dark:text-slate-400";
</script>

<header class="relative flex flex-wrap items-center gap-x-4 gap-y-2.5">
  <h1 class="text-2xl text-cyan-700 dark:text-cyan-100">Celeste</h1>

  <div class="flex items-center gap-2">
    <button
      type="button"
      class={["btn w-18", !app.playing && "btn-main"]}
      aria-pressed={app.playing}
      title="Space"
      onclick={() => app.toggle()}
    >
      {app.playing ? "Stop" : "Start"}
    </button>
    <span
      class="w-12 text-center text-sm text-slate-900 tabular-nums dark:text-slate-100"
      title="Bar and beat in this section"
    >
      {position}
    </span>
    <select class="field" aria-label="When the song ends" bind:value={app.loop}>
      <option value="song">Loop song</option>
      <option value="section">Loop section</option>
      <option value="once">Play once</option>
    </select>
    <button
      type="button"
      class={["btn select-none touch-none", app.fill && "btn-main"]}
      aria-pressed={app.fill}
      title="Hold for a drum fill, and to play steps set to fills. Or hold F."
      onpointerdown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        app.setFill(true);
      }}
      onlostpointercapture={() => app.setFill(false)}>Fill</button
    >
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <label class="label flex items-center gap-1.5">
      BPM
      <input
        type="number"
        min="20"
        max="300"
        class="field w-18 text-right tabular-nums"
        value={project.bpm}
        onchange={(event) => {
          const bpm = Number(event.currentTarget.value);
          if (bpm > 0) project.bpm = Math.min(300, Math.max(20, bpm));
          event.currentTarget.value = project.bpm;
        }}
      />
    </label>
    <select
      class="field"
      aria-label="Time signature"
      value={project.timeSignature}
      onchange={(event) => app.setTimeSignature(event.currentTarget.value)}
    >
      {#each TIME_SIGNATURES as signature (signature)}
        <option value={signature}>{signature}</option>
      {/each}
    </select>
    <select class="field" aria-label="Key" bind:value={project.key.root}>
      {#each ROOT_LABELS as name, root (root)}
        <option value={root}>{name}</option>
      {/each}
    </select>
    <select
      class="field"
      aria-label="Mode"
      value={project.key.mode}
      onchange={(event) => app.setMode(event.currentTarget.value)}
    >
      {#each Object.entries(MODES) as [id, mode] (id)}
        <option value={id}>{mode.name}</option>
      {/each}
    </select>
  </div>

  <div class="flex flex-wrap items-center gap-2 min-[1230px]:ml-auto">
    <button
      type="button"
      class="btn"
      disabled={!app.canUndo}
      title="Ctrl + Z"
      onclick={() => app.undo()}>Undo</button
    >
    <button
      type="button"
      class="btn"
      disabled={!app.canRedo}
      title="Ctrl + Shift + Z"
      onclick={() => app.redo()}>Redo</button
    >

    <Menu label="New" width="w-80">
      {#snippet children(close)}
        {#each [["New song, same tracks", "New chords, patterns and sections. Your devices, ranges and mix stay.", () => app.newSong({ keepTracks: true })], ["New song, new tracks", "Pad, bass, arp, melody and drums on the built-in sound.", () => app.newSong({ keepTracks: false })], ["Ambient drift, same tracks", "One section that writes new chords every pass, like the original Celest.", () => app.newDrift({ keepTracks: true })], ["Ambient drift, new tracks", "The same, starting from two pads and a sub.", () => app.newDrift({ keepTracks: false })], ["Blank", "One section and one chord track.", () => app.newBlank()]] as [name, detail, action] (name)}
          <button
            type="button"
            class={item}
            onclick={() => {
              action();
              close();
            }}
          >
            {name}
            <span class={about}>{detail}</span>
          </button>
        {/each}
      {/snippet}
    </Menu>

    <Menu label="File" width="w-72">
      {#snippet children(close)}
        <label class="label mb-2 block px-2.5">
          Name
          <input class="field mt-1 w-full" maxlength="80" bind:value={project.name} />
        </label>
        <button
          type="button"
          class={item}
          onclick={() => {
            app.exportMidi();
            close();
          }}
        >
          Export MIDI
          <span class={about}>The whole song, one track per part, for any DAW.</span>
        </button>
        <button
          type="button"
          class={item}
          onclick={() => {
            app.saveFile();
            close();
          }}>Save project</button
        >
        <button type="button" class={item} onclick={() => fileInput.click()}>
          Open project
        </button>
        <input
          bind:this={fileInput}
          type="file"
          accept=".json,application/json"
          class="hidden"
          aria-label="Project file"
          onchange={(event) => {
            app.openFile(event.currentTarget.files[0]);
            close();
          }}
        />
      {/snippet}
    </Menu>

    <Menu label="Settings" width="w-80">
      {#snippet children()}
        <div class="space-y-2">
          <Row label="Theme" for="theme-mode">
            <select
              id="theme-mode"
              class="field"
              value={app.themeMode}
              onchange={(event) => app.setTheme(event.currentTarget.value)}
            >
              <option value="auto">Auto</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </Row>
          <label class="label flex min-h-9 items-center justify-between gap-3">
            Show mixer
            <input
              type="checkbox"
              class="h-4 w-4"
              checked={app.showMixer}
              onchange={(event) => app.setShowMixer(event.currentTarget.checked)}
            />
          </label>
          <Row label="Middle C is" for="middle-c" hint="Kontakt and Ableton call it C3.">
            <select
              id="middle-c"
              class="field"
              value={app.middleC}
              onchange={(event) => app.setMiddleC(Number(event.currentTarget.value))}
            >
              <option value={4}>C4</option>
              <option value={3}>C3</option>
            </select>
          </Row>
          <Row label="Send MIDI clock to" for="clock-output">
            <select
              id="clock-output"
              class="field max-w-40"
              value={clockName}
              onchange={(event) => (project.clockOutput = event.currentTarget.value)}
            >
              <option value="">Nothing</option>
              {#each app.outputs as output (output.id)}
                <option value={output.name}>{output.name}</option>
              {/each}
            </select>
          </Row>
          {#if clockName}
            <DeviceTiming device={clockName} />
          {/if}
          <Slider
            label="Swing"
            hint="Pushes every other 16th later."
            bind:value={project.swing}
          />
          <Slider
            label="Humanize"
            hint="Loosens timing and velocity a little."
            bind:value={project.humanize}
          />
          {#if offline.status}
            <div class="label flex min-h-9 items-center justify-between gap-3">
              Works offline
              <span class="text-slate-900 dark:text-slate-100" role="status">
                {{ saving: "Saving...", ready: "Yes", failed: "Not right now" }[offline.status]}
              </span>
            </div>
          {/if}
          {#if offline.canInstall}
            <button type="button" class="btn w-full" onclick={() => offline.install()}>
              Install as an app
            </button>
          {/if}
        </div>
      {/snippet}
    </Menu>

    <button
      type="button"
      class="btn btn-danger"
      title="Stops playing and silences every MIDI channel"
      onclick={() => app.cutOffAllVoices()}>Cut off all voices</button
    >
  </div>
</header>
