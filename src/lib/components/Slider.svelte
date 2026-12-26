<script>
  let {
    label,
    value = $bindable(),
    min = 0,
    max = 100,
    step = 1,
    format = (n) => n,
    hint = "",
  } = $props();
  const id = $props.id();
</script>

<div
  class="grid min-h-8 grid-cols-[minmax(0,1fr)_minmax(5rem,8.5rem)_3.25rem] items-center gap-3"
  title={hint || undefined}
>
  <label for={id} class="label">{label}</label>
  <input {id} type="range" {min} {max} {step} bind:value class="w-full" />
  <span class="text-right text-sm whitespace-nowrap text-slate-900 tabular-nums dark:text-slate-100">
    {format(value)}
  </span>
</div>
