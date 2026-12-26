<script>
  let { label, width = "w-72", children } = $props();
  let open = $state(false);
  let root;

  const close = () => (open = false);
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && !root.contains(event.target)) close();
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") close();
  }}
/>

<div class="sm:relative" bind:this={root}>
  <button
    type="button"
    class="btn"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    {label}
  </button>
  {#if open}
    <div
      class={[
        "absolute right-2.5 z-30 mt-1.5 max-w-[calc(100vw-20px)] rounded-lg border border-slate-300 bg-white p-3 shadow-xl sm:right-0 dark:border-slate-700 dark:bg-slate-950",
        width,
      ]}
    >
      {@render children(close)}
    </div>
  {/if}
</div>
