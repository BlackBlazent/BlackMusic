import { useState } from "react";
import type { UiNode } from "@/lib/ravensyntha/hooks";
import { useExtensions } from "@/app/context/ExtensionsContext";
import "./ExtensionUi.css";

/**
 * Renders an extension's declarative UI with BlackMusic's own components. Extensions never supply DOM, HTML, CSS or script — only this
 * vocabulary (text, heading, button, input, progress, list, row, column) — so nothing an extension sends can run code in the app or restyle
 * it. User actions go back to the extension as `onAction(id, value)` messages.
 */
export function ExtensionUiNode({ node, onAction }: { node: UiNode; onAction: (id: string, value?: unknown) => void }) {
  switch (node.type) {
    case "text": return <p className="xui__text" data-tone={node.tone ?? "normal"}>{node.text}</p>;
    case "heading": return <h4 className="xui__heading">{node.text}</h4>;
    case "button": return <button type="button" className="xui__button" disabled={node.disabled} onClick={() => onAction(node.id)}>{node.label}</button>;
    case "input": return <XuiInput node={node} onAction={onAction} />;
    case "progress": return (
      <div className="xui__progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(node.value * 100)} aria-label={node.label}>
        <span style={{ width: `${node.value * 100}%` }} />{node.label && <small>{node.label}</small>}
      </div>
    );
    case "list": return (
      <ul className="xui__list">
        {node.items.map((i, k) => (
          <li key={i.id ?? k}>{i.id ? <button type="button" onClick={() => onAction(i.id!)}><strong>{i.title}</strong>{i.subtitle && <small>{i.subtitle}</small>}</button> : <><strong>{i.title}</strong>{i.subtitle && <small>{i.subtitle}</small>}</>}</li>
        ))}
      </ul>
    );
    case "row": return <div className="xui__row">{node.children.map((c, i) => <ExtensionUiNode key={i} node={c} onAction={onAction} />)}</div>;
    case "column": return <div className="xui__column">{node.children.map((c, i) => <ExtensionUiNode key={i} node={c} onAction={onAction} />)}</div>;
  }
}

function XuiInput({ node, onAction }: { node: Extract<UiNode, { type: "input" }>; onAction: (id: string, value?: unknown) => void }) {
  const [v, setV] = useState(node.value ?? "");
  return (
    <input className="xui__input" value={v} placeholder={node.placeholder} aria-label={node.placeholder ?? node.id} maxLength={500}
      onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") onAction(node.id, v); }} onBlur={() => onAction(node.id, v)} />
  );
}

/** All active extensions' UI for one area on one page. Renders nothing when there is none (so it never reserves empty space). */
export function ExtensionArea({ area, page, className }: { area: "navigation" | "container" | "footer"; page: string; className?: string }) {
  const { manager, version } = useExtensions();
  void version; // re-render when the manager's snapshot changes
  const entries = manager.uiEntries(area, page);
  if (entries.length === 0) return null;
  return (
    <div className={["xui", `xui--${area}`, className].filter(Boolean).join(" ")}>
      {entries.map((e) => (
        <section key={e.id} className="xui__card" aria-label={e.name}>
          {area === "container" && (
            <header className="xui__head">{e.iconUrl && <img src={e.iconUrl} alt="" width={16} height={16} draggable={false} />}<span>{e.name}</span></header>
          )}
          <ExtensionUiNode node={e.node} onAction={(id, value) => manager.sendAction(e.id, id, value)} />
        </section>
      ))}
    </div>
  );
}
