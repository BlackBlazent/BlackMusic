import { FloatingWindow } from "@/app/overlay/FloatingWindow";
import type { UiNode } from "@/lib/ravensyntha/hooks";
import type { InstalledExtension } from "@/lib/ravensyntha/manager";
import { ExtensionUiNode } from "./ExtensionUi";
import "./ExtensionPopup.css";

const STATUS_TEXT: Record<InstalledExtension["status"], string> = {
  active: "Running", activating: "Starting…", inactive: "Stopped", disabled: "Turned off", error: "Error", killed: "Stopped",
};

/**
 * 3.1.0 (§8.4 + §8.13) — an extension's interface, in BlackMusic's own reusable global window (app/overlay/FloatingWindow): draggable by the title
 * bar, resizable from the corner, minimizable, and stacked by the central window stack — the popup you click comes to the front, others stay open
 * behind it with their state, and the extension's icon in the Playground brings its window forward again. The Playground only shows the ICON; the
 * interface is drawn here, with BlackMusic's components (extensions never supply DOM / CSS / script).
 */
export function ExtensionPopup({ ext, node, focusToken, onAction, onStart, onStop, onTurnOn, onClose }: {
  ext: InstalledExtension;
  node: UiNode | undefined;
  focusToken: number;
  onAction: (id: string, value?: unknown) => void;
  onStart: () => void;
  onStop: () => void;
  onTurnOn: () => void;
  onClose: () => void;
}) {
  const { manifest, status } = ext;
  const running = status === "active";
  const off = status === "disabled";

  return (
    <FloatingWindow
      id={`ext.${manifest.id}`}
      title={
        <span className="xpop__title">
          <span className="xpop__icon">{ext.iconUrl ? <img src={ext.iconUrl} alt="" draggable={false} /> : manifest.name.slice(0, 1).toUpperCase()}</span>
          <strong>{manifest.name}</strong>
          <small>v{manifest.version}</small>
        </span>
      }
      actions={<span className="xpop__status" data-status={status}>{STATUS_TEXT[status]}</span>}
      onClose={onClose}
      width={400}
      height={440}
      resizable
      minWidth={300}
      minHeight={200}
      closeOnEscape
      keepMounted
      focusToken={focusToken}
    >
      <div className="xpop">
        <div className="xpop__body">
          {node ? (
            <ExtensionUiNode node={node} onAction={onAction} />
          ) : off ? (
            <p className="xpop__note">This extension is turned off. Turn it on to use it.</p>
          ) : status === "activating" ? (
            <p className="xpop__note">Starting…</p>
          ) : status === "error" || ext.error ? (
            <p className="xpop__note" data-tone="error">{ext.error ?? "This extension stopped because of an error."}</p>
          ) : (
            <p className="xpop__note">{manifest.description || (running ? "This extension has nothing to show right now." : "Start this extension to use it.")}</p>
          )}
          {ext.warnings.length > 0 && <p className="xpop__note" data-tone="muted">{ext.warnings[0]}</p>}
        </div>
        <footer className="xpop__foot">
          <span className="xpop__by">{manifest.author}</span>
          {off ? (
            <button type="button" className="xpop__btn xpop__btn--primary" onClick={onTurnOn}>Turn on</button>
          ) : running ? (
            <button type="button" className="xpop__btn" onClick={onStop}>Stop</button>
          ) : (
            <button type="button" className="xpop__btn xpop__btn--primary" disabled={status === "activating" || ext.kind !== "package"} onClick={onStart}>Start</button>
          )}
        </footer>
      </div>
    </FloatingWindow>
  );
}
