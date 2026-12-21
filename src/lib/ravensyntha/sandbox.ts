/**
 * 3.1.0 (Part VIII §8.12) — the restricted execution boundary.
 *
 * Each running extension lives in its own <iframe sandbox="allow-scripts" srcdoc=…>:
 *   • no `allow-same-origin` ⇒ an opaque origin: no access to the app's DOM, storage, cookies, IndexedDB or Tauri APIs;
 *   • a meta CSP of `default-src 'none'` ⇒ the browser itself blocks fetch/XHR/WebSocket, nested frames, workers, images, forms, eval;
 *   • the only door is postMessage to the Hook Portal, which checks every call against the manifest and the user's grants.
 * A crashed/looping extension is removed with `kill()`; it can't take the app's state down with it. (A tight infinite loop can still make a
 * renderer busy — that is what "Kill This" in Settings is for.)
 */
export const CALL_RATE_LIMIT = 400; // calls per second before the extension is stopped

export function buildSandboxDoc(mainSource: string, token: string, meta: { id: string; name: string; version: string }): string {
  const src = mainSource.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const boot = BOOTSTRAP.replace("__TOKEN__", JSON.stringify(token)).replace("__META__", JSON.stringify(meta).replace(/</g, "\\u003c"));
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; worker-src 'none'; child-src 'none'; frame-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; object-src 'none'; style-src 'none'; base-uri 'none'; form-action 'none'"></head><body><script>${boot}</script><script>${src}</script></body></html>`;
}

const BOOTSTRAP = `(function(){
  "use strict";
  var TOKEN = __TOKEN__, META = __META__, P = window.parent, seq = 0, pending = {}, listeners = {}, commands = {}, actions = {}, life = {};
  var post = function(m){ m.bm = TOKEN; P.postMessage(m, "*"); };
  function rpc(method, args){ return new Promise(function(res, rej){ var id = ++seq; pending[id] = { res: res, rej: rej }; post({ t: "call", id: id, method: method, args: args || [] }); }); }
  window.addEventListener("message", function(ev){
    var m = ev.data; if (ev.source !== P || !m || m.bm !== TOKEN) return;
    if (m.t === "result") { var p = pending[m.id]; if (!p) return; delete pending[m.id]; if (m.ok) p.res(m.value); else { var e = new Error(m.error || "failed"); e.code = m.code; p.rej(e); } }
    else if (m.t === "event") { (listeners[m.name] || []).forEach(function(cb){ try { cb(m.payload); } catch (e) {} }); }
    else if (m.t === "action") { var a = actions[m.id]; if (a) { try { a(m.value); } catch (e) {} } }
    else if (m.t === "command") {
      var h = commands[m.name];
      if (!h) return post({ t: "command-result", id: m.id, ok: false, error: "This extension has no handler for \\"" + m.name + "\\"." });
      Promise.resolve().then(function(){ return h(m.args || []); }).then(function(v){ post({ t: "command-result", id: m.id, ok: true, value: v == null ? [] : v }); }, function(e){ post({ t: "command-result", id: m.id, ok: false, error: String(e && e.message || e) }); });
    }
    else if (m.t === "ping") post({ t: "pong" });
    else if (m.t === "lifecycle") { var f = life[m.phase]; if (f) { Promise.resolve().then(f).then(function(){ post({ t: "lifecycle-done", phase: m.phase, ok: true }); }, function(e){ post({ t: "lifecycle-done", phase: m.phase, ok: false, error: String(e && e.message || e) }); }); } else post({ t: "lifecycle-done", phase: m.phase, ok: true }); }
  });
  var call = function(name){ return function(){ return rpc(name, Array.prototype.slice.call(arguments)); }; };
  var create = {
    manifest: Object.freeze({ id: META.id, name: META.name, version: META.version }),
    playback: { getState: call("playback.getState"), getQueue: call("playback.getQueue"), play: call("playback.play"), pause: call("playback.pause"), toggle: call("playback.toggle"), next: call("playback.next"), previous: call("playback.previous"), seek: call("playback.seek"), setVolume: call("playback.setVolume"), playTrack: call("playback.playTrack") },
    library: { getTracks: call("library.getTracks"), getPlaylists: call("library.getPlaylists") },
    metadata: { get: call("metadata.get"), propose: call("metadata.propose") },
    filmstrip: { getTracks: call("filmstrip.getTracks") },
    stage: { getState: call("stage.getState") },
    lyrics: { getState: call("lyrics.getState"), getLines: call("lyrics.getLines") },
    storage: { get: call("storage.get"), set: call("storage.set"), remove: call("storage.remove") },
    process: { exec: call("process.exec") },
    network: { fetch: call("network.fetch") },
    notify: call("ui.notify"),
    config: { get: call("config.get") },
    ui: { setNavigation: call("ui.setNavigation"), setContainer: call("ui.setContainer"), setFooter: call("ui.setFooter"), onAction: function(id, cb){ actions[id] = cb; } },
    events: { on: function(name, cb){ (listeners[name] = listeners[name] || []).push(cb); return rpc("events.subscribe", [name]); } },
    cli: { onCommand: function(name, cb){ commands[name] = cb; } },
    lifecycle: { onActivate: function(cb){ life.activate = cb; }, onDeactivate: function(cb){ life.deactivate = cb; } }
  };
  Object.keys(create).forEach(function(k){ if (typeof create[k] === "object") Object.freeze(create[k]); });
  Object.defineProperty(window, "create", { value: Object.freeze(create), writable: false, configurable: false });
  // "ready" = the bootstrap AND the extension script have both run (inline scripts finish before the load event), so handlers are registered.
  window.addEventListener("load", function(){ post({ t: "ready" }); });
})();`;

