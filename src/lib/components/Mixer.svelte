<script>
  import { onMount } from "svelte";
  import { app } from "#lib/app.svelte.js";
  import { isInternal } from "#lib/engine/params.js";
  import { DELAY_TIMES } from "#lib/engine/project.js";
  import Knob from "./Knob.svelte";
  import Strip from "./Strip.svelte";

  const project = $derived(app.project);
  const inside = $derived(project.tracks.filter(({ outputId }) => isInternal(outputId)));
  const outside = $derived(project.tracks.filter(({ outputId }) => !isInternal(outputId)));

  // Meters repaint every frame, so they skip Svelte and go straight to the page.
  const meters = new Map();
  const meter = (id) => (element) => {
    const state = { element, shown: 0 };
    meters.set(id, state);
    return { destroy: () => meters.get(id) === state && meters.delete(id) };
  };

  onMount(() => {
    let frame;
    const paint = () => {
      for (const [id, state] of meters) {
        const peak = app.router.audio.level(id);
        const next = Math.max(peak, state.shown * 0.9);
        const shown = next < 0.001 ? 0 : next;
        if (shown === state.shown) continue;
        state.shown = shown;
        // The same scale as the fader beside it: -60 to +10 dB.
        const share = shown ? (20 * Math.log10(shown) + 60) / 70 : 0;
        const top = 100 - Math.min(1, Math.max(0, share)) * 100;
        state.element.style.clipPath = `inset(${top.toFixed(1)}% 0 0 0)`;
      }
      frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  });

  const problems = {
    missing: "Not connected",
    blocked: "Permission denied",
    waiting: "Not connected yet",
  };
</script>

<section class="panel" aria-label="Mixer">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
    <h2 class="panel-title">Mixer</h2>
    <button type="button" class="btn" onclick={() => app.addInput()}>Add live input</button>
    <p class="min-w-0 flex-1 basis-72 text-xs text-slate-600 dark:text-slate-400">
      {#if outside.length}
        {outside.map(({ name }) => name).join(", ")}
        {outside.length > 1 ? "play" : "plays"} through MIDI, so there is no audio from
        {outside.length > 1 ? "them" : "it"} here. A live input can bring it in.
      {:else}
        A live input brings in a mic, an interface, or another app through a virtual audio cable.
      {/if}
    </p>
  </div>
  <div class="overflow-x-auto border-t border-slate-300 p-3 dark:border-slate-700/70">
    <div class="flex w-max gap-2">
      {#each inside as track (track.id)}
        <Strip
          name={track.name}
          colour={track.colour}
          sound={track.sound}
          owner={track}
          meter={meter(track.id)}
          bind:level={track.sound.volume}
          onselect={() => (app.trackId = track.id)}
        />
      {/each}

      {#each project.inputs as input (input.id)}
        {@const status = app.inputStatus[input.id] ?? "waiting"}
        {@const known = app.inputDevices.some(({ id }) => id === input.deviceId)}
        <Strip
          wide
          name={input.name}
          sound={input.sound}
          owner={input}
          meter={meter(input.id)}
          bind:level={input.sound.volume}
        >
          {#snippet head()}
            <div class="flex w-full gap-1">
              <input
                class="field h-7 min-w-0 flex-1 px-1.5 font-medium"
                aria-label="Input name"
                maxlength="40"
                bind:value={input.name}
              />
              <button
                type="button"
                class="btn h-7 w-7 px-0"
                aria-label={`Remove ${input.name}`}
                title="Remove"
                onclick={() => app.removeInput(input)}>×</button
              >
            </div>
            <select
              class="field h-7 w-full px-1 text-xs"
              aria-label={`${input.name} device`}
              value={input.deviceId}
              onchange={(event) => {
                const { value: deviceId, selectedOptions } = event.currentTarget;
                app.setInput(input, { deviceId, deviceName: selectedOptions[0].text });
              }}
            >
              {#if !known}
                <option value={input.deviceId}>{input.deviceName || "Default device"}</option>
              {/if}
              {#each app.inputDevices as device (device.id)}
                <option value={device.id}>{device.name}</option>
              {/each}
            </select>
            <select
              class="field h-7 w-full px-1 text-xs"
              aria-label={`${input.name} channels`}
              value={input.side}
              onchange={(event) => app.setInput(input, { side: event.currentTarget.value })}
            >
              <option value="stereo">Stereo</option>
              <option value="left">Left only</option>
              <option value="right">Right only</option>
            </select>
            {#if status !== "live"}
              <button
                type="button"
                class="w-full text-center text-xs text-amber-700 underline underline-offset-2 dark:text-amber-300"
                onclick={() => app.connectInput(input)}>{problems[status]}. Connect</button
              >
            {:else if input.mute}
              <span
                class="text-center text-xs text-slate-600 dark:text-slate-400"
                title="A mic near speakers can howl, so inputs start muted.">Live, muted</span
              >
            {:else}
              <span class="text-xs text-slate-600 dark:text-slate-400">Live</span>
            {/if}
          {/snippet}
        </Strip>
      {/each}

      <Strip name="Reverb" meter={meter("reverb")} bind:level={project.effects.reverb} />
      <Strip name="Delay" meter={meter("delay")} bind:level={project.effects.delay}>
        {#snippet knobs()}
          <select class="field h-7 w-full px-1 text-xs" aria-label="Delay time" bind:value={project.effects.time}>
            {#each Object.entries(DELAY_TIMES) as [steps, name] (steps)}
              <option value={Number(steps)}>{name}</option>
            {/each}
          </select>
          <Knob label="Repeats" of="Delay" max={90} rest={35} bind:value={project.effects.feedback} />
        {/snippet}
      </Strip>
      <Strip name="Master" meter={meter("master")} bind:level={project.effects.volume} />
    </div>
  </div>
</section>
