// Everything you hear from Celeste itself. Each track and live input gets a mixer
// channel with an EQ and a fader; reverb, delay and the master are shared.

import { SAMPLES, gainOf, releaseTime } from "./params.js";
import { AudioClock } from "./timing.js";
import { drumVoice, sampleVoice, synthVoice } from "./voices.js";

const MAX_VOICES = 64;
const GLIDE = 0.012;
const LEGS = ["dry", "reverb", "delay"];
const SHELVES = [
  ["low", "lowshelf", 160],
  ["mid", "peaking", 1000],
  ["high", "highshelf", 5000],
];

export class AudioEngine {
  /** getBuffer(soundId) returns a decoded sound file, or null while it loads. */
  constructor(getBuffer) {
    this.getBuffer = getBuffer;
    this.context = null;
    this.channels = new Map();
    this.voices = new Map();
    this.live = new Set();
    this.plugged = new Map();
    this.targets = new WeakMap();
    this.clock = null;
    this.mix = null;
    this.playing = false;
  }

  /** Browsers only allow sound after a click, so call this from one. */
  wake() {
    if (!this.context) this.build();
    if (this.context?.state === "suspended") this.context.resume();
  }

  /** Resolves once the sound card keeps steady time, or has had long enough. */
  async settle() {
    const end = performance.now() + 900;
    while (!this.clock.settled && performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      this.clock.watch();
    }
  }

  /** Milliseconds between scheduling a sound for now and hearing it. */
  get latency() {
    return this.clock?.latency ?? 0;
  }

  /** What the slowest live input says it adds on its way in, in ms. */
  get inputLatency() {
    const seconds = [...this.plugged.values()].map(
      ({ stream }) => stream.getAudioTracks()[0]?.getSettings().latency ?? 0,
    );
    return Math.max(0, ...seconds) * 1000;
  }

  build() {
    if (!window.AudioContext) return;
    const context = new AudioContext({ latencyHint: "interactive" });
    this.context = context;
    this.clock = new AudioClock(context);

    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.004;
    this.master = context.createGain();
    this.master.connect(limiter).connect(context.destination);
    this.meters = { master: this.meter(limiter) };

    this.sends = { dry: this.master };
    this.returns = {};
    for (const id of ["reverb", "delay"]) {
      this.sends[id] = context.createGain();
      this.returns[id] = context.createGain();
      this.returns[id].connect(this.master);
      this.meters[id] = this.meter(this.returns[id]);
    }

    const size = Math.floor(context.sampleRate * 3.2);
    this.impulse = context.createBuffer(2, size, context.sampleRate);
    for (let side = 0; side < 2; side++) {
      const data = this.impulse.getChannelData(side);
      let smooth = 0;
      for (let i = 0; i < size; i++) {
        // The tail gets darker as it fades, like a real room.
        const t = i / size;
        smooth += (Math.random() * 2 - 1 - smooth) * (0.75 - 0.6 * t);
        data[i] = smooth * (1 - t) ** 3.2;
      }
    }
    this.noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const noise = this.noise.getChannelData(0);
    for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;

    this.buildEffects();
    if (this.mix) this.apply();
  }

  /** Fresh effects have no tails, which is how Cut off all voices goes quiet. */
  buildEffects() {
    const { context } = this;
    for (const node of this.effects ?? []) node.disconnect();
    this.sends.reverb.disconnect();
    this.sends.delay.disconnect();

    const reverb = context.createConvolver();
    reverb.buffer = this.impulse;
    this.sends.reverb.connect(reverb).connect(this.returns.reverb);

    // Long enough for a half note at 20 BPM.
    this.delay = context.createDelay(7);
    this.feedback = context.createGain();
    this.feedback.gain.value = 0;
    const tone = context.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 4200;
    const thin = context.createBiquadFilter();
    thin.type = "highpass";
    thin.frequency.value = 160;
    this.sends.delay.connect(this.delay).connect(tone).connect(thin);
    thin.connect(this.returns.delay);
    thin.connect(this.feedback).connect(this.delay);
    this.effects = [reverb, this.delay, tone, thin, this.feedback];
  }

  meter(node) {
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 1024;
    node.connect(analyser);
    return analyser;
  }

  /** Peak level of a channel, "reverb", "delay" or "master", from 0 up. */
  level(id) {
    const analyser = this.channels.get(id)?.meter ?? this.meters?.[id];
    if (!analyser || this.context.state !== "running") return 0;
    this.scratch ??= new Float32Array(1024);
    analyser.getFloatTimeDomainData(this.scratch);
    let peak = 0;
    for (const sample of this.scratch) peak = Math.max(peak, Math.abs(sample));
    return peak;
  }

  // --- Mixer -----------------------------------------------------------------

  /**
   * mix: { tracks: [{ id, sound, ... }], inputs, effects, stepSeconds }, plain data.
   * Safe to call before there is any sound; it applies once there is.
   */
  sync(mix) {
    this.mix = mix;
    if (this.context) this.apply();
  }