export type SandboxCall = (method: string, args: unknown[]) => Promise<unknown>;

export interface SandboxCallbacks {
  onCall: SandboxCall;
  onReady?: () => void;
  onFatal?: (reason: string) => void;
}

/** Host side of one sandboxed extension. DOM-bound (browser only). */
export class SandboxHost {
  readonly token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  private frame: HTMLIFrameElement;
  private alive = true;
  private calls = 0;
  private windowStart = Date.now();
  private cmdSeq = 0;
  private commandWaiters = new Map<number, { res: (v: string[]) => void; rej: (e: Error) => void; timer: number }>();
  private lifeWaiters = new Map<string, { res: () => void; rej: (e: Error) => void; timer: number }>();
  private pongAt = 0;
  private ready: Promise<void>;
  private markReady!: () => void;
  private listener = (ev: MessageEvent) => this.onMessage(ev);

  private meta: { id: string; name: string; version: string };
  private cb: SandboxCallbacks;

  constructor(mainSource: string, meta: { id: string; name: string; version: string }, cb: SandboxCallbacks, parent: HTMLElement = document.body) {
    this.meta = meta;
    this.cb = cb;
    this.ready = new Promise<void>((res) => { this.markReady = res; });
    this.frame = document.createElement("iframe");
    this.frame.setAttribute("sandbox", "allow-scripts"); // deliberately NOT allow-same-origin
    this.frame.setAttribute("aria-hidden", "true");
    this.frame.tabIndex = -1;
    this.frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden;pointer-events:none";
    this.frame.dataset.ravenExtension = meta.id;
    window.addEventListener("message", this.listener);
    this.frame.srcdoc = buildSandboxDoc(mainSource, this.token, meta);
    parent.appendChild(this.frame);
  }

  private post(m: Record<string, unknown>) { if (this.alive) this.frame.contentWindow?.postMessage({ ...m, bm: this.token }, "*"); }

