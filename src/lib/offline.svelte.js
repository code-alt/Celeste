// Installing Celeste as an app, opening it offline, and moving to a new version.
// The saving itself happens in src/service-worker.js.

import { dev } from "$app/env";

class Offline {
  /** "", "saving", "ready" or "failed". Empty when this browser can't do it. */
  status = $state("");
  /** A newer version is saved and waiting. */
  update = $state(false);
  canInstall = $state(false);

  #registration = null;
  #prompt = null;
  /** True once someone has asked for the new version. */
  reloading = false;

  constructor() {
    if (typeof window === "undefined") return;
    // This can fire before the page has finished setting up, so listen early.
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      this.#prompt = event;
      this.canInstall = true;
    });
    window.addEventListener("appinstalled", () => {
      this.#prompt = null;
      this.canInstall = false;
      navigator.storage?.persist?.().catch(() => {});
    });
  }

  async start() {
    if (dev || this.#registration || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (this.reloading) location.reload();
    });
    this.status = "saving";
    try {
      this.#registration = await navigator.serviceWorker.register("service-worker.js");
    } catch (error) {
      console.warn("Celeste could not be saved for offline use:", error);
      this.status = "failed";
      return;
    }
    this.#registration.addEventListener("updatefound", this.#look);
    this.#look();
  }

  #look = () => {
    const { active, waiting, installing } = this.#registration;
    installing?.addEventListener("statechange", this.#look);
    this.status = active ? "ready" : waiting || installing ? "saving" : "failed";
    this.update = Boolean(active && waiting);
  };

  /** Switch to the new version. The project is still there after the reload. */
  useNewVersion() {
    this.reloading = true;
    const { waiting } = this.#registration;
    if (waiting) waiting.postMessage("use-new-version");
    else location.reload();
  }

  install() {
    this.#prompt?.prompt();
    // A browser only lets each prompt be used once, and sends another if it can.
    this.#prompt = null;
    this.canInstall = false;
  }
}

export const offline = new Offline();
