// The clock. Every tick it looks a little way ahead, asks the performer for the
// steps that fall inside that window, and hands them over with exact timestamps.
// Ticks can be late or uneven without moving a single note. Every time in here is
// when something should be heard; the router works out when to send it.

import { NoteLedger, routesFor } from "./ledger.js";
import { Performer } from "./performer.js";

const TICK = 25;
// Stay close to the present while someone might press Stop or change something,
// and keep more in hand when hidden.
const LOOKAHEAD = 120;
const LOOKAHEAD_HIDDEN = 400;
// Behind by more than this means the computer slept. Pick up from now instead
// of firing everything we missed at once.
const TOO_LATE = 150;
const START_DELAY = 60;

const CLOCK = 0xf8;
const CLOCK_START = 0xfa;
const CLOCK_STOP = 0xfc;

export class Transport {
  /**
   * router: a Router, or anything with its prepare, play, clock, flush and stop.
   * onFrame(frame, time, messages) runs ahead of time, when a step is scheduled.
   */
  constructor({ getProject, router, onFrame, onEnd, onChords, nextSeed }) {
    this.getProject = getProject;
    this.router = router;
    this.onFrame = onFrame;
    this.onEnd = onEnd;
    this.performer = new Performer(getProject, { onChords, nextSeed });
    this.ledger = new NoteLedger();
    this.playing = false;
  }

  get loop() {
    return this.performer.loop;
  }

  set loop(value) {
    this.performer.loop = value;
  }

  stepLength() {
    return 15000 / Math.min(300, Math.max(20, Number(this.getProject().bpm) || 120));
  }

  start(index = 0) {
    if (this.playing) return;
    this.performer.start(index);
    this.ledger = new NoteLedger();
    this.playing = true;
    this.finishing = null;
    this.position = 0;
    const now = performance.now();
    this.time = now + START_DELAY + this.router.prepare(now);
    this.router.clock(CLOCK_START, this.time - 3);
    this.startTicking();
    this.holdAwake();
    this.tick();
  }

  /** Fill trigs play for as long as this is on. */
  set fill(value) {
    this.performer.fill = value;
  }

  set knobs(value) {
    this.performer.knobs = value;
  }

  queue(index) {
    this.performer.queue(index);
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.stopTicking();
    this.releaseAwake?.();
    this.router.stop(this.ledger.releaseAll(this.position), CLOCK_STOP, performance.now());
  }

  startTicking() {
    if (this.worker === undefined) {
      try {
        this.worker = new Worker(new URL("./clock.worker.js", import.meta.url), {
          type: "module",
        });
        this.worker.onmessage = () => this.tick();
        // A file that won't load fails here, not above.
        this.worker.onerror = () => {
          this.worker = null;
          if (this.playing) this.startTicking();
        };
      } catch {
        this.worker = null;
      }
    }
    if (this.worker) this.worker.postMessage(TICK);
    else this.timer = setInterval(() => this.tick(), TICK);
  }

  stopTicking() {
    this.worker?.postMessage(0);
    clearInterval(this.timer);
  }

  /** Chrome may freeze quiet background tabs. Holding a lock says we are busy. */
  holdAwake() {
    navigator.locks
      ?.request(
        `celeste-playing-${Math.random()}`,
        () =>
          this.playing
            ? new Promise((resolve) => (this.releaseAwake = resolve))
            : undefined,
      )
      .catch(() => {});
  }

  tick() {
    if (!this.playing) return;
    const now = performance.now();
    const ahead = document.hidden ? LOOKAHEAD_HIDDEN : LOOKAHEAD;
    const lead = this.router.prepare(now);

    if (this.finishing !== null) {
      this.router.flush(now + ahead);
      if (now >= this.finishing) {
        this.stop();
        this.onEnd?.();
      }
      return;
    }

    if (this.time - lead < now - TOO_LATE) this.time = now + lead + 10;
    // Notes nudged ahead of their step need that much more notice.
    const horizon = now + ahead + lead + this.performer.early * this.stepLength();
    while (this.finishing === null && this.time < horizon) this.schedule();
    this.router.flush(now + ahead);
  }

  schedule() {
    const frame = this.performer.next();
    const length = this.stepLength();
    const timeOf = (position) => this.time + (position - this.position) * length;

    if (frame.ended) {
      for (const message of this.ledger.releaseAll(this.position)) {
        this.router.play(message, timeOf(message.position));
      }
      this.finishing = this.time + this.router.tail;
      return;
    }

    const messages = this.ledger.step(
      this.position,
      frame.events,
      routesFor(this.getProject()),
      this.performer.early,
    );
    for (const message of messages) {
      message.time = timeOf(message.position);
      this.router.play(message, message.time);
    }
    // 24 pulses to the quarter note is 6 to the 16th.
    for (let pulse = 0; pulse < 6; pulse++) {
      this.router.clock(CLOCK, timeOf(this.position + pulse / 6));
    }
    this.onFrame?.(frame, this.time, messages);
    this.position++;
    this.time += length;
  }

  destroy() {
    this.stop();
    this.worker?.terminate();
    this.worker = undefined;
  }
}
