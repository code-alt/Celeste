// Live audio inputs: a mic, an interface, or a loopback carrying another app.

/** Browsers clean up voices by default, which ruins music. Ask for it raw. */
const RAW = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 2 },
};

export class LiveInputs {
  /** onChange runs whenever devices or statuses do. */
  constructor(audio, onChange) {
    this.audio = audio;
    this.onChange = onChange;
    this.devices = [];
    /** Input id to "live", "waiting", "missing" or "blocked". */
    this.status = new Map();
    this.streams = new Map();
  }

  get available() {
    return Boolean(navigator.mediaDevices?.getUserMedia);
  }

  async refresh() {
    if (!this.available) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    // Names stay blank until permission is given.
    this.devices = devices
      .filter(({ kind, deviceId, label }) => kind === "audioinput" && deviceId && label)
      .map(({ deviceId, label }) => ({ id: deviceId, name: label }));
    this.onChange();
  }

  /** Reopen inputs from last time, but only if that needs no new permission. */
  async resume(inputs) {
    if (!inputs.length || !this.available) return;
    const permission = await navigator.permissions
      ?.query({ name: "microphone" })
      .catch(() => null);
    for (const { id } of inputs) this.set(id, "waiting");
    if (permission?.state !== "granted") return;
    await this.refresh();
    for (const input of inputs) await this.open(input);
  }

  set(id, status) {
    this.status.set(id, status);
    this.onChange();
  }

  async open({ id, deviceId, deviceName, side }) {
    this.stop(id);
    if (!this.available) return this.set(id, "blocked");
    // Device ids can change between visits, so fall back to the name.
    const known =
      this.devices.find((device) => device.id === deviceId) ??
      this.devices.find((device) => deviceName && device.name === deviceName);
    const attempt = Symbol();
    this.streams.set(id, { attempt });
    try {
      const wanted = known?.id ?? deviceId;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...RAW, ...(wanted ? { deviceId: { exact: wanted } } : {}) },
      });
      // Someone picked another device, or removed the input, while we waited.
      if (this.streams.get(id)?.attempt !== attempt) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.streams.set(id, { attempt, stream });
      stream.getAudioTracks()[0].onended = () => {
        this.stop(id);
        this.set(id, "missing");
      };
      this.audio.plug(id, stream, side);
      this.set(id, "live");
      await this.refresh();
      return stream.getAudioTracks()[0].getSettings().deviceId;
    } catch (error) {
      if (this.streams.get(id)?.attempt !== attempt) return;
      this.set(id, error.name === "NotAllowedError" ? "blocked" : "missing");
    }
  }

  stop(id) {
    this.audio.unplug(id);
    for (const track of this.streams.get(id)?.stream?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    this.streams.delete(id);
    this.status.delete(id);
  }

  /** Match the project: close what is gone. */
  keepOnly(ids) {
    for (const id of [...this.streams.keys()]) if (!ids.has(id)) this.stop(id);
  }

  close() {
    this.keepOnly(new Set());
  }
}
