/**
 * 3.1.0 (Part IV, 19.3) — the Appearance Engine. Three INDEPENDENT dimensions resolved into one appearance, never hard-coded combinations:
 *
 *   UI Mode (dark | light | system)  +  Color Identity (none | 6)  +  Visual Skin (none | 8)  =  unified appearance
 *
 * Changing one dimension preserves the other two. "None" (identity or skin) means "no override": the neutral BlackMusic defaults apply.
 * Mode is not a style and has no None. The resolver is pure (no DOM) so every combination can be tested; the provider applies the result.
 */
export type UiMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const IDENTITY_IDS = ["aurora", "rose-quartz", "cyber-mint", "obsidian-gold", "oceanic", "emerald"] as const;
export type IdentityId = (typeof IDENTITY_IDS)[number];
export type IdentitySelection = IdentityId | "none";

export const SKIN_IDS = ["minimal", "glassmorphism", "neumorphism", "cyberpunk-neon", "brutalist", "luxury-premium", "retro-synthwave", "skeuomorphic"] as const;
export type SkinId = (typeof SKIN_IDS)[number];
export type SkinSelection = SkinId | "none";

export interface Appearance {
  mode: UiMode;
  identity: IdentitySelection;
  skin: SkinSelection;
}
export const DEFAULT_APPEARANCE: Appearance = { mode: "dark", identity: "none", skin: "none" };

export interface IdentityDef {
  id: IdentityId;
  name: string;
  /** The hue family shown on the card ("Purple, Violet, Lavender"). */
  tones: string;
  description: string;
  /** Preview swatch colours (accent, secondary, deep). */
  swatch: [string, string, string];
  accent: string;
  accentStrong: string;
  secondary: string;
  /** Subtle surface tints so the identity colours the whole app, not only the buttons. */
  dark: { bg: string; surface: string; raised: string; sunken: string };
  light: { bg: string; surface: string; raised: string; sunken: string };
}

export const IDENTITIES: Record<IdentityId, IdentityDef> = {
  aurora: {
    id: "aurora", name: "Aurora", tones: "Purple · Violet · Lavender", description: "Cool violet glow with soft lavender highlights.",
    swatch: ["#9b6bff", "#c8b6ff", "#1a1230"], accent: "#9b6bff", accentStrong: "#7f4dea", secondary: "#c8b6ff",
    dark: { bg: "#100d18", surface: "#171325", raised: "#1f1a30", sunken: "#0b0910" }, light: { bg: "#f6f3fc", surface: "#ffffff", raised: "#faf8ff", sunken: "#ece6f8" },
  },
  "rose-quartz": {
    id: "rose-quartz", name: "Rose Quartz", tones: "Pink · Rose · Magenta", description: "Warm rose pinks with a magenta spark.",
    swatch: ["#f04a98", "#ffb3d4", "#2a0f1d"], accent: "#f04a98", accentStrong: "#d12f7c", secondary: "#ffb3d4",
    dark: { bg: "#170d12", surface: "#20121a", raised: "#2a1822", sunken: "#100a0d" }, light: { bg: "#fdf3f7", surface: "#ffffff", raised: "#fff8fb", sunken: "#f8e3ec" },
  },
  "cyber-mint": {
    id: "cyber-mint", name: "Cyber Mint", tones: "Mint · Cyan · Teal", description: "Fresh mint and electric cyan on deep teal.",
    swatch: ["#2de2c0", "#6fe8ff", "#08201f"], accent: "#17c9a8", accentStrong: "#0fa88b", secondary: "#6fe8ff",
    dark: { bg: "#0a1514", surface: "#0f1d1c", raised: "#152726", sunken: "#070f0e" }, light: { bg: "#f0faf8", surface: "#ffffff", raised: "#f6fcfb", sunken: "#dff3ef" },
  },
  "obsidian-gold": {
    id: "obsidian-gold", name: "Obsidian Gold", tones: "Gold · Bronze · Black", description: "Black stone with gold and bronze accents.",
    swatch: ["#e0b04a", "#b87333", "#0d0b07"], accent: "#e0b04a", accentStrong: "#c4952f", secondary: "#b87333",
    dark: { bg: "#0d0b08", surface: "#15120d", raised: "#1e1a12", sunken: "#080705" }, light: { bg: "#faf6ec", surface: "#ffffff", raised: "#fffbf1", sunken: "#f0e8d2" },
  },
  oceanic: {
    id: "oceanic", name: "Oceanic", tones: "Blue · Navy · Ice Blue", description: "Deep navy water with ice-blue light.",
    swatch: ["#3d8bff", "#a9d4ff", "#0a1630"], accent: "#3d8bff", accentStrong: "#2a6fe0", secondary: "#a9d4ff",
    dark: { bg: "#0a101c", surface: "#0f1829", raised: "#152136", sunken: "#070b13" }, light: { bg: "#f1f6fe", surface: "#ffffff", raised: "#f7faff", sunken: "#e0eafa" },
  },
  emerald: {
    id: "emerald", name: "Emerald", tones: "Green · Emerald · Lime", description: "Rich emerald with a lime pop.",
    swatch: ["#22c55e", "#b6f23a", "#0a1f12"], accent: "#1fb455", accentStrong: "#18964a", secondary: "#b6f23a",
    dark: { bg: "#0a140e", surface: "#0f1c14", raised: "#15281c", sunken: "#070e0a" }, light: { bg: "#f1faf4", surface: "#ffffff", raised: "#f7fcf9", sunken: "#dff3e6" },
  },
};

