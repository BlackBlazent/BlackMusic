import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useExtensions } from "@/app/context/ExtensionsContext";
import { useExtensionInstaller } from "@/app/extensions/ExtensionInstall";
import { ExtensionPopup } from "@/app/extensions/ExtensionPopup";
import { AnchoredPopover } from "@/app/overlay/AnchoredPopover";
import type { InstalledExtension } from "@/lib/ravensyntha/manager";
import "./PlaygroundExtensions.css";

/** A short, one-line tagline under the name (the first phrase of the description). */
const tagline = (d: string) => {
  const first = d.split(/[.•·\n]/)[0].trim();
  return first.length > 24 ? `${first.slice(0, 23)}…` : first;
};

/** Extensions that have an interface for the Playground: UI entry mode, targeted at this page. CLI-only extensions live in the Terminal's Extensions tab. */
const hasPlaygroundUi = (e: InstalledExtension) =>
  e.manifest.entryModes.includes("ui") && (e.manifest.targets.includes("all") || (e.manifest.targets as string[]).includes("playground"));

/**
 * 3.1.0 (Part VIII §8.4) — the Playground's Extensions row: a compact strip of ICONS (name + one-line tagline). Clicking an icon opens that
 * extension's interface in a popup; nothing is drawn inline. Header: running count, Run All / Stop All, Manage (Settings) and the "+" drop-up.
 * Hidden entirely when the extension system is switched off.
 */
export function PlaygroundExtensions() {
  const { global, items, manager } = useExtensions();
  const installer = useExtensionInstaller();
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  // Every opened extension keeps its own window (position, size, minimized state); clicking its icon again brings that window forward.
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [focus, setFocus] = useState<Record<string, number>>({});
  if (!global.systemEnabled) return null;

  const tiles = items.filter(hasPlaygroundUi);
  const active = items.filter((e) => e.status === "active").length;
  const popups = openIds.flatMap((id) => { const e = items.find((x) => x.manifest.id === id); return e ? [e] : []; });
  const uiNodes = manager.uiEntries("container", "playground");

  const onTile = (e: InstalledExtension) => {
    const id = e.manifest.id;
    setOpenIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setFocus((f) => ({ ...f, [id]: (f[id] ?? 0) + 1 })); // already open → bring to front / restore
    if (e.status === "inactive" || e.status === "killed") void manager.activate(e.manifest.id); // opening an extension starts it
  };
  const manage = () => { try { sessionStorage.setItem("blackmusic:openSettings", "plugins"); } catch { /* optional deep link */ } navigate("/settings"); };

  return (
    <section className="pgx" aria-label="Extensions">
      <header className="pgx__head">
        <strong>Extensions</strong>
        <small>{active} running</small>
        <div className="pgx__actions">
          <button type="button" onClick={() => void manager.activateAll()} disabled={tiles.length === 0}>Run All</button>
          <button type="button" onClick={() => void Promise.all(items.filter((e) => e.status === "active").map((e) => manager.deactivate(e.manifest.id, "Stopped by you")))} disabled={active === 0}>Stop All</button>
          <button type="button" onClick={manage}>Manage</button>
        </div>
        <div className="pgx__add">
          <button ref={addRef} type="button" aria-haspopup="menu" aria-expanded={menu} aria-label="Add extension" onClick={() => setMenu((v) => !v)}>
            <img src="/assets/media/images/icons/general/playground/add-dropdown.svg" alt="" draggable={false} />
          </button>
        </div>
      </header>

      {/* The menu is rendered by the global popover layer (outside this container), so the header's scrolling / overflow can never clip it — on desktop or on phones. */}
      {menu && (
        <AnchoredPopover anchorRef={addRef} onClose={() => setMenu(false)} placement="top" width={300}>
          <div className="pgx__menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setMenu(false); installer.showBuildInfo(); }}>Package build info</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); installer.pickPackage(); }}>Upload extension package (.zip / .raven)</button>
            <button type="button" role="menuitem" onClick={() => { setMenu(false); installer.pickManifest(); }}>Import manifest (.json, for development)</button>
          </div>
        </AnchoredPopover>
      )}

      {tiles.length > 0 ? (
        <div className="pgx__strip" role="list">
          {tiles.map((e) => (
            <button key={e.manifest.id} type="button" role="listitem" className="pgx__tile" data-status={e.status} onClick={() => onTile(e)} title={`${e.manifest.name} — ${e.manifest.description}`}>
              <span className="pgx__icon">{e.iconUrl ? <img src={e.iconUrl} alt="" draggable={false} /> : e.manifest.name.slice(0, 1).toUpperCase()}</span>
              <span className="pgx__name">{e.manifest.name}</span>
              <span className="pgx__sub">{tagline(e.manifest.description)}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="pgx__empty">{items.length === 0 ? "No extensions installed. Use + to add one." : "No installed extension has an interface for this page (command-line extensions are in the Terminal → Extensions tab)."}</p>
      )}

      {popups.map((ext) => (
        <ExtensionPopup
          key={ext.manifest.id}
          ext={ext}
          node={uiNodes.find((u) => u.id === ext.manifest.id)?.node}
          focusToken={focus[ext.manifest.id] ?? 0}
          onAction={(id, value) => manager.sendAction(ext.manifest.id, id, value)}
          onStart={() => void manager.activate(ext.manifest.id)}
          onStop={() => void manager.deactivate(ext.manifest.id, "Stopped by you")}
          onTurnOn={() => void manager.setEnabled(ext.manifest.id, true).then(() => manager.activate(ext.manifest.id))}
          onClose={() => setOpenIds((ids) => ids.filter((x) => x !== ext.manifest.id))}
        />
      ))}
      {installer.element}
    </section>
  );
}