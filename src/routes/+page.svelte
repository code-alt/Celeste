<script>
  import { onMount } from "svelte";
  import { app } from "#lib/app.svelte.js";
  import Mixer from "#lib/components/Mixer.svelte";
  import NowPlaying from "#lib/components/NowPlaying.svelte";
  import PatternEditor from "#lib/components/PatternEditor.svelte";
  import SavePrompt from "#lib/components/SavePrompt.svelte";
  import SectionEditor from "#lib/components/SectionEditor.svelte";
  import SongGrid from "#lib/components/SongGrid.svelte";
  import TrackPanel from "#lib/components/TrackPanel.svelte";
  import TransportBar from "#lib/components/TransportBar.svelte";
  import { offline } from "#lib/offline.svelte.js";

  onMount(() => {
    offline.start();
    return app.mount();
  });

  const isTyping = (target) =>
    target.matches?.("input:not([type=range], [type=checkbox]), select, textarea");

  function shortcuts(event) {
    if (app.replacing || isTyping(event.target)) return;
    const command = event.ctrlKey || event.metaKey;

    if (command && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) app.redo();
      else app.undo();
    } else if (command && event.key.toLowerCase() === "y") {
      event.preventDefault();
      app.redo();
    } else if (command || event.altKey) {
      return;
    } else if (event.code === "Space") {
      // Leave Space alone for anyone moving through the page by keyboard.
      const free =
        event.target === document.body ||
        event.target.matches?.("[type=range], [role=slider], [data-board]");
      if (event.defaultPrevented || !free) return;
      event.preventDefault();
      app.toggle();
    } else if (event.code === "KeyF") {
      if (!event.repeat) app.setFill(true);
    } else if (/^[1-9]$/.test(event.key)) {
      const section = app.project.sections[Number(event.key) - 1];
      if (section) app.launch(section.id);
    }
  }

  const endFill = () => app.fill && app.setFill(false);

  function drop(event) {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    app.dropFiles([...event.dataTransfer.files]);
  }

  /** The browser shows its own message. It doesn't let pages write one. */
  function leaving(event) {
    if (!offline.reloading && app.hasUnsavedChanges()) event.preventDefault();
  }

  /** A clicked button keeps focus, which would steal Space from Start and Stop. */
  function letGo(event) {
    const control = event.target.closest?.("button, input[type=checkbox]");
    if (control) setTimeout(() => control.blur());
  }
</script>

<svelte:window
  onkeydown={shortcuts}
  onkeyup={(event) => event.code === "KeyF" && endFill()}
  onblur={endFill}
  onbeforeunload={leaving}
  onpointerup={letGo}
  ondragover={(event) => event.preventDefault()}
  ondrop={drop}
/>

<div class="mx-auto flex max-w-[1800px] flex-col gap-2.5 p-2.5">
  <TransportBar />

  {#if app.notice}
    <div
      class="panel flex items-center justify-between gap-3 px-3 py-2 text-sm text-amber-700 dark:text-amber-300"
      role="status"
    >
      {app.notice}
      <button type="button" class="btn h-8" onclick={() => (app.notice = "")}>Dismiss</button>
    </div>
  {/if}

  <!-- Held back while playing, so the page never jumps mid-song. -->
  {#if offline.update && !app.playing}
    <div
      class="panel flex items-center justify-between gap-3 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
      role="status"
    >
      A new version of Celeste is ready. Your project will still be here.
      <span class="flex gap-2">
        <button type="button" class="btn h-8" onclick={() => (offline.update = false)}>Later</button>
        <button type="button" class="btn btn-main h-8" onclick={() => offline.useNewVersion()}>
          Reload
        </button>
      </span>
    </div>
  {/if}

  <main class="grid items-start gap-2.5 min-[1000px]:grid-cols-[minmax(0,1fr)_340px]">
    <div class="flex min-w-0 flex-col gap-2.5">
      <NowPlaying />
      <SongGrid />
      {#if app.track}
        <PatternEditor />
      {/if}
      <SectionEditor />
    </div>
    {#if app.track}
      <!-- Out of the flow on wide screens, so a long panel scrolls inside itself
           instead of pushing the mixer away from the column beside it. -->
      <div class="min-[1000px]:relative min-[1000px]:self-stretch">
        <div class="min-[1000px]:absolute min-[1000px]:inset-0"><TrackPanel /></div>
      </div>
    {:else}
      <p class="panel label p-3">Add a track to start.</p>
    {/if}
  </main>
  {#if app.showMixer}
    <Mixer />
  {/if}
</div>

{#if app.replacing}
  <SavePrompt />
{/if}
