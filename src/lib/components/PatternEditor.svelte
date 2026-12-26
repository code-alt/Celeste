<script>
  import { app } from "#lib/app.svelte.js";
  import { shortCondition } from "#lib/engine/conditions.js";
  import {
    clonePattern,
    infoOf,
    lengthOf,
    listNotes,
    noteAt,
    placeNote,
    removeNote,
    roomAt,
    setInfo,
  } from "#lib/engine/notes.js";
  import { DRUM_FEELS, LANES, PATTERN_BARS, SLOTS } from "#lib/engine/patterns.js";
  import { clamp } from "#lib/engine/theory.js";
  import StepMenu from "./StepMenu.svelte";

  const LONG_PRESS = 450;

  const track = $derived(app.track);
  const pattern = $derived(app.pattern);
  const lanes = $derived(LANES[track.role]);
  const held = $derived(track.role === "chords" && track.held);
  const drums = $derived(track.role === "drums");
  const steps = $derived(pattern ? pattern.bars * app.meter.stepsPerBar : 0);
  const others = $derived(SLOTS.filter((slot) => slot !== app.slot));
  // A single lane gets a taller row, which is easier to grab.
  const rowHeight = $derived(lanes.length === 1 ? 2.5 : 1.5);
  const playhead = $derived(
    app.frame?.sectionId === app.section.id && steps
      ? app.frame.stepInSection % steps
      : -1,
  );
  const notes = $derived(pattern && !held ? listNotes(pattern) : []);

  // Shade alternate beat groups so the grid is readable at a glance.
  const stripes = $derived.by(() => {
    const out = [];
    for (let at = 0; at < steps; ) {
      app.meter.groups.forEach((size, i) => {
        if (i % 2 === 1) out.push({ at, size });
        at += size;
      });
    }
    return out;
  });
  const percent = (n) => `${(n / steps) * 100}%`;

  let board = $state(null);
  let scroller = $state(null);
  let gesture = null;
  let over = $state(null);
  let menu = $state(null);
  /** Where the arrow keys are, once someone uses them. */
  let cursor = $state(null);

  $effect(() => {
    // Another track, section or pattern is another grid.
    void [app.track?.id, app.section.id, app.slot];
    menu = null;
    cursor = null;
  });

  function find(event) {
    const box = board.getBoundingClientRect();
    const x = clamp(((event.clientX - box.left) / box.width) * steps, 0, steps - 0.001);
    const row = Math.floor(((event.clientY - box.top) / box.height) * lanes.length);
    const step = Math.floor(x);
    const lane = lanes[clamp(row, 0, lanes.length - 1)].id;
    const note = noteAt(pattern, lane, step);
    const grip = Math.min(0.4, 9 / (box.width / steps));
    const edge = !drums && note && x > note.step + note.length - grip;
    return { lane, step, note, edge };
  }

  /** Redo the whole gesture from where it began, so nothing is lost by passing over it. */
  function rework(change) {
    const next = clonePattern(gesture.before);
    change(next);
    gesture.track.patterns[gesture.slot] = next;
  }

  function begin(event) {
    if (event.button !== 0) return;
    cursor = null;
    if (menu) {
      menu = null;
      return;
    }
    const at = find(event);
    const touch = event.pointerType === "touch";
    const level = event.shiftKey ? 3 : event.altKey ? 1 : 2;
    gesture = {
      ...at,
      touch,
      level,
      asked: event.shiftKey || event.altKey,
      track,
      slot: app.slot,
      before: clonePattern($state.snapshot(pattern)),
      last: at.step,
      moved: false,
      x: event.clientX,
      y: event.clientY,
      kind: "draw",
    };
    app.hold();
    board.setPointerCapture(event.pointerId);

    if (touch) gesture.timer = setTimeout(() => openMenu(event), LONG_PRESS);
    if (drums || event.ctrlKey || event.metaKey) {
      const now = pattern.lanes[at.lane][at.step];
      gesture.kind = "paint";
      gesture.paint = now && (!gesture.asked || now === level) ? 0 : level;
      // A finger might be about to scroll, so wait and see.
      if (!touch) paint(at.lane, at.step);
    } else if (at.edge) gesture.kind = "stretch";
    else if (at.note) gesture.kind = "move";
    else if (touch) gesture.kind = "tap";
    else rework((next) => placeNote(next, at.lane, at.step, { level }));
  }

  function paint(lane, step) {
    if (!gesture.paint) removeNote(pattern, lane, step);
    else if (pattern.lanes[lane][step]) pattern.lanes[lane][step] = gesture.paint;
    else placeNote(pattern, lane, step, { level: gesture.paint });
  }

  function drag(event) {
    if (!gesture) {
      over = event.pointerType === "touch" ? null : find(event);
      return;
    }
    const at = find(event);
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
      clearTimeout(gesture.timer);
    }
    const same = at.step === gesture.last && at.lane === gesture.lastLane;
    if (same) return;
    const from = gesture.last;
    gesture.last = at.step;
    gesture.lastLane = at.lane;
    const { kind, lane, step, note } = gesture;
    if (at.step === step && at.lane === lane && !gesture.moved) return;
    gesture.moved = true;

    if (kind === "paint" && !gesture.touch) {
      // Quick strokes skip cells between events, so fill them in.
      const way = at.step < from ? -1 : 1;
      for (let i = from; i !== at.step + way; i += way) paint(at.lane, i);
    } else if (kind === "draw") {
      const first = Math.min(step, at.step);
      const length = Math.abs(at.step - step) + 1;
      rework((next) => placeNote(next, lane, first, { level: gesture.level, length }));
    } else if (kind === "stretch") {
      const { before } = gesture;
      const length = Math.max(1, at.step - note.step + 1);
      const level = before.lanes[lane][note.step];
      rework((next) =>
        placeNote(next, lane, note.step, { ...infoOf(before, lane, note.step), level, length }),
      );
    } else if (kind === "move") {
      const { before } = gesture;
      const target = clamp(note.step + at.step - step, 0, steps - 1);
      const level = before.lanes[lane][note.step];
      const info = infoOf(before, lane, note.step);
      rework((next) => {
        removeNote(next, lane, note.step);
        placeNote(next, at.lane, target, { ...info, level });
      });
    }
  }

  function finish() {
    if (!gesture) return;
    clearTimeout(gesture.timer);
    const { kind, lane, step, note, moved, touch, level, asked } = gesture;
    if (!moved) {
      if (kind === "move") {
        const now = pattern.lanes[lane][note.step];
        if (asked) pattern.lanes[lane][note.step] = now === level ? 2 : level;
        else removeNote(pattern, lane, note.step);
      } else if (kind === "tap") placeNote(pattern, lane, step, { level });
      else if (kind === "paint" && touch) paint(lane, step);
    }
    gesture = null;
    app.letGo();
  }

  function cancel() {
    if (!gesture) return;
    clearTimeout(gesture.timer);
    gesture.track.patterns[gesture.slot] = gesture.before;
    gesture = null;
    app.letGo();
  }

  function openMenu(event) {
    event.preventDefault?.();
    cancel();
    over = null;
    const at = find(event);
    menu = { lane: at.lane, step: at.note?.step ?? at.step, x: event.clientX, y: event.clientY };
  }

  // --- Keyboard --------------------------------------------------------------

  function moveCursor(rows, by) {
    const now = cursor ?? { row: 0, step: 0 };
    cursor = {
      row: clamp(now.row + rows, 0, lanes.length - 1),
      step: clamp(now.step + by, 0, steps - 1),
    };
    const x = (cursor.step / steps) * board.offsetWidth;
    if (x < scroller.scrollLeft) scroller.scrollLeft = x;
    else if (x > scroller.scrollLeft + scroller.clientWidth - 110) {
      scroller.scrollLeft = x - scroller.clientWidth + 110;
    }
  }

  function press(event) {
    if (event.key === "Escape") cancel();
    if (event.ctrlKey || event.metaKey) return;
    const arrows = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    const arrow = arrows[event.key];
    if (!arrow && !cursor) return;
    const lane = lanes[cursor?.row ?? 0].id;
    const note = cursor && noteAt(pattern, lane, cursor.step);

    if (arrow && event.shiftKey && arrow[1] && note && !drums) {
      const length = clamp(note.length + arrow[1], 1, roomAt(pattern, lane, note.step));
      setInfo(pattern, lane, note.step, { ...infoOf(pattern, lane, note.step), length });
    } else if (arrow) moveCursor(...arrow);
    else if (event.key === "Enter") {
      if (note) removeNote(pattern, lane, note.step);
      else placeNote(pattern, lane, cursor.step);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (note) removeNote(pattern, lane, note.step);
    } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      const box = board.getBoundingClientRect();
      menu = {
        lane,
        step: note?.step ?? cursor.step,
        x: box.left + (cursor.step / steps) * box.width,
        y: box.top + ((cursor.row + 1) / lanes.length) * box.height,
      };
    } else return;
    event.preventDefault();
  }

  const strength = ["off", "soft", "normal", "accent"];
  const spoken = $derived.by(() => {
    if (!cursor || !pattern) return "";
    const { id, label } = lanes[cursor.row];
    const note = noteAt(pattern, id, cursor.step);
    const state = note
      ? `${strength[pattern.lanes[id][note.step]]}, ${note.length} step${note.length > 1 ? "s" : ""}`
      : "empty";
    return `${label}, step ${cursor.step + 1}: ${state}`;
  });

  /** What a note says on itself: when it plays, how often, how many times. */
  function caption({ info }) {
    return [
      info.when && shortCondition(info.when),
      info.chance !== undefined && `${info.chance}%`,
      info.roll > 1 && `×${info.roll}`,
    ]
      .filter(Boolean)
      .join(" ");
  }
