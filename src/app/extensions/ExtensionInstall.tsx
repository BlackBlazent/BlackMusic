import { useRef, useState, type ReactNode } from "react";
import { Modal } from "@/app/overlay/Modal";
import { CloseIcon } from "@/app/layout/icons";
import { useExtensions } from "@/app/context/ExtensionsContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import type { InstallPreview } from "@/lib/ravensyntha/manager";
import type { Capability } from "@/lib/ravensyntha/manifest";
import "./ExtensionInstall.css";

export const CAPABILITY_TEXT: Record<Capability, string> = {
  "playback.read": "See what's playing and the queue",
  "playback.control": "Play, pause, skip, seek and change volume",
  "library.read": "Read your library's track list and playlists (titles, artists — not file paths)",
  "metadata.read": "Read track tags",
  "metadata.write": "Suggest corrected tags (you always review and confirm; nothing is written silently)",
  "filmstrip.read": "See the tracks in the Playground film strip",
  "stage.read": "Know whether the Playground is showing audio or video",
  "lyrics.read": "Know whether lyrics exist for the current track",
  "ui.navigation": "Add content to the navigation area",
  "ui.container": "Add a panel to the pages it targets, and show notifications",
  "ui.footer": "Add text to the footer",
  "events.app": "Be told when playback, the track or the library changes",
  "events.navigation": "Be told when you change page",
  "process.exec": "Run programs on your computer (only the ones listed below, with the arguments it chooses)",
  "network.http": "Contact the internet hosts listed below",
  storage: "Keep a small private store of its own settings (256 KB)",
};

type Pending = Extract<InstallPreview, { ok: true }>;

/**
 * 3.1.0 (Part VIII §8.4, 8.6) — install flow: pick → validate → REVIEW what it asks for → install. Nothing is stored or run until the user
 * approves, and anything powerful (running programs, contacting hosts) is a separate, explicit tick-box that starts UNticked.
 */