  apply() {
    const { tracks, inputs, effects, stepSeconds } = this.mix;
    const { currentTime } = this.context;

    this.tracks = new Map(tracks.map((track) => [track.id, track]));
    const wanted = new Set([...tracks, ...inputs].map(({ id }) => id));
    for (const [id, channel] of this.channels) {
      if (wanted.has(id)) continue;
      this.setLevel(channel, 0);
      setTimeout(() => channel.disconnect(), 200);
      this.channels.delete(id);
    }

    for (const { id, sound } of tracks) {
      const channel = this.channelFor(id);
      channel.equalize(sound);
      // While the song plays, locks and routes have the last word.
      if (!this.playing) this.rest(channel, sound);
    }
    const soloing = [...tracks, ...inputs].some(({ solo }) => solo);
    for (const { id, sound, mute, solo } of inputs) {
      const channel = this.channelFor(id, { before: true });
      channel.equalize(sound);
      this.setLevel(channel, mute || (soloing && !solo) ? 0 : gainOf(sound.volume));
      const plug = this.plugged.get(id);
      if (!plug) continue;
      this.glide(plug.pan.pan, sound.pan / 100);
      this.glide(plug.reverb.gain, sound.reverb / 100);
      this.glide(plug.delay.gain, sound.delay / 100);
    }

    this.glide(this.master.gain, 0.8 * gainOf(effects.volume));
    this.glide(this.returns.reverb.gain, 0.7 * gainOf(effects.reverb));
    this.glide(this.returns.delay.gain, gainOf(effects.delay));
    this.glide(this.feedback.gain, effects.feedback / 100);
    // Set at once: gliding between times would bend the pitch of every echo.
    const time = Math.min(7, effects.time * stepSeconds);
    if (Math.abs(this.delay.delayTime.value - time) > 0.0005) {
      this.delay.delayTime.setValueAtTime(time, currentTime);
    }
  }

  /** Move a setting without a click, and only if it is really moving. */
  glide(param, value) {
    if (this.targets.get(param) === value) return;
    this.targets.set(param, value);
    param.setTargetAtTime(value, this.context.currentTime, 0.02);
  }

  channelFor(id, { before = false } = {}) {
    if (!this.channels.has(id)) this.channels.set(id, this.buildChannel(before));
    return this.channels.get(id);
  }

  /**
   * Dry, reverb and delay run side by side so that one note can have its own
   * sends while the fader and EQ still act on all three.
   * before: meter ahead of the fader, so a muted input still shows a signal.
   */
  buildChannel(before) {
    const { context } = this;
    const channel = { values: {}, faders: [], bands: { low: [], mid: [], high: [] } };
    const nodes = [];
    for (const leg of LEGS) {
      const input = context.createGain();
      let last = input;
      for (const [band, type, hz] of SHELVES) {
        const filter = context.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = hz;
        filter.Q.value = 0.7;
        channel.bands[band].push(filter);
        nodes.push(filter);
        last = last.connect(filter);
      }
      const fader = context.createGain();
      fader.gain.value = 0;
      last.connect(fader).connect(this.sends[leg]);
      channel[leg] = input;
      channel.faders.push(fader);
      nodes.push(input, fader);
      if (leg === "dry") channel.meter = this.meter(before ? last : fader);
    }
    channel.equalize = (sound) => {
      for (const [band, filters] of Object.entries(channel.bands)) {
        for (const { gain } of filters) this.glide(gain, sound[band]);
      }
    };
    channel.disconnect = () => nodes.forEach((node) => node.disconnect());
    return channel;
  }

  /** With no time given, this replaces anything already lined up. */
  setLevel(channel, level, at = null) {
    for (const { gain } of channel.faders) {
      if (at === null) gain.cancelScheduledValues(this.context.currentTime);
      gain.setTargetAtTime(level, at ?? this.context.currentTime, GLIDE);
    }
  }

  /** Back to the track's own settings, with nothing locked or routed. */
  rest(channel, sound) {
    channel.values = { ...sound };
    this.setLevel(channel, gainOf(sound.volume));
  }

  // --- Live inputs -----------------------------------------------------------

  /** side: "stereo", "left" or "right". */
  plug(id, stream, side) {
    this.wake();
    this.unplug(id);
    if (!this.context) return;
    const { context } = this;
    const channel = this.channelFor(id, { before: true });
    const source = context.createMediaStreamSource(stream);
    const pan = context.createStereoPanner();
    const reverb = context.createGain();
    const delay = context.createGain();
    const nodes = [source, pan, reverb, delay];
    if (side === "stereo") source.connect(pan);
    else {
      const splitter = context.createChannelSplitter(2);
      const mono = context.createGain();
      mono.channelCount = 1;
      mono.channelCountMode = "explicit";
      source.connect(splitter);
      splitter.connect(mono, side === "left" ? 0 : 1);
      mono.connect(pan);
      nodes.push(splitter, mono);
    }
    reverb.gain.value = 0;
    delay.gain.value = 0;
    pan.connect(channel.dry);
    pan.connect(reverb).connect(channel.reverb);
    pan.connect(delay).connect(channel.delay);
    this.plugged.set(id, { stream, nodes, pan, reverb, delay });
    if (this.mix) this.apply();
  }