export interface SkinDef {
  id: SkinId;
  name: string;
  description: string;
}
export const SKINS: Record<SkinId, SkinDef> = {
  minimal: { id: "minimal", name: "Minimal / Flat", description: "Flat surfaces, thin lines, no shadows." },
  glassmorphism: { id: "glassmorphism", name: "Glassmorphism", description: "Translucent panels with background blur." },
  neumorphism: { id: "neumorphism", name: "Neumorphism", description: "Soft extruded surfaces, light and shadow." },
  "cyberpunk-neon": { id: "cyberpunk-neon", name: "Cyberpunk / Neon", description: "Glowing edges and neon outlines." },
  brutalist: { id: "brutalist", name: "Brutalist", description: "Hard borders, square corners, heavy offsets." },
  "luxury-premium": { id: "luxury-premium", name: "Luxury / Premium", description: "Fine gold lines and refined depth." },
  "retro-synthwave": { id: "retro-synthwave", name: "Retro / Synthwave", description: "Sunset gradients and grid-line glow." },
  skeuomorphic: { id: "skeuomorphic", name: "Skeuomorphic", description: "Tactile bevels, textures and depth." },
};

export const MODE_CARDS: { id: UiMode; name: string; description: string }[] = [
  { id: "dark", name: "Dark", description: "Near-black surfaces, easy on the eyes." },
  { id: "light", name: "Light", description: "Bright, clean surfaces for daylight." },
  { id: "system", name: "System", description: "Follow your device's light or dark setting." },
];

export function resolveTheme(mode: UiMode, systemPrefersDark: boolean): ResolvedTheme {
  return mode === "system" ? (systemPrefersDark ? "dark" : "light") : mode;
}

export interface ResolvedAppearance {
  theme: ResolvedTheme;
  /** Attribute values for <html>: data-theme, data-identity, data-skin ("none" attributes are omitted by the provider). */
  identity: IdentitySelection;
  skin: SkinSelection;
  /** CSS custom properties to set inline. Empty for identity "none" — the stylesheet defaults then apply untouched. */
  vars: Record<string, string>;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const withAlpha = (hex: string, a: number): string => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

/** Mode + identity + skin → one concrete appearance. Dynamic: no per-combination data anywhere. */
export function resolveAppearance(a: Appearance, systemPrefersDark: boolean): ResolvedAppearance {
  const theme = resolveTheme(a.mode, systemPrefersDark);
  const vars: Record<string, string> = {};
  if (a.identity !== "none") {
    const id = IDENTITIES[a.identity];
    const tint = theme === "dark" ? id.dark : id.light;
    vars["--color-accent"] = id.accent;
    vars["--color-accent-strong"] = id.accentStrong;
    vars["--color-accent-wash"] = withAlpha(id.accent, theme === "dark" ? 0.16 : 0.12);
    vars["--color-secondary"] = id.secondary;
    vars["--color-bg"] = tint.bg;
    vars["--color-surface"] = tint.surface;
    vars["--color-surface-raised"] = tint.raised;
    vars["--color-surface-sunken"] = tint.sunken;
  }
  return { theme, identity: a.identity, skin: a.skin, vars };
}

/** Every token the engine may set — the provider clears exactly these when switching to None, so nothing leaks between selections. */
export const ENGINE_VARS = ["--color-accent", "--color-accent-strong", "--color-accent-wash", "--color-secondary", "--color-bg", "--color-surface", "--color-surface-raised", "--color-surface-sunken"] as const;

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** Defensive: stored values from an older build (or hand-edited) fall back to defaults per dimension, independently. */
export function normalizeAppearance(raw: Partial<Record<keyof Appearance, unknown>> | null | undefined): Appearance {
  return {
    mode: raw?.mode === "dark" || raw?.mode === "light" || raw?.mode === "system" ? raw.mode : DEFAULT_APPEARANCE.mode,
    identity: raw?.identity === "none" || isOneOf(IDENTITY_IDS, raw?.identity) ? (raw!.identity as IdentitySelection) : "none",
    skin: raw?.skin === "none" || isOneOf(SKIN_IDS, raw?.skin) ? (raw!.skin as SkinSelection) : "none",
  };
}
