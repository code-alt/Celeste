// Your own sound files. They are kept in this browser, apart from the project,
// and travel inside a project file when you save one.

// The name from before the rename, so sounds already stored are still found.
const DATABASE = "celest-sounds";
const STORE = "sounds";
const MAX_BYTES = 60 * 1024 * 1024;
// How long to keep a file nothing uses, in case an undo or another tab wants it.
const KEEP = 7 * 24 * 60 * 60 * 1000;

const NOTES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "Cello F#2 soft.wav" was recorded at F#2. middleC: which octave 60 is in. */
export function rootFromName(name, middleC = 4) {
  const found = name.match(/(?:^|[\s_\-.(])([A-G])(#|b)?(-?\d)(?=$|[\s_\-.)])/);
  if (!found) return null;
  const [, letter, accidental, octave] = found;
  const shift = accidental === "#" ? 1 : accidental === "b" ? -1 : 0;
  const note = 60 + (Number(octave) - middleC) * 12 + NOTES[letter] + shift;
  return note >= 0 && note <= 127 ? note : null;
}

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

const fromBase64 = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

async function fingerprint(bytes) {
  // Only secure pages have crypto.subtle. A random id just loses de-duplication.
  if (!crypto.subtle) return Math.random().toString(36).slice(2) + Date.now().toString(36);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class Sounds {
  /** onReady runs when a file has finished decoding. */
  constructor(onReady) {
    this.onReady = onReady;
    this.buffers = new Map();
    this.loading = new Map();
    this.missing = new Set();
    // Files that could not be stored still work until the page closes.
    this.memory = new Map();
  }

  async store(mode) {
    this.database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return (await this.database).transaction(STORE, mode).objectStore(STORE);
  }

  buffer(id) {
    return this.buffers.get(id) ?? null;
  }

  decode(bytes) {
    // Decoding detaches the data, so work on a copy.
    return new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.slice(0).buffer);
  }

  /** Returns { id, name, duration, stored }. Throws with a readable message. */
  async add(name, bytes) {
    if (bytes.length > MAX_BYTES) throw new Error(`${name} is over 60 MB.`);
    let buffer;
    try {
      buffer = await this.decode(bytes);
    } catch {
      throw new Error(`${name} is not a sound this browser can read.`);
    }
    const id = await fingerprint(bytes);
    this.buffers.set(id, buffer);
    this.missing.delete(id);
    const record = { id, name, bytes, used: Date.now() };
    let stored = true;
    try {
      await done((await this.store("readwrite")).put(record));
      // Ask the browser not to clear these when it runs low on space.
      this.kept ??= navigator.storage?.persist?.().catch(() => {});
    } catch {
      this.memory.set(id, record);
      stored = false;
    }
    this.onReady();
    return { id, name, duration: buffer.duration, stored };
  }

  async read(id) {
    if (this.memory.has(id)) return this.memory.get(id);
    try {
      return await done((await this.store("readonly")).get(id));
    } catch {
      return undefined;
    }
  }

  /** Decode anything on this list that is not ready yet. */
  prepare(ids) {
    for (const id of new Set(ids)) {
      if (this.buffers.has(id) || this.loading.has(id) || this.missing.has(id)) continue;
      this.loading.set(id, this.load(id));
    }
    return Promise.all(this.loading.values());
  }

  async load(id) {
    try {
      const record = await this.read(id);
      if (!record) throw new Error("not stored here");
      this.buffers.set(id, await this.decode(record.bytes));
    } catch {
      this.missing.add(id);
    }
    this.loading.delete(id);
    this.onReady();
  }

  /** Everything a project file needs to carry these sounds. */
  async pack(ids) {
    const records = await Promise.all([...new Set(ids)].map((id) => this.read(id)));
    return records
      .filter(Boolean)
      .map(({ id, name, bytes }) => ({ id, name, data: toBase64(bytes) }));
  }

  /** Take sounds out of a project file. Returns old id to new id. */
  async unpack(list) {
    const ids = new Map();
    for (const { id, name, data } of Array.isArray(list) ? list : []) {
      try {
        const added = await this.add(String(name), fromBase64(data));
        ids.set(id, added.id);
      } catch (error) {
        console.warn("Skipped a sound in that project:", error);
      }
    }
    return ids;
  }

  /** Drop files nothing has used for a week, and note the ones in use. */
  async sweep(ids) {
    const used = new Set(ids);
    try {
      const store = await this.store("readwrite");
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        if (used.has(at.value.id)) at.update({ ...at.value, used: Date.now() });
        else if (at.value.used < Date.now() - KEEP) at.delete();
        at.continue();
      };
    } catch {
      // Nothing stored, nothing to sweep.
    }
  }
}