  unplug(id) {
    const plug = this.plugged.get(id);
    if (!plug) return;
    for (const node of plug.nodes) node.disconnect();
    this.plugged.delete(id);
  }

  // --- Notes -----------------------------------------------------------------

  /** time: when it should be heard. */
  play(message, time) {
    if (!this.context) return;
    const { kind, note, lane, velocity, locks } = message;
    const { id } = message.track;
    const at = Math.max(this.context.currentTime, this.clock.at(time));

    if (kind === "cut") {
      for (const voice of this.live) {
        if (voice.id === id && voice.whole) this.end(voice, at, 0.08);
      }
      return;
    }
    const track = this.tracks?.get(id);
    if (!track) return;
    const channel = this.channelFor(id);

    if (kind === "param") {
      const { param, value } = message;
      channel.values[param] = value;
      if (param === "volume") {
        this.setLevel(channel, gainOf(value), at);
        return;
      }
      for (const voice of this.live) {
        if (voice.id === id && voice.locks?.[param] === undefined) {
          voice.strip.set(param, value, at);
        }
      }
      return;
    }

    const key = `${id}|${lane ?? note}`;
    const held = this.voices.get(key);
    if (kind === "off") {
      if (held && !held.whole) this.end(held, at);
      if (!held?.whole) this.voices.delete(key);
      return;
    }
    if (held) this.end(held, at, held.whole ? 0.03 : undefined);
    const voice = this.start(track, channel, { note, lane, velocity, locks, at });
    if (voice) this.voices.set(key, voice);
    else this.voices.delete(key);
  }

  start(track, channel, { note, lane, velocity, locks, at }) {
    const { context } = this;
    const values = { ...track.sound, ...channel.values, ...locks };
    const options = { role: track.role, note, lane, velocity, values, at, noise: this.noise };
    const files = track.outputId === SAMPLES;
    const drums = track.role === "drums";

    let made;
    let whole = drums;
    const sample = !files
      ? null
      : drums
        ? track.kit[lane]
        : track.samples.reduce(
            (best, zone) =>
              !best || Math.abs(zone.root - note) < Math.abs(best.root - note) ? zone : best,
            null,
          );
    if (sample) {
      const buffer = this.getBuffer(sample.soundId);
      if (!buffer) return null;
      const follows = !drums && track.role !== "sound";
      whole = track.play === "whole";
      made = sampleVoice(context, channel, {
        ...options,
        buffer,
        semitones: follows ? note - sample.root : 0,
        mode: track.play,
      });
    } else if (drums) made = drumVoice(context, channel, options);
    else if (files) return null;
    else made = synthVoice(context, channel, options);

    const voice = { ...made, id: track.id, at, whole, locks, release: () => channel.values.release };
    this.live.add(voice);
    let left = made.sources.length;
    for (const source of made.sources) {
      source.onended = () => {
        if (--left > 0) return;
        made.strip.disconnect();
        this.live.delete(voice);
      };
    }
    if (this.live.size > MAX_VOICES) {
      const [oldest] = this.live;
      this.end(oldest, at, 0.05);
      this.live.delete(oldest);
    }
    return voice;
  }

  end(voice, at, seconds = releaseTime(voice.locks?.release ?? voice.release() ?? 40)) {
    const time = Math.max(at, this.context.currentTime);
    const { gain } = voice.strip.amp;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(time);
    else {
      gain.cancelScheduledValues(time);
      gain.setValueAtTime(voice.level(time), time);
    }
    gain.setTargetAtTime(0, time, seconds / 4);
    for (const source of voice.sources) source.stop(time + seconds * 1.6);
  }

  /** Try a sound without playing the song. */
  preview(trackId, { note = 60, lane } = {}) {
    this.wake();
    const track = this.tracks?.get(trackId);
    if (!track) return;
    const at = this.context.currentTime + 0.01;
    if (this.previewing) this.end(this.previewing, at, 0.05);
    const channel = this.channelFor(trackId);
    this.previewing = this.start(track, channel, { note, lane, velocity: 100, at });
    if (this.previewing && !this.previewing.whole) this.end(this.previewing, at + 1.2);
  }

  /** Let go of everything, with natural tails. */
  release() {
    this.playing = false;
    if (!this.context) return;
    const { currentTime } = this.context;
    for (const voice of this.live) this.end(voice, currentTime, voice.whole ? 0.15 : undefined);
    this.voices.clear();
    for (const [id, channel] of this.channels) {
      const track = this.tracks?.get(id);
      if (track) this.rest(channel, track.sound);
    }
  }

  /** Cut everything, tails included. */
  silence() {
    if (!this.context) return;
    this.release();
    for (const voice of this.live) this.end(voice, 0, 0.02);
    this.buildEffects();
    this.apply();
  }
}