export function useExtensionInstaller(): { element: ReactNode; pickPackage: () => void; pickManifest: () => void; showBuildInfo: () => void; installBundled: (file: string) => Promise<void> } {
  const { manager } = useExtensions();
  const { push } = useNotifications();
  const fileRef = useRef<HTMLInputElement>(null);
  const mode = useRef<"package" | "manifest">("package");
  const [pending, setPending] = useState<Pending | null>(null);
  const [exec, setExec] = useState<string[]>([]);
  const [net, setNet] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const preview = mode.current === "package"
        ? await manager.preview({ bytes: new Uint8Array(await file.arrayBuffer()) })
        : await manager.preview({ manifestJson: JSON.parse(await file.text()) });
      if (!preview.ok) { push("Couldn't install extension", preview.errors.join(" ")); return; }
      setExec([]); setNet([]);
      setPending(preview);
    } catch (e) {
      push("Couldn't read that file", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /** Official packages shipped with the app (public/extensions). Same preview → review → approve flow as any upload. */
  const installBundled = async (file: string) => {
    setBusy(true);
    try {
      const resp = await fetch(`/extensions/${encodeURIComponent(file)}`);
      if (!resp.ok) throw new Error("That package isn't available in this build.");
      const preview = await manager.preview({ bytes: new Uint8Array(await resp.arrayBuffer()) });
      if (!preview.ok) { push("Couldn't install extension", preview.errors.join(" ")); return; }
      setExec([]); setNet([]); setPending(preview);
    } catch (e) {
      push("Couldn't install extension", e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const open = (m: "package" | "manifest") => { mode.current = m; if (fileRef.current) { fileRef.current.accept = m === "package" ? ".raven,.zip,application/zip" : ".json,application/json"; fileRef.current.click(); } };

  const install = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const ext = await pending.commit({ exec, network: net });
      push(ext.status === "active" ? "Extension installed" : "Extension installed (not running)", `${ext.manifest.name} ${ext.manifest.version}${ext.error ? ` — ${ext.error}` : ""}`);
      setPending(null);
    } catch (e) {
      push("Couldn't install extension", e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const m = pending?.manifest;

  const element = (
    <>
      <input ref={fileRef} type="file" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
      {busy && !pending && <span className="xi__busy" role="status">Checking package…</span>}
      {pending && m && (
        <Modal onClose={() => setPending(null)}>
          <div className="changelog-dialog xi" role="dialog" aria-label={`Install ${m.name}`}>
            <div className="edit-meta__header"><h2>{pending.replaces ? (pending.replaces.downgrade ? "Install older version" : "Update") : "Install"} {m.name}</h2><button type="button" onClick={() => setPending(null)} aria-label="Close"><CloseIcon /></button></div>
            <div className="xi__body">
              <p className="xi__meta">{m.name} {m.version} · by {m.author}{m.license ? ` · ${m.license}` : ""} · {m.platforms.join(" + ")}</p>
              <p>{m.longDescription ?? m.description}</p>
              {pending.replaces && <p className={pending.replaces.downgrade ? "xi__warn" : "xi__note"}>{pending.replaces.downgrade ? `This is OLDER than the installed ${pending.replaces.version}. ` : `Replaces version ${pending.replaces.version}. `}Your settings are kept; any new permission needs your approval below.</p>}
              {pending.kind === "manifest" && <p className="xi__warn">This is a manifest only — it has no code, so it can't run. It's for development and testing.</p>}
              <h3>It will be able to</h3>
              <ul className="xi__caps">{m.capabilities.map((c) => <li key={c}>{CAPABILITY_TEXT[c]}</li>)}{m.capabilities.length === 0 && <li>Nothing beyond showing its own information.</li>}</ul>
              <p className="xi__meta">Works on: {m.targets.join(", ")}</p>
              {(m.permissions.exec?.length ?? 0) > 0 && (
                <fieldset className="xi__perm"><legend>Programs it wants to run (desktop)</legend>
                  {m.permissions.exec!.map((p) => (
                    <label key={p}><input type="checkbox" checked={exec.includes(p)} onChange={() => toggle(exec, setExec, p)} /> <code>{p}</code>{pending.interpreters.includes(p) && <strong className="xi__warn"> — can run ANY code on your computer</strong>}</label>
                  ))}
                  <small>Left unticked, the extension still installs but can't run that program.</small>
                </fieldset>
              )}
              {(m.permissions.network?.length ?? 0) > 0 && (
                <fieldset className="xi__perm"><legend>Internet hosts it wants to contact</legend>
                  {m.permissions.network!.map((h) => <label key={h}><input type="checkbox" checked={net.includes(h)} onChange={() => toggle(net, setNet, h)} /> <code>{h}</code></label>)}
                  <small>HTTPS only. Anything it sends there leaves your device.</small>
                </fieldset>
              )}
              {pending.warnings.map((w) => <p key={w} className="xi__note">{w}</p>)}
            </div>
            <div className="xi__actions"><button type="button" onClick={() => setPending(null)}>Cancel</button><button type="button" className="xi__primary" disabled={busy} onClick={() => void install()}>{busy ? "Installing…" : pending.kind === "manifest" ? "Add manifest" : "Install"}</button></div>
          </div>
        </Modal>
      )}
      {info && (
        <Modal onClose={() => setInfo(false)}>
          <div className="changelog-dialog xi" role="dialog" aria-label="Extension package format">
            <div className="edit-meta__header"><h2>Building an extension package</h2><button type="button" onClick={() => setInfo(false)} aria-label="Close"><CloseIcon /></button></div>
            <div className="xi__body">
              <p>A RavenSyntha package is a <code>.raven</code> (or <code>.zip</code>) file with a <code>manifest.json</code> at its root, your built script (<code>main</code>) and an optional <code>icon.svg</code>.</p>
              <pre className="xi__code">{`npx ravensyntha create my-extension   # scaffold (or: npx ravensyntha ui — a form in your browser)
cd my-extension
npx ravensyntha validate              # same checks BlackMusic runs at install
npx ravensyntha pack                  # → raven.my-extension-1.0.0.raven`}</pre>
              <p>Then use <strong>Upload extension package</strong> here. Docs: <code>docs/RAVENSYNTHA.md</code> and the hook reference <code>docs/RAVENSYNTHA_HOOKS.md</code>. Extensions run in a locked sandbox and can only use the hooks they declare and you approve.</p>
            </div>
            <div className="xi__actions"><button type="button" className="xi__primary" onClick={() => setInfo(false)}>Close</button></div>
          </div>
        </Modal>
      )}
    </>
  );
  return { element, pickPackage: () => open("package"), pickManifest: () => open("manifest"), showBuildInfo: () => setInfo(true), installBundled };
}
