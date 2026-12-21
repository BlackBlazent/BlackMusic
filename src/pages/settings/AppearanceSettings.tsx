import { useMemo, type CSSProperties } from "react";
import { useTheme } from "@/app/providers/ThemeProvider";
import {
  IDENTITIES, IDENTITY_IDS, MODE_CARDS, SKINS, SKIN_IDS, resolveAppearance,
  type Appearance, type IdentitySelection, type SkinSelection, type UiMode,
} from "@/lib/appearance/appearance";
import "./AppearanceSettings.css";

/**
 * 3.1.0 (Part IV, 19.3) — Settings → Appearance. Two sections:
 *   A. Core UI Mode — Dark / Light / System (defaults, so no "None").
 *   B. Theme and Skin — Color Identity and Visual Skin, independently selectable, each with an explicit None card.
 * Every card is a LIVE thumbnail built from the real design tokens (it carries the same data-theme / data-identity / data-skin attributes
 * the app root does), not a picture. Hover/focus previews the whole app instantly; click saves. The other two dimensions are always kept.
 */
export function AppearanceEngineSettings() {
  const { mode, identity, skin, theme, setMode, setIdentity, setSkin, previewAppearance } = useTheme();
  const current: Appearance = { mode, identity, skin };

  return (
    <>
      <section className="settings__section pv-section" aria-labelledby="pv-mode-h">
        <h2 id="pv-mode-h">Core UI Mode</h2>
        <p>The base brightness. Color Identity and Visual Skin below are applied on top of it.</p>
        <div className="pv-grid" role="radiogroup" aria-label="Core UI mode">
          {MODE_CARDS.map((m) => (
            <PreviewCard
              key={m.id}
              name={m.name}
              description={m.description}
              selected={mode === m.id}
              appearance={{ ...current, mode: m.id, identity, skin }}
              systemTheme={theme}
              kind="mode"
              onSelect={() => setMode(m.id as UiMode)}
            />
          ))}
        </div>
      </section>

      <section className="settings__section pv-section" aria-labelledby="pv-theme-h">
        <h2 id="pv-theme-h">Theme and Skin</h2>
        <p>Pick a Color Identity and a Visual Skin — they combine freely. Choose None to use BlackMusic's neutral default for either one.</p>

        <h3 className="pv-subhead">Color Identity</h3>
        <div className="pv-grid" role="radiogroup" aria-label="Color identity">
          <PreviewCard
            name="None" description="BlackMusic's default colours." selected={identity === "none"} kind="identity-none"
            appearance={{ ...current, identity: "none" }} systemTheme={theme}
            onSelect={() => setIdentity("none")} onPreview={(on) => previewAppearance(on ? { identity: "none" } : null)}
          />
          {IDENTITY_IDS.map((id) => (
            <PreviewCard
              key={id} name={IDENTITIES[id].name} description={IDENTITIES[id].tones} selected={identity === id} kind="identity"
              appearance={{ ...current, identity: id }} systemTheme={theme}
              onSelect={() => setIdentity(id as IdentitySelection)} onPreview={(on) => previewAppearance(on ? { identity: id } : null)}
            />
          ))}
        </div>

        <h3 className="pv-subhead">Visual Skin</h3>
        <div className="pv-grid" role="radiogroup" aria-label="Visual skin">
          <PreviewCard
            name="None" description="Plain BlackMusic styling." selected={skin === "none"} kind="skin-none"
            appearance={{ ...current, skin: "none" }} systemTheme={theme}
            onSelect={() => setSkin("none")} onPreview={(on) => previewAppearance(on ? { skin: "none" } : null)}
          />
          {SKIN_IDS.map((id) => (
            <PreviewCard
              key={id} name={SKINS[id].name} description={SKINS[id].description} selected={skin === id} kind="skin"
              appearance={{ ...current, skin: id }} systemTheme={theme}
              onSelect={() => setSkin(id as SkinSelection)} onPreview={(on) => previewAppearance(on ? { skin: id } : null)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

function PreviewCard({
  name, description, selected, appearance, kind, onSelect, onPreview, systemTheme,
}: {
  name: string; description: string; selected: boolean; appearance: Appearance; kind: string; systemTheme: "dark" | "light";
  onSelect: () => void; onPreview?: (on: boolean) => void;
}) {
  // The card resolves its OWN appearance (never the app's), so a "Rose Quartz" card always shows Rose Quartz, whatever is active.
  const resolved = useMemo(() => resolveAppearance(appearance, systemTheme === "dark"), [appearance, systemTheme]);
  return (
    <button
      type="button" role="radio" aria-checked={selected} className="pv-tile" data-selected={selected}
      onClick={onSelect}
      onMouseEnter={() => onPreview?.(true)} onMouseLeave={() => onPreview?.(false)}
      onFocus={() => onPreview?.(true)} onBlur={() => onPreview?.(false)}
    >
      <span
        className="pv-card pv-stage" data-theme={resolved.theme} data-identity={resolved.identity === "none" ? undefined : resolved.identity}
        data-skin={resolved.skin === "none" ? undefined : resolved.skin} data-selected={selected} data-kind={kind}
        style={resolved.vars as CSSProperties} aria-hidden="true"
      >
        <span className="pv-card__pill">{kind.startsWith("mode") ? "UI MODE" : kind.startsWith("identity") ? "COLOR" : "SKIN"}</span>
        <span className="pv-mini">
          <span className="pv-mini__side"><i /><i /><i /></span>
          <span className="pv-mini__main">
            <b className="pv-mini__title">Home</b>
            <span className="pv-mini__row"><u /><em /></span>
            <span className="pv-mini__row"><u /><em /></span>
            <span className="pv-mini__bar"><s /></span>
          </span>
        </span>
        <span className="pv-card__cta">USE THIS THEME</span>
      </span>
      <span className="pv-tile__meta">
        <strong>{name}</strong>
        <small>{description}</small>
      </span>
      <span className="pv-tile__check" aria-hidden="true">{selected ? "✓" : ""}</span>
      {selected && <span className="pv-sr">Selected</span>}
    </button>
  );
}
