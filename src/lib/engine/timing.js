// Lines things up by when they are heard, not by when they are sent.

// A sound card's clock is up to 60 ms out while it starts up.
const SETTLE = 250;
const READINGS = 48;
const STALE = 1000;

const middle = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Follows the sound card, to turn a moment on the page into audio time. */
export class AudioClock {
  constructor(context) {
    this.context = context;
    this.restart();
    context.addEventListener("statechange", () => this.restart());
  }

  restart() {
    this.since = this.context.state === "running" ? performance.now() : null;
    this.readings = [];
    this.lags = [];
    this.offset = null;
    this.lag = 0;
  }

  /** Take a reading. The more often this runs, the steadier the clock. */
  watch(now = performance.now()) {
    const { context } = this;
    const { currentTime } = context;
    if (this.since === null || !currentTime || now - this.since < SETTLE) return;

    if (now - this.last > STALE) {
      this.readings = [];
      this.lags = [];
    }
    this.last = now;

    const rendering = currentTime - now / 1000;
    const stamp = context.getOutputTimestamp?.();
    let heard = stamp?.performanceTime > 0 ? stamp.contextTime - stamp.performanceTime / 1000 : NaN;
    // Not every browser fills the stamp in, and some get it wrong.
    const believable = rendering - heard > -0.02 && rendering - heard < 1;
    if (!believable) heard = rendering - (context.outputLatency || context.baseLatency || 0);

    this.readings.push(heard);
    this.lags.push(rendering - heard);
    if (this.readings.length > READINGS) {
      this.readings.shift();
      this.lags.shift();
    }
    this.offset = middle(this.readings);
    // Audio is handed over in blocks, so this one jitters. Ignore small changes.
    const lag = Math.max(0, middle(this.lags));
    if (this.readings.length === 1 || Math.abs(lag - this.lag) > 0.003) this.lag = lag;
  }

  get settled() {
    return this.offset !== null;
  }

  /** The audio time that will be heard at this moment. */
  at(time) {
    const { currentTime, outputLatency = 0 } = this.context;
    const offset = this.offset ?? currentTime - performance.now() / 1000 - outputLatency;
    return time / 1000 + offset;
  }

  /** Milliseconds between handing a sound over and hearing it. */
  get latency() {
    return this.lag * 1000;
  }
}

/**
 * Holds MIDI until shortly before it is due. Once sent it can't be taken back,
 * so whatever is still here can simply be dropped when someone presses Stop.
 */
export class MidiQueue {
  /** send(output, bytes, time) */
  constructor(send) {
    this.send = send;
    this.waiting = [];
    this.sent = new Map();
    this.started = new Map();
  }

  /** kind: "on", "off", "param" or "clock". key: the note, for "on" and "off". */
  add({ output, bytes, kind, key, time }) {
    // A device's timing can change mid-note. It still never ends before it starts.
    if (kind === "on") this.started.set(key, time);
    else if (kind === "off") time = Math.max(time, (this.started.get(key) ?? 0) + 2);
    this.waiting.push({ output, bytes, kind, time });
  }

  /** Send everything due up to this moment. */
  flush(until) {
    const later = [];
    for (const message of this.waiting) {
      if (message.time > until) later.push(message);
      else this.release(message, message.time);
    }
    this.waiting = later;
  }

  release({ output, bytes }, time) {
    this.sent.set(output, Math.max(time, this.sent.get(output) ?? 0));
    this.send(output, bytes, time);
  }

  /** Send now, but behind everything this device already has coming. */
  last(output, bytes, now) {
    this.release({ output, bytes }, Math.max(now, (this.sent.get(output) ?? 0) + 1));
  }

  /** Drop notes and clock that have not gone out, but not endings or settings. */
  stop(now) {
    const { waiting } = this;
    this.waiting = [];
    for (const { output, bytes, kind } of waiting) {
      if (kind === "off" || kind === "param") this.last(output, bytes, now);
    }
  }
}
