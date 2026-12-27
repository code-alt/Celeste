import assert from "node:assert/strict";
import test from "node:test";
import { AudioClock, MidiQueue } from "#lib/engine/timing.js";

/** A sound card that is `latency` seconds behind and works in 10 ms blocks. */
function soundCard({ latency, stamp = true, startedAt = performance.now() - 5000 }) {
  let now = performance.now();
  const listeners = [];
  const card = {
    state: "running",
    latency,
    outputLatency: latency,
    get currentTime() {
      return Math.max(0, Math.floor((now - startedAt) / 10) / 100);
    },
    getOutputTimestamp: () =>
      stamp
        ? { contextTime: (now - startedAt) / 1000 - card.latency, performanceTime: now }
        : { contextTime: 0, performanceTime: 0 },
    addEventListener: (_, listener) => listeners.push(listener),
    set(state) {
      card.state = state;
      for (const listener of listeners) listener();
    },
  };
  const clock = new AudioClock(card);
  clock.since = startedAt;
  const run = (ms) => {
    for (const end = now + ms; now < end; now += 25) clock.watch(now);
  };
  /** When a sound cued for `time` is really heard, compared with `time`. */
  const error = (time) => (clock.at(time) + card.latency) * 1000 + startedAt - time;
  return { card, clock, run, error, now: () => now };
}

test("sounds are heard when they should be, however slow the sound card is", () => {
  for (const latency of [0.005, 0.06, 0.25]) {
    const { clock, run, error, now } = soundCard({ latency });
    run(25);
    assert.ok(clock.settled);
    assert.ok(Math.abs(error(now() + 100)) < 1, `${latency}: ${error(now() + 100)}`);
    run(3000);
    assert.ok(Math.abs(error(now() + 100)) < 1);
    assert.ok(Math.abs(clock.latency - latency * 1000) < 11);
  }
});

test("without a usable timestamp it falls back to the reported latency", () => {
  const { run, error, now } = soundCard({ latency: 0.06, stamp: false });
  run(2000);
  assert.ok(Math.abs(error(now() + 100)) < 11);
});

test("changing headphones mid-song is picked up", () => {
  const { card, run, error, now } = soundCard({ latency: 0.02 });
  run(2000);
  card.latency = 0.2;
  run(1500);
  assert.ok(Math.abs(error(now() + 100)) < 1);
});

test("the clock does not trust a sound card that has only just started", () => {
  const { card, clock, run } = soundCard({ latency: 0.06 });
  run(500);
  card.set("suspended");
  assert.equal(clock.settled, false);
  run(500);
  assert.equal(clock.settled, false);
});

const queue = () => {
  const sent = [];
  return { sent, queue: new MidiQueue((output, [name], time) => sent.push({ output, name, time })) };
};
const names = (sent) => sent.map(({ name }) => name).join(" ");

test("MIDI waits until it is nearly due", () => {
  const { sent, queue: q } = queue();
  q.add({ output: "a", bytes: ["on"], kind: "on", key: "60", time: 100 });
  q.add({ output: "a", bytes: ["off"], kind: "off", key: "60", time: 300 });
  q.flush(150);
  assert.equal(names(sent), "on");
  q.flush(400);
  assert.equal(names(sent), "on off");
  q.flush(900);
  assert.equal(sent.length, 2);
});

test("a note never ends before it starts, even if its timing is changed meanwhile", () => {
  const { sent, queue: q } = queue();
  q.add({ output: "a", bytes: ["on"], kind: "on", key: "60", time: 100 });
  q.add({ output: "a", bytes: ["off"], kind: "off", key: "60", time: 150 - 200 });
  q.flush(1000);
  const [on, off] = ["on", "off"].map((name) => sent.find((message) => message.name === name));
  assert.ok(off.time > on.time);
});

test("Stop drops what has not gone out, and lets go of what has", () => {
  const { sent, queue: q } = queue();
  q.add({ output: "a", bytes: ["on1"], kind: "on", key: "60", time: 1100 });
  q.add({ output: "a", bytes: ["off1"], kind: "off", key: "60", time: 1500 });
  q.add({ output: "a", bytes: ["on2"], kind: "on", key: "62", time: 1500 });
  q.add({ output: "a", bytes: ["clock"], kind: "clock", time: 1500 });
  q.flush(1120);
  q.stop(1000);
  q.last("a", ["off2"], 1000);
  q.last("b", ["stop"], 1000);
  assert.equal(names(sent), "on1 off1 off2 stop");
  const times = sent.filter(({ output }) => output === "a").map(({ time }) => time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(times[1] > times[0] && times[2] < 1110);
  assert.equal(sent.at(-1).time, 1000);
});
