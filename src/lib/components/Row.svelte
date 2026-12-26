<script>
  // A label on the left and one control on the right.
  let { label, for: target, hint = "", children } = $props();
</script>

<div class="flex min-h-9 items-center justify-between gap-3" title={hint || undefined}>
  <label for={target} class="label">{label}</label>
  {@render children()}
</div>
