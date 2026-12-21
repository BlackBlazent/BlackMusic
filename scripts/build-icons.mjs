#!/usr/bin/env node
/**
 * 3.1.0 (spec 5.4 / 19.5) — generates BlackMusic's ORIGINAL playground/toolbar SVG icons into
 * public/assets/media/images/icons/general/playground/. One generator = one set of rules:
 *   viewBox 0 0 24 24 · stroke 1.8 · round caps/joins · neutral stroke #8C92A6 (readable on dark AND light themes) · accent detail #FF3B6B.
 * Every glyph below is drawn from plain geometry for BlackMusic — no third-party icon artwork.
 * Run: node scripts/build-icons.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INK = "#8C92A6";
const HOT = "#FF3B6B";
const out = join(process.cwd(), "public/assets/media/images/icons/general/playground");
mkdirSync(out, { recursive: true });

const ink = (d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
const hot = (d) => `<path d="${d}" fill="none" stroke="${HOT}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (x, y, r = 1.4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${HOT}"/>`;
const ring = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${INK}" stroke-width="1.8"/>`;

const icons = {
  // Audio Cutter / Trimmer — two blades crossing over two finger rings (replaces the "✂" text glyph)
  cutter: ring(6.5, 17.5, 2.6) + ring(17.5, 17.5, 2.6) + ink("M8.4 15.6L18 4.5") + hot("M15.6 15.6L6 4.5"),
  // Add lyrics file — a page with text lines and a plus
  "lyrics-file": ink("M6 3.5h8l4 4V20.5H6z") + ink("M14 3.5v4h4") + ink("M9 12h6M9 15.5h4") + hot("M17.5 17.5v4M15.5 19.5h4"),
  // Lyrics style — a large and a small letter, styled
  "lyrics-style": ink("M3.5 19L8.5 5l5 14") + ink("M5.3 14.5h6.4") + hot("M15 19l2.8-7 2.7 7") + hot("M16 17h3.6"),
  // Volume normalizer — uneven bars levelled by a line
  normalizer: ink("M5 18V12M9 18V8M13 18V14M17 18V10") + hot("M3.5 12.5h17") + dot(20.5, 12.5),
  // Focus zones — a timeline with a highlighted region
  "focus-zones": ink("M3 12h18") + hot("M8 8v8M15 8v8") + hot("M8 12h7") + ink("M3 8v8M21 8v8"),
  // Pitch shifter — a wave with a rising and falling arrow
  pitch: ink("M3 12c2-6 4-6 6 0s4 6 6 0") + hot("M19 18V6M16.5 8.5L19 6l2.5 2.5"),
  // Meet room / session share — two people joined by a link
  "meet-room": ring(8, 8.5, 2.6) + ring(16.5, 8.5, 2.6) + ink("M3.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5") + hot("M13.5 19c0-2.4 1.4-4 3.4-4s3.6 1.6 3.6 4"),
  // Equalizer — three sliders
  equalizer: ink("M6 4v16M12 4v16M18 4v16") + `<rect x="4" y="13" width="4" height="3" rx="1" fill="${HOT}"/><rect x="10" y="7" width="4" height="3" rx="1" fill="${HOT}"/><rect x="16" y="11" width="4" height="3" rx="1" fill="${HOT}"/>`,
  // Audio filters — a funnel with a wave through it
  filters: ink("M3.5 5h17l-6.5 7.5V19l-4 1.5v-8z") + hot("M7 8.5c1-1.4 2-1.4 3 0s2 1.4 3 0"),
  // Visualization effects — spectrum bars
  visualizer: ink("M5 20v-6M9 20V8M13 20V11M17 20V5") + hot("M3 20h18"),
  // Track insights — a gauge
  insights: ink("M4 17a8 8 0 1 1 16 0") + hot("M12 17l4-5") + dot(12, 17, 1.6) + ink("M8 21h8"),
  // Radio simulation — a receiver with an antenna and dial
  radio: ink("M4 9h16v11H4z") + ink("M7 9l10-5") + ring(9, 14.5, 2.3) + hot("M14.5 13.5h3.5M14.5 16.5h3.5"),
  // Sound mood lighting — a bulb with rays
  mood: ink("M9 17.5h6M10 20.5h4") + hot("M8 14.5a5 5 0 1 1 8 0c-.8 1-1 1.6-1 3h-6c0-1.4-.2-2-1-3z") + ink("M12 1.5v1.8M3.8 5.3L5 6.5M20.2 5.3L19 6.5"),
  // Deep sleep auto-fader — a moon above a falling level
  deepsleep: ink("M17.5 13.2A7.2 7.2 0 0 1 9.3 4.5a7.2 7.2 0 1 0 8.2 8.7z") + hot("M16 3.5h4l-4 4h4"),
  // Auto volume adjust — a speaker with a self-correcting arc
  // Close — a bold X
  close: ink("M6 6l12 12") + hot("M18 6L6 18"),
  // Play — a rounded triangle
  play: `<path d="M8 5.5v13l11-6.5z" fill="${HOT}" stroke="${HOT}" stroke-width="1.8" stroke-linejoin="round"/>`,
  // Locate / jump to the playing item — a target
  locate: ring(12, 12, 6) + hot("M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4") + dot(12, 12, 1.8),
  // Smart / automatic — a bolt
  bolt: `<path d="M13.5 3L5.5 13.5h5.5L10 21l8.5-11h-5.5z" fill="none" stroke="${HOT}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`,
  // Minimize / restore — window chrome
  minimize: ink("M6 17h12"),
  restore: ink("M6 6h12v12H6z"),
  "auto-volume": ink("M4 9.5h3.5L12 6v12l-4.5-3.5H4z") + hot("M15.5 9a4 4 0 0 1 0 6") + ink("M18 6.5a8 8 0 0 1 0 11"),
};

for (const [name, body] of Object.entries(icons)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" role="img"><title>${name.replace(/-/g, " ")}</title>${body}</svg>\n`;
  writeFileSync(join(out, `${name}.svg`), svg);
}
console.log(`wrote ${Object.keys(icons).length} icons -> ${out}`);
