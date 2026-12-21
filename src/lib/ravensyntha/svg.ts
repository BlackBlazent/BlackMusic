/**
 * Extension icons are drawn only through <img src="blob:…">, where scripts never run — and are validated anyway: an icon carrying script,
 * event handlers, foreign content or external references is rejected, not "cleaned". (Mirror of packages/ravensyntha/lib/svg.mjs.)
 */
export function validateSvg(text: string): string | null {
  if (typeof text !== "string" || text.length === 0) return "empty file";
  if (text.length > 256 * 1024) return "larger than 256 KB";
  if (!/<svg[\s>]/i.test(text)) return "not an SVG";
  if (/<\s*script/i.test(text)) return "contains a <script>";
  if (/<\s*(foreignObject|iframe|embed|object|audio|video|link|style\b[^>]*@import)/i.test(text)) return "contains embedded/foreign content";
  if (/\son[a-z]+\s*=/i.test(text)) return "contains an event handler";
  if (/(href|xlink:href|src)\s*=\s*["']\s*(?!#|data:image\/(png|jpe?g|gif|webp);base64,)[^"']/i.test(text)) return "references an external resource";
  if (/url\(\s*["']?\s*(?!#)(?:https?:|\/\/|javascript:)/i.test(text)) return "references an external resource";
  if (/javascript:/i.test(text)) return "contains a javascript: link";
  if (/<!ENTITY/i.test(text)) return "declares XML entities";
  return null;
}
