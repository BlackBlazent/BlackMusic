import json, http.server, threading, socketserver, os, base64
from playwright.sync_api import sync_playwright
os.chdir('/home/claude/work/t/e2e')
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv = socketserver.TCPServer(("127.0.0.1",0),Q); port=srv.server_address[1]
threading.Thread(target=srv.serve_forever,daemon=True).start()
open('page.html','w').write('<script type="module">import {ExtensionManager} from "./dist/lib/ravensyntha/manager.js"; window.ExtensionManager=ExtensionManager; window.ready=true;</script>')
raven = base64.b64encode(open('raven.e2e-1.0.0.raven','rb').read()).decode()
SCRIPT = """async (b64) => { const log = {}; try {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  let playing = false; const proposals = [];
  const bridge = () => ({ desktop: true,
    playback: { state: () => ({ isPlaying: playing, position: 0, duration: 0, volume: 1, shuffle: false, repeat: "off", track: null }), queue: () => [], play(){}, pause(){ log.paused = true; }, toggle(){}, next(){}, previous(){}, seek(){}, setVolume(){}, playTrack: () => true },
    library: { tracks: () => [], playlists: () => [], trackPath: () => null }, metadata: { get: () => null, propose: async () => "opened" }, filmstrip: { tracks: () => [] }, stage: { state: () => ({ mode: "audio", hasArtwork: false }) }, lyrics: { state: () => ({ available: false, lineCount: 0 }) },
    ui: { notify(){} }, exec: async () => ({ code: 0, stdout: "", stderr: "", timedOut: false }), fetch: async () => ({ status: 200, ok: true, text: "" }),
    storage: { get: (e,k) => localStorage.getItem("x:"+e+k), set: (e,k,v) => localStorage.setItem("x:"+e+k, v), remove(){}, bytesUsed: () => 0 } });
  const mgr = new ExtensionManager(bridge, { onProposal: async (id, patch, src) => { proposals.push([id, patch, src]); return "opened"; } });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  // 1. preview
  const pv = await mgr.preview({ bytes });
  log.preview = { ok: pv.ok, name: pv.manifest && pv.manifest.name, needs: pv.needsApproval, kind: pv.kind, interpreters: pv.interpreters };
  // 2. install with approval
  await pv.commit({ exec: ["ffmpeg"], network: [] });
  await sleep(600);
  let snap = mgr.getSnapshot(); const ext = snap.items[0];
  log.afterInstall = { error: ext.error, status: ext.status, enabled: ext.state.enabled, grants: ext.state.grants, hasIcon: !!ext.iconUrl };
  log.uierr = localStorage.getItem("x:raven.e2eUIERR") || localStorage.getItem("x:raven.e2euierr"); log.rawUi = JSON.stringify(mgr.getUi("raven.e2e","container")); log.container = mgr.uiEntries("container").map(e => e.node.children && e.node.children.map(c => c.type + ":" + (c.text || c.label || "")));
  log.footer = mgr.uiEntries("footer").map(e => e.node.text);
  // 3. event + action round trip
  playing = true; mgr.publish("playback:state", { isPlaying: true }); await sleep(250); log.footerAfterEvent = mgr.uiEntries("footer").map(e => e.node.text);
  mgr.sendAction("raven.e2e", "go"); await sleep(250); log.footerAfterAction = mgr.uiEntries("footer").map(e => e.node.text);
  // 4. CLI + permission denial inside the extension
  log.cli = await mgr.runCommand("e2e-hello", ["there"]);
  log.denied = await mgr.runCommand("try-pause", []);   // playback.control NOT declared? it IS declared -> allowed
  // 5. a second, undeclared-capability call must be denied: simulate with a manifest lacking it via dispatch of unknown hook
  log.unknownCmd = await mgr.runCommand("nope", []).then(() => "ran", e => e.message);
  // 6. Kill This
  mgr.kill("raven.e2e"); await sleep(200); log.afterKill = { status: mgr.getSnapshot().items[0].status, ui: mgr.uiEntries("container").length };
  // 7. enable again, then disable the SYSTEM
  await mgr.setEnabled("raven.e2e", true); await sleep(500); log.reEnabled = mgr.getSnapshot().items[0].status;
  await mgr.setSystemEnabled(false); await sleep(200);
  log.systemOff = { status: mgr.getSnapshot().items[0].status, enabledFlag: mgr.getSnapshot().items[0].state.enabled, ui: mgr.uiEntries("container").length, frames: document.querySelectorAll("iframe[data-raven-extension]").length, installed: mgr.getSnapshot().items.length };
  await mgr.setSystemEnabled(true); await sleep(500); log.systemOn = mgr.getSnapshot().items[0].status;
  // 8. disable all, then remove
  await mgr.disableAll(); log.disableAll = mgr.getSnapshot().items[0].status;
  // 9. persistence: a fresh manager loads it from storage
  const mgr2 = new ExtensionManager(bridge); await mgr2.loadAll(); log.reloaded = { n: mgr2.getSnapshot().items.length, status: mgr2.getSnapshot().items[0] && mgr2.getSnapshot().items[0].status };
  await mgr.remove("raven.e2e"); const mgr3 = new ExtensionManager(bridge); await mgr3.loadAll(); log.afterRemove = mgr3.getSnapshot().items.length;
  // 10. hostile installs are rejected before anything is stored
  const evil = await mgr.preview({ manifestJson: { manifestVersion: 1, id: "x.evil", name: "E", version: "1.0.0", description: "d", author: "a", stack: ["javascript"], entryModes: ["ui"], targets: ["settings"], capabilities: [], permissions: {}, platforms: ["desktop"] } });
  log.evil = { ok: evil.ok, errors: evil.errors };
  const junk = await mgr.preview({ bytes: new Uint8Array(100) }); log.junk = { ok: junk.ok, errors: junk.errors };
  const manifestOnly = await mgr.preview({ manifestJson: { manifestVersion: 1, id: "raven.dev", name: "Dev", version: "0.1.0", description: "d", author: "a", stack: ["javascript"], entryModes: ["ui"], targets: ["home"], capabilities: ["ui.container"], permissions: {}, platforms: ["desktop"] } });
  log.manifestOnly = { ok: manifestOnly.ok, kind: manifestOnly.kind, warn: manifestOnly.warnings.length };
  if (manifestOnly.ok) { const inst = await manifestOnly.commit({ exec: [], network: [] }); log.manifestOnlyRun = { status: inst.status, enabled: inst.state.enabled }; await mgr.remove("raven.dev"); }
  log.proposals = proposals.length;
  } catch (e) { log.ERROR = String(e && e.message || e); } return log;
}"""
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); errs=[]; pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{port}/page.html"); pg.wait_for_function("window.ready===true")
    res = pg.evaluate(SCRIPT, raven)
    print(json.dumps(res, indent=1)); print("page errors:", errs); b.close()
srv.shutdown()
