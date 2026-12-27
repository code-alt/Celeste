<script>
  // Lines one MIDI device up with everything else. Kept per device, not per project.
  import { app } from "#lib/app.svelte.js";
  import Row from "./Row.svelte";
  import Slider from "./Slider.svelte";

  let { device } = $props();
  const id = $props.id();
  const timing = $derived(app.timingOf(device));
</script>

<Row label="Heard" for={id} hint="A live input adds a delay of its own, so the device is cued earlier.">
  <select
    {id}
    class="field"
    value={timing.heard}
    onchange={(event) => app.setTiming(device, { heard: event.currentTarget.value })}
  >
    <option value="direct">Directly</option>
    <option value="input">Through a live input</option>
  </select>
</Row>
<Slider
  label="Timing"
  min={-250}
  max={250}
  format={(ms) => `${ms > 0 ? "+" : ""}${ms} ms`}
  bind:value={() => timing.ms, (ms) => app.setTiming(device, { ms })}
/>
<p class="text-xs text-slate-600 dark:text-slate-400">
  Lower Timing if {device} sounds late, or raise it if it sounds early.
</p>