</script>

<section class="panel" aria-label="Pattern">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
    <h2 class="panel-title">
      {track.name} in {app.section.name}
    </h2>
    <div class="flex" role="group" aria-label="Which pattern plays">
      <button
        type="button"
        class="segment"
        aria-pressed={!app.slot}
        onclick={() => app.setPart(app.section.id, track.id, null)}>Off</button
      >
      {#if held}
        <button
          type="button"
          class="segment"
          aria-pressed={Boolean(app.slot)}
          onclick={() => app.setPart(app.section.id, track.id, "A")}>On</button
        >
      {:else}
        {#each SLOTS as slot (slot)}
          <button
            type="button"
            class="segment"
            aria-pressed={app.slot === slot}
            onclick={() => app.setPart(app.section.id, track.id, slot)}>{slot}</button
          >
        {/each}
      {/if}
    </div>
    {#if track.role === "chords"}
      <label class="label flex items-center gap-1.5">
        Play as
        <select
          class="field"
          value={String(track.held)}
          onchange={(event) => (track.held = event.currentTarget.value === "true")}
        >
          <option value="true">Held chords</option>
          <option value="false">Rhythm</option>
        </select>
      </label>
    {/if}
    {#if pattern && !held}
      <label class="label flex items-center gap-1.5">
        Bars
        <select
          class="field"
          value={pattern.bars}
          onchange={(event) => app.setPatternBars(Number(event.currentTarget.value))}
        >
          {#each PATTERN_BARS as bars (bars)}
            <option value={bars}>{bars}</option>
          {/each}
        </select>
      </label>
    {/if}
  </div>

  {#if !pattern}
    <p class="label border-t border-slate-300 p-3 dark:border-slate-700/70">
      Off in this section. Pick {held ? "On" : "a pattern"} to bring it in.
    </p>
  {:else if held}
    <p class="label border-t border-slate-300 p-3 dark:border-slate-700/70">
      Each chord rings for its full length. Switch to Rhythm to play it in steps.
    </p>
  {:else}
    <div class="border-t border-slate-300 p-3 dark:border-slate-700/70">
      <div class="overflow-x-auto pb-1" bind:this={scroller}>
        <div class="flex" style:min-width={`${4.25 + steps * 1.3}rem`}>
          <div class="pinned z-20 w-17 flex-none">
            {#each lanes as lane (lane.id)}
              <span
                class="flex items-center pr-2 text-xs text-slate-600 dark:text-slate-400"
                style:height={`${rowHeight}rem`}
              >
                {lane.label}
              </span>
            {/each}
          </div>
          <!-- Arrow keys move around the grid, so it is one stop for Tab, not hundreds. -->
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div
            bind:this={board}
            class="relative flex-1 rounded-sm bg-slate-100 select-none dark:bg-slate-900"
            style:height={`${lanes.length * rowHeight}rem`}
            style:cursor={over?.edge ? "ew-resize" : "pointer"}
            role="application"
            tabindex="0"
            data-board
            aria-label={`${track.name} steps. Arrow keys move, Enter adds or removes a note, Shift with left or right changes its length.`}
            onpointerdown={begin}
            onpointermove={drag}
            onpointerup={finish}
            onpointercancel={cancel}
            onpointerleave={() => (over = null)}
            oncontextmenu={openMenu}
            onkeydown={press}
            onblur={() => (cursor = null)}
          >
            {#each stripes as { at, size } (at)}
              <div
                class="absolute inset-y-0 bg-slate-200 dark:bg-slate-800"
                style:left={percent(at)}
                style:width={percent(size)}
              ></div>
            {/each}
            {#each { length: steps } as _, step (step)}
              {#if step > 0}
                <div
                  class={[
                    "absolute inset-y-0",
                    step % app.meter.stepsPerBar === 0
                      ? "-ml-px w-0.5 bg-slate-400 dark:bg-slate-600"
                      : "w-px bg-white dark:bg-[#010309]",
                  ]}
                  style:left={percent(step)}
                ></div>
              {/if}
            {/each}
            {#each lanes.slice(1) as lane, row (lane.id)}
              <div
                class="absolute inset-x-0 h-px bg-white dark:bg-[#010309]"
                style:top={`${(row + 1) * rowHeight}rem`}
              ></div>
            {/each}
            {#if playhead >= 0}
              <div
                class="pointer-events-none absolute inset-y-0 bg-cyan-500/30"
                style:left={percent(playhead)}
                style:width={percent(1)}
              ></div>
            {/if}
            {#if over && !over.note}
              <div
                class="pointer-events-none absolute rounded-sm outline outline-slate-400 dark:outline-slate-500"
                style:left={percent(over.step)}
                style:width={percent(1)}
                style:top={`${lanes.findIndex(({ id }) => id === over.lane) * rowHeight}rem`}
                style:height={`${rowHeight}rem`}
              ></div>
            {/if}
            {#each notes as note}
              {@const ringing =
                playhead >= note.step && playhead < note.step + note.length && !note.info.silent}
              <div
                class={[
                  "absolute flex touch-none items-center overflow-hidden rounded-sm border px-1 text-[11px] leading-none font-medium whitespace-nowrap",
                  note.info.silent
                    ? "border-dashed text-slate-900 dark:text-slate-100"
                    : "border-transparent",
                  note.level === 1 ? "text-slate-950 dark:text-white" : "text-slate-950",
                  ringing && "outline-2 -outline-offset-1 outline-slate-900 dark:outline-white",
                  menu?.lane === note.lane &&
                    menu.step === note.step &&
                    "ring-2 ring-cyan-600 dark:ring-white",
                ]}
                data-note-at={`${note.lane}:${note.step}`}
                style:left={`calc(${percent(Math.max(0, note.step + (note.info.nudge ?? 0) / 100))} + 1px)`}
                style:width={`calc(${percent(note.length)} - 2px)`}
                style:top={`calc(${note.row * rowHeight}rem + 1px)`}
                style:height={`calc(${rowHeight}rem - 2px)`}
                style:border-color={note.info.silent ? track.colour : null}
                style:background={note.info.silent
                  ? "transparent"
                  : `color-mix(in srgb, ${track.colour} ${[0, 40, 75, 100][note.level]}%, transparent)`}
              >
                {caption(note)}
                {#if note.info.locks}
                  <span
                    class="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-slate-950 dark:ring-1 dark:ring-white/70"
                  ></span>
                {/if}
              </div>
            {/each}
            {#if cursor}
              <div
                class="pointer-events-none absolute rounded-sm outline-2 outline-cyan-600 dark:outline-cyan-300"
                style:left={percent(cursor.step)}
                style:width={percent(1)}
                style:top={`${cursor.row * rowHeight}rem`}
                style:height={`${rowHeight}rem`}
              ></div>
            {/if}
          </div>
        </div>
      </div>
      <p class="sr-only" aria-live="polite">{spoken}</p>
      <p class="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
        {#if drums}
          Click or drag to draw.
        {:else}
          Click to add or remove a note, and drag its right edge to hold it longer.
        {/if}
        <span class="pointer-coarse:hidden">Right-click</span>
        <span class="hidden pointer-coarse:inline">Press and hold</span>
        a step for conditions, rolls and parameter locks.
        {#if track.role === "bass"}
          Notes follow the chord, and Lead-in steps toward the next one.
        {:else if track.role === "melody"}
          Numbers are steps of the {track.follow === "key"
            ? "key, and strong beats land on the chord"
            : "scale, counted from each chord's root"}.
        {/if}
      </p>

      <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn" onclick={() => app.generatePattern()}>
            Generate
          </button>
          <button type="button" class="btn" onclick={() => app.varyPattern()}>Vary</button>
          <button type="button" class="btn" onclick={() => app.clearPattern()}>Clear</button>
        </div>
        <label class="label flex items-center gap-2">
          Density
          <input
            type="range"
            min="0"
            max="100"
            class="w-28"
            bind:value={track.density}
          />
        </label>
        {#if drums}
          <label class="label flex items-center gap-1.5">
            Feel
            <select class="field" bind:value={track.feel}>
              {#each Object.entries(DRUM_FEELS) as [id, name] (id)}
                <option value={id}>{name}</option>
              {/each}
            </select>
          </label>
        {/if}
        <div class="flex items-center gap-1.5">
          <span class="label">Copy {app.slot} to</span>
          <div class="flex">
            {#each others as slot (slot)}
              <button
                type="button"
                class="segment"
                aria-label={`Copy to ${slot} and use it here`}
                title={`Copy to ${slot} and use it here`}
                onclick={() => app.copyPattern(slot)}>{slot}</button
              >
            {/each}
          </div>
        </div>
      </div>
    </div>
    {#if menu}
      <StepMenu {pattern} {...menu} onclose={() => (menu = null)} />
    {/if}
  {/if}
</section>
