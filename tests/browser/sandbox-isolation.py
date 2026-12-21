import json, http.server, threading, socketserver, os
from playwright.sync_api import sync_playwright
os.chdir('/home/claude/work/t/out7')
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv = socketserver.TCPServer(("127.0.0.1",0),Q); port=srv.server_address[1]
threading.Thread(target=srv.serve_forever,daemon=True).start()
open('/home/claude/work/t/out7/h.html','w').write('<script type="module">import {SandboxHost} from "./sandbox.mjs"; window.SandboxHost=SandboxHost; window.ready=true;</script>')
EXT = r'''
const out = {};
const t = async (k, f) => { try { out[k] = await f(); } catch (e) { out[k] = "ERR:" + (e && e.name || "") + ":" + String(e && e.message || e).slice(0,60); } };
(async () => {
  await t("rpc", async () => (await create.playback.getState()).isPlaying);
  await t("fetch", async () => { const r = await fetch("https://example.com/"); return "reached " + r.status; });
  await t("xhr", async () => new Promise((res, rej) => { const x = new XMLHttpRequest(); x.onerror = () => rej(new Error("xhr blocked")); x.onload = () => res("loaded"); try { x.open("GET","https://example.com/"); x.send(); } catch(e) { rej(e); } }));
  await t("parentDom", async () => String(window.parent.document.title));
  await t("localStorage", async () => { localStorage.setItem("a","b"); return "wrote"; });
  await t("indexedDB", async () => String(indexedDB.open("x")));
  await t("eval", async () => String(eval("1+1")));
  await t("newFunction", async () => String(new Function("return 2")()));
  await t("worker", async () => new Promise((res) => { let w; try { w = new Worker("data:text/javascript,postMessage(1)"); } catch (e) { return res("blocked:" + e.name); } w.onmessage = () => res("WORKER RAN"); w.onerror = () => res("blocked:onerror"); setTimeout(() => res("blocked:silent"), 800); }));
  await t("img", async () => new Promise((res) => { const i = new Image(); i.onload = () => res("IMG LOADED"); i.onerror = () => res("blocked"); i.src = "https://example.com/x.png"; setTimeout(() => res("blocked:silent"), 800); }));
  await t("iframe", async () => { const f = document.createElement("iframe"); f.src = "https://example.com/"; document.body.appendChild(f); await new Promise(r => setTimeout(r, 500)); try { return "frame doc: " + String(f.contentDocument && f.contentDocument.title); } catch (e) { return "blocked:" + e.name; } });
  await t("windowOpen", async () => String(window.open("https://example.com/")));
  await t("denied", async () => { await create.playback.pause(); return "paused"; });
  await t("unknown", async () => { await create.metadata.get("x"); return "got"; });
  await t("frozen", async () => { try { create.playback.getState = null; } catch (e) {} try { window.create = 1; } catch (e) {} return typeof create.playback.getState; });
  await t("exec", async () => (await create.process.exec("ffmpeg", ["-version"])).stdout);
  await t("big", async () => { const a=[]; for (let i=0;i<10;i++) a.push(create.playback.getState()); await Promise.all(a); return "ok"; });
  create.lifecycle.onActivate(async () => { await create.storage.set("seen","1"); });
  create.cli.onCommand("hello", (args) => ["hello " + args.join(",")]);
  create.cli.onCommand("boom", () => { throw new Error("kaboom"); });
  await create.events.on("playback:state", (p) => { window.__got = p; });
  await create.ui.setContainer({ type: "text", text: "<img src=x onerror=alert(1)>" });
  parent.postMessage({ summary: out }, "*");
})();
'''
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(); logs=[]; pg.on("console",lambda m: logs.append(m.text))
    pg.goto(f"http://127.0.0.1:{port}/h.html"); pg.wait_for_function("window.ready===true")
    res = pg.evaluate("""async (ext) => {
      const calls = [];
      let summary = null;
      const host = new SandboxHost(ext, {id:"raven.t",name:"T",version:"1.0.0"}, { onCall: async (m, a) => { calls.push(m); if (m==="playback.getState") return {isPlaying:true}; if (m==="playback.pause"||m==="metadata.get") { const e=new Error("denied by portal"); e.code="denied"; throw e; } if (m==="process.exec") return {stdout:"ffmpeg ok"}; if (m==="storage.set") return null; if (m==="events.subscribe") return null; if (m==="ui.setContainer") return null; return null; } });
      window.addEventListener("message", (e) => { if (e.data && e.data.summary) summary = e.data.summary; });
      await new Promise((r)=>setTimeout(r, 2500));
      const act = await host.lifecycle("activate").then(()=> "ok", e=>String(e));
      const hello = await host.runCommand("hello", ["a","b"]);
      const boom = await host.runCommand("boom", []).then(()=> "no error", e=>e.message);
      const missing = await host.runCommand("nope", []).then(()=> "no error", e=>e.message);
      const live = await host.responsive(1500);
      const frames = document.querySelectorAll("iframe[data-raven-extension]").length;
      const sandboxAttr = document.querySelector("iframe[data-raven-extension]").getAttribute("sandbox");
      host.kill("test");
      return { summary, act, hello, boom, missing, live, frames, sandboxAttr, after: document.querySelectorAll("iframe[data-raven-extension]").length, running: host.running, calls: calls.slice(0,6) };
    }""", EXT)
    print(json.dumps(res, indent=1)); b.close()
srv.shutdown()