  private async onMessage(ev: MessageEvent) {
    if (!this.alive || ev.source !== this.frame.contentWindow) return;
    const m = ev.data as { bm?: string; t?: string; [k: string]: unknown } | null;
    if (!m || m.bm !== this.token) return;
    switch (m.t) {
      case "ready": this.markReady(); this.cb.onReady?.(); break;
      case "pong": this.pongAt = Date.now(); break;
      case "call": {
        const now = Date.now();
        if (now - this.windowStart > 1000) { this.windowStart = now; this.calls = 0; }
        if (++this.calls > CALL_RATE_LIMIT) { this.kill("It made too many requests too quickly."); return; }
        const id = m.id as number;
        try {
          const value = await this.cb.onCall(String(m.method), Array.isArray(m.args) ? (m.args as unknown[]) : []);
          this.post({ t: "result", id, ok: true, value });
        } catch (e) {
          const err = e as { message?: string; code?: string };
          this.post({ t: "result", id, ok: false, error: err.message ?? "failed", code: err.code });
        }
        break;
      }
      case "command-result": {
        const w = this.commandWaiters.get(m.id as number);
        if (!w) break;
        this.commandWaiters.delete(m.id as number); window.clearTimeout(w.timer);
        if (m.ok) w.res(Array.isArray(m.value) ? (m.value as unknown[]).map(String) : [String(m.value)]); else w.rej(new Error(String(m.error ?? "failed")));
        break;
      }
      case "lifecycle-done": {
        const w = this.lifeWaiters.get(String(m.phase));
        if (!w) break;
        this.lifeWaiters.delete(String(m.phase)); window.clearTimeout(w.timer);
        if (m.ok) w.res(); else w.rej(new Error(String(m.error ?? "failed")));
        break;
      }
    }
  }

  sendEvent(name: string, payload: unknown) { this.post({ t: "event", name, payload }); }
  sendAction(id: string, value: unknown) { this.post({ t: "action", id, value }); }

  /** Resolves when the extension's script has loaded; rejects if it doesn't within `ms` (a broken/looping script). */
  whenReady(ms = 5000): Promise<void> {
    return new Promise((res, rej) => {
      const t = window.setTimeout(() => rej(new Error("The extension didn't start in time.")), ms);
      void this.ready.then(() => { window.clearTimeout(t); res(); });
    });
  }

  async runCommand(name: string, args: string[], timeoutMs = 10 * 60_000): Promise<string[]> {
    await this.whenReady();
    return new Promise((res, rej) => {
      const id = ++this.cmdSeq;
      const timer = window.setTimeout(() => { this.commandWaiters.delete(id); rej(new Error("The command timed out.")); }, timeoutMs);
      this.commandWaiters.set(id, { res, rej, timer });
      this.post({ t: "command", id, name, args });
    });
  }

  async lifecycle(phase: "activate" | "deactivate", timeoutMs = 10_000): Promise<void> {
    await this.whenReady();
    return new Promise((res, rej) => {
      const timer = window.setTimeout(() => { this.lifeWaiters.delete(phase); rej(new Error(`The extension didn't finish ${phase} in time.`)); }, timeoutMs);
      this.lifeWaiters.set(phase, { res, rej, timer });
      this.post({ t: "lifecycle", phase });
    });
  }

  /** Liveness probe: true if the extension answered within `ms`. */
  async responsive(ms = 3000): Promise<boolean> {
    const before = this.pongAt;
    this.post({ t: "ping" });
    const end = Date.now() + ms;
    while (Date.now() < end) { if (this.pongAt > before) return true; await new Promise((r) => setTimeout(r, 50)); }
    return false;
  }

  kill(reason = "Stopped.") {
    if (!this.alive) return;
    this.alive = false;
    window.removeEventListener("message", this.listener);
    this.frame.remove();
    for (const w of this.commandWaiters.values()) { window.clearTimeout(w.timer); w.rej(new Error(reason)); }
    for (const w of this.lifeWaiters.values()) { window.clearTimeout(w.timer); w.rej(new Error(reason)); }
    this.commandWaiters.clear(); this.lifeWaiters.clear();
    this.cb.onFatal?.(reason);
  }

  get running() { return this.alive; }
  get id() { return this.meta.id; }
}
