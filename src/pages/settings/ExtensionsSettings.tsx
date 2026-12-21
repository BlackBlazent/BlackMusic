import { useEffect, useState } from "react";
import { useExtensions } from "@/app/context/ExtensionsContext";
import { useNotifications } from "@/app/context/NotificationsContext";
import { useExtensionInstaller } from "@/app/extensions/ExtensionInstall";
import { Switch } from "@/app/components/Switch";
import { extensionsDirectory } from "@/lib/ravensyntha/store";
import { isTauri } from "@/lib/platform";
import { isMobileOs } from "@/lib/useIsMobile";
import { INTERPRETERS, type InstalledExtension } from "@/lib/ravensyntha/manager";
import "./ExtensionsSettings.css";

const STATUS: Record<InstalledExtension["status"], string> = {
  disabled: "Off", inactive: "Not running", activating: "Starting…", active: "Running", error: "Error", killed: "Stopped",
};

/**
 * 3.1.0 (Part VIII §8.6) — Settings → Extensions. Settings is where extensions are MANAGED, never an extension target: no extension can add
 * anything to this page. Per extension: enable/disable, configure, permissions, update, kill, remove. Globally: disable all, disable the
 * whole extension system (installed packages and settings are kept), update, and where packages are stored.
 */
export function ExtensionsSettings() {
  const { manager, items, global } = useExtensions();
  const { push } = useNotifications();
  const installer = useExtensionInstaller();
  const [dir, setDir] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  useEffect(() => { void extensionsDirectory().then(setDir); }, []);
  const [official, setOfficial] = useState<{ id: string; name: string; version: string; description: string; platforms: string[]; file: string }[]>([]);
  useEffect(() => {
    void fetch("/extensions/index.json").then((r) => (r.ok ? r.json() : [])).then((list) => setOfficial(Array.isArray(list) ? list : [])).catch(() => setOfficial([]));
  }, []);
  const here = isTauri() && !isMobileOs() ? "desktop" : "mobile";

  return (
    <section className="settings__section exs">
      <h2>Plug-ins (extensions)</h2>
      <p>Extensions (RavenSyntha) add features to BlackMusic. Each one runs in a locked sandbox and can only do what it declares and you approve. Extensions are managed here; they can't change this page.</p>

      <div className="settings__integration-row">
        <div><span className="settings__integration-name">Extension system</span><span className="settings__integration-desc">{global.systemEnabled ? "On — enabled extensions run." : "Off — nothing runs and extension areas are hidden. Your installed extensions and their settings are kept."}</span></div>
        <Switch checked={global.systemEnabled} onChange={(v) => void manager.setSystemEnabled(v)} label="Toggle the extension system" />
      </div>

      <div className="exs__toolbar">
        <button type="button" onClick={installer.pickPackage}>Upload extension package</button>
        <button type="button" onClick={installer.pickManifest}>Import manifest (development)</button>
        <button type="button" onClick={installer.showBuildInfo}>Package build info</button>
        <button type="button" disabled={items.every((e) => !e.state.enabled)} onClick={() => void manager.disableAll().then(() => push("Extensions disabled", "Every extension was switched off. The extension system itself is still available."))}>Disable all extensions</button>
        <button type="button" onClick={() => push("Updating extensions", "BlackMusic has no online extension feed yet. To update one, use Update on its row and choose the newer package file.")}>Update all</button>
      </div>
      {official.filter((o) => o.platforms.includes(here)).length > 0 && (
        <div className="exs__official">
          <h3>Official extensions</h3>
          {official.filter((o) => o.platforms.includes(here)).map((o) => {
            const have = items.find((e) => e.manifest.id === o.id);
            return (
              <div key={o.id} className="exs__row">
                <span><strong>{o.name}</strong> <small>v{o.version}</small><br /><small>{o.description}</small></span>
                <button type="button" disabled={have?.manifest.version === o.version} onClick={() => void installer.installBundled(o.file)}>{have ? (have.manifest.version === o.version ? "Installed" : "Update") : "Install"}</button>
              </div>
            );
          })}
        </div>
      )}
      {dir && <p className="exs__dir">Installed extensions are stored in <code>{dir}</code></p>}

      {items.length === 0 && <p className="exs__empty">No extensions installed.</p>}
      {items.map((e) => {
        const m = e.manifest;
        return (
          <article key={m.id} className="exs__card" data-status={e.status}>
            <header>
              {e.iconUrl ? <img src={e.iconUrl} alt="" width={36} height={36} draggable={false} /> : <span className="exs__noicon" aria-hidden="true">⚙</span>}
              <div className="exs__title">
                <strong>{m.name}</strong> <small>v{m.version} · {m.author}{m.license ? ` · ${m.license}` : ""}</small>
                <p>{m.description}</p>
              </div>
              <span className="exs__status" data-status={e.status}>{STATUS[e.status]}</span>
              <Switch checked={e.state.enabled} onChange={(v) => void manager.setEnabled(m.id, v)} label={`Enable ${m.name}`} />
            </header>
            {e.error && <p className="exs__error" role="alert">{e.error}</p>}
            {e.warnings.map((w) => <p key={w} className="exs__note">{w}</p>)}
            <div className="exs__row">
              <small>Targets: {m.targets.join(", ")} · {m.platforms.join(" + ")} · {e.kind === "manifest" ? "manifest only" : "package"}</small>
              <span className="exs__buttons">
                <button type="button" onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id}>Configure</button>
                <button type="button" onClick={installer.pickPackage}>Update</button>
                <button type="button" disabled={e.status !== "active"} onClick={() => manager.kill(m.id)} title="Stop this extension right now">Kill</button>
                {m.github && <a href={m.github} target="_blank" rel="noreferrer noopener">GitHub</a>}
                {confirmRemove === m.id
                  ? <><button type="button" className="exs__danger" onClick={() => { setConfirmRemove(null); void manager.remove(m.id); }}>Remove for good</button><button type="button" onClick={() => setConfirmRemove(null)}>Keep</button></>
                  : <button type="button" className="exs__danger" onClick={() => setConfirmRemove(m.id)}>Remove</button>}
              </span>
            </div>
            {open === m.id && (
              <div className="exs__config">
                {m.longDescription && <p>{m.longDescription}</p>}
                {(m.permissions.exec?.length ?? 0) > 0 && (
                  <fieldset><legend>Programs it may run</legend>
                    {m.permissions.exec!.map((p) => (
                      <label key={p}><input type="checkbox" checked={e.state.grants.exec.includes(p)} onChange={(ev) => void manager.setGrant(m.id, "exec", p, ev.target.checked)} /> <code>{p}</code>{INTERPRETERS.has(p.toLowerCase()) && <strong className="exs__error"> can run ANY code</strong>}</label>
                    ))}
                  </fieldset>
                )}
                {(m.permissions.network?.length ?? 0) > 0 && (
                  <fieldset><legend>Hosts it may contact</legend>
                    {m.permissions.network!.map((h) => <label key={h}><input type="checkbox" checked={e.state.grants.network.includes(h)} onChange={(ev) => void manager.setGrant(m.id, "network", h, ev.target.checked)} /> <code>{h}</code></label>)}
                  </fieldset>
                )}
                {(m.configuration ?? []).map((f) => {
                  const value = e.state.config[f.key] ?? f.default ?? (f.type === "boolean" ? false : "");
                  return (
                    <label key={f.key} className="exs__field"><span>{f.label}{f.description && <small> — {f.description}</small>}</span>
                      {f.type === "boolean"
                        ? <input type="checkbox" checked={Boolean(value)} onChange={(ev) => void manager.setConfig(m.id, f.key, ev.target.checked)} />
                        : <input type={f.secret ? "password" : f.type === "number" ? "number" : "text"} value={String(value)} autoComplete="off" onChange={(ev) => void manager.setConfig(m.id, f.key, f.type === "number" ? Number(ev.target.value) : ev.target.value)} />}
                    </label>
                  );
                })}
                {(m.permissions.exec?.length ?? 0) === 0 && (m.permissions.network?.length ?? 0) === 0 && (m.configuration?.length ?? 0) === 0 && <p className="exs__note">Nothing to configure.</p>}
              </div>
            )}
          </article>
        );
      })}
      {installer.element}
    </section>
  );
}
