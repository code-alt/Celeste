<script>
  // Asks before a new or opened project takes the place of one with unsaved changes.
  import { app } from "#lib/app.svelte.js";

  let dialog;

  $effect(() => dialog.showModal());

  async function answer(save) {
    const next = app.replacing;
    app.replacing = null;
    // If saving fails, the project stays where it is.
    if (save) await app.saveFile();
    next();
  }
</script>

<dialog
  bind:this={dialog}
  class="m-auto w-96 max-w-[calc(100vw-20px)] rounded-lg border border-slate-300 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-black/50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
  aria-labelledby="save-prompt"
  onclose={() => (app.replacing = null)}
>
  <h2 id="save-prompt" class="font-medium wrap-break-word">
    Save "{app.project.name || "Untitled"}" first?
  </h2>
  <p class="label mt-1.5">It has changes that aren't in a project file yet.</p>
  <div class="mt-4 flex flex-wrap justify-end gap-2">
    <button type="button" class="btn" onclick={() => dialog.close()}>Cancel</button>
    <button type="button" class="btn" onclick={() => answer(false)}>Don't save</button>
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="btn btn-main" autofocus onclick={() => answer(true)}>Save</button>
  </div>
</dialog>
