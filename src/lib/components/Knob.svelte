<script>
  let {
    label,
    value = $bindable(),
    min = 0,
    max = 100,
    rest = 0,
    format = (n) => `${n}`,
    of = "",
  } = $props();

  // A full turn takes this many pixels of dragging.
  const TRAVEL = 160;
  const SWEEP = 270;

  let grab = null;
  let active = $state(false);

  const share = $derived((value - min) / (max - min));
  const from = $derived((Math.max(min, Math.min(max, rest)) - min) / (max - min));

  const point = (at, radius) => {
    const angle = ((at * SWEEP - 135) * Math.PI) / 180;
    return [16 + radius * Math.sin(angle), 16 - radius * Math.cos(angle)];
  };
  const arc = (a, b) => {
    const [low, high] = a < b ? [a, b] : [b, a];
    const [x1, y1] = point(low, 12.5);
    const [x2, y2] = point(high, 12.5);
    return `M${x1} ${y1}A12.5 12.5 0 ${(high - low) * SWEEP > 180 ? 1 : 0} 1 ${x2} ${y2}`;
  };

  const set = (next) => (value = Math.round(Math.max(min, Math.min(max, next))));

  function drag(event) {
    if (!grab) return;
    const speed = ((max - min) / TRAVEL) * (event.shiftKey ? 0.25 : 1);
    grab.value = Math.max(min, Math.min(max, grab.value + (grab.y - event.clientY) * speed));
    grab.y = event.clientY;
    set(grab.value);
  }

  function press(event) {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };
    if (event.key === "Home") set(min);
    else if (event.key === "End") set(max);
    else if (by[event.key]) set(value + by[event.key]);
    else return;
    event.preventDefault();
  }
</script>

<div
  class="flex w-9 cursor-ns-resize touch-none flex-col items-center rounded select-none"
  role="slider"
  tabindex="0"
  aria-label={of ? `${of} ${label}` : label}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-valuetext={format(value)}
  title={`${label}: ${format(value)}. Drag up or down, double-click to reset.`}
  onpointerdown={(event) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grab = { y: event.clientY, value };
    active = true;
  }}
  onpointermove={drag}
  onpointerup={() => {
    grab = null;
    active = false;
  }}
  onpointercancel={() => {
    grab = null;
    active = false;
  }}
  ondblclick={() => set(rest)}
  onkeydown={press}
>
  <svg viewBox="0 0 32 32" class="h-7 w-7" aria-hidden="true">
    <path d={arc(0, 1)} fill="none" stroke-width="3" class="stroke-slate-300 dark:stroke-slate-700" />
    {#if Math.abs(share - from) > 0.001}
      <path d={arc(from, share)} fill="none" stroke-width="3" class="stroke-cyan-600 dark:stroke-cyan-400" />
    {/if}
    <line
      x1={point(share, 4)[0]}
      y1={point(share, 4)[1]}
      x2={point(share, 9)[0]}
      y2={point(share, 9)[1]}
      stroke-width="2.5"
      stroke-linecap="round"
      class="stroke-slate-700 dark:stroke-slate-200"
    />
  </svg>
  <span
    class={[
      "max-w-full text-[11px] leading-4 whitespace-nowrap tabular-nums",
      active ? "text-slate-900 dark:text-slate-100" : "text-slate-600 dark:text-slate-400",
    ]}>{active ? format(value) : label}</span
  >
</div>
