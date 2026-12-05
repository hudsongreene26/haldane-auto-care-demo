// WCAG 2.x relative luminance and contrast ratio. Used by /scaffold-check (build time) and the README report.

const hexToRgb = (hex) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

/** Token values (tokens.css) plus derived values (global.css). */
export const C = {
  page: "#F4F7FA", surface: "#FFFFFF", ink: "#0E1B2C", navy: "#12294A", deepInk: "#0A1424", orange: "#E07A1F",
  accentText: "#A8500A", neutral: "#D5DEE8", muted: "#4A5B70", steel: "#8FA3BA", onNavy: "#F4F7FA",
  borderField: "#72869E", gridLine: "#1F3A63", success: "#1E7A4D", successBg: "#E3F3EA", error: "#B3261E",
  errorBg: "#FBEAE8",
  hoverOrange: "#E58F41", // derived, global.css --hover-orange
};

/**
 * Colour pairs the Figma components (and the derived hover/focus states) actually use.
 * kind: text (needs 4.5), ui (non-text boundary or focus indicator, needs 3), decorative (no requirement).
 */
export const pairs = [
  { fg: "ink", bg: "page", where: "Body text, headings, section titles on page", kind: "text" },
  { fg: "ink", bg: "surface", where: "Field value, chip label, day cell, checkbox label, FAQ card", kind: "text" },
  { fg: "ink", bg: "orange", where: "Primary button label, CTA band heading, call bar 'Book a time'", kind: "text" },
  { fg: "ink", bg: "hoverOrange", where: "Primary button hover (derived)", kind: "text" },
  { fg: "ink", bg: "neutral", where: "Info alert, demo banner", kind: "text" },
  { fg: "ink", bg: "errorBg", where: "Error alert text", kind: "text" },
  { fg: "ink", bg: "successBg", where: "Success alert text", kind: "text" },
  { fg: "onNavy", bg: "navy", where: "Secondary button, selected chip/day, nav links, logo, headings on navy", kind: "text" },
  { fg: "onNavy", bg: "deepInk", where: "Top bar status and phone, footer values, ghost button on call bar, secondary hover", kind: "text" },
  { fg: "muted", bg: "page", where: "Secondary text, hints, section notes on page", kind: "text" },
  { fg: "muted", bg: "surface", where: "Placeholder, field hint, textarea counter", kind: "text" },
  { fg: "muted", bg: "neutral", where: "Full day cell (disabled control: exempt, listed for reference)", kind: "text" },
  { fg: "steel", bg: "navy", where: "Logo 'AUTO CARE', schematic caption, notes on navy", kind: "text" },
  { fg: "steel", bg: "deepInk", where: "Footer keys and disclosure", kind: "text" },
  { fg: "accentText", bg: "page", where: "Eyebrows (mono/label 12px) on page", kind: "text" },
  { fg: "accentText", bg: "surface", where: "Eyebrows on white cards", kind: "text" },
  { fg: "orange", bg: "navy", where: "Eyebrow on navy (How it works), 12px mono: passes AA but below the brief's 14px-bold guidance", kind: "text" },
  { fg: "error", bg: "surface", where: "Field / textarea / checkbox error message", kind: "text" },
  { fg: "error", bg: "page", where: "Error message on page", kind: "text" },
  { fg: "error", bg: "errorBg", where: "Error alert glyph '!'", kind: "text" },
  { fg: "success", bg: "successBg", where: "Success alert glyph", kind: "text" },
  { fg: "borderField", bg: "surface", where: "Field / textarea default outline", kind: "ui" },
  { fg: "borderField", bg: "page", where: "Field outline where the field sits on page", kind: "ui" },
  { fg: "ink", bg: "surface", where: "Checkbox box border, outline button border, chip hover border", kind: "ui" },
  { fg: "navy", bg: "surface", where: "Field focus border, focus ring on white", kind: "ui" },
  { fg: "navy", bg: "page", where: "Focus ring on page", kind: "ui" },
  { fg: "orange", bg: "navy", where: "Focus ring on navy", kind: "ui" },
  { fg: "orange", bg: "deepInk", where: "Focus ring on deep ink (top bar, footer, call bar)", kind: "ui" },
  { fg: "onNavy", bg: "navy", where: "Ghost-on-dark button outline", kind: "ui" },
  { fg: "error", bg: "surface", where: "Error border", kind: "ui" },
  { fg: "neutral", bg: "surface", where: "Chip and day cell default border (label text identifies the control)", kind: "decorative" },
  { fg: "neutral", bg: "page", where: "Hairlines, dividers", kind: "decorative" },
  { fg: "gridLine", bg: "navy", where: "Blueprint grid, menu button border", kind: "decorative" },
  { fg: "gridLine", bg: "deepInk", where: "Footer title-block cell borders", kind: "decorative" },
];

export const evaluate = (p) => {
  const ratio = contrast(C[p.fg], C[p.bg]);
  const need = p.kind === "text" ? 4.5 : p.kind === "ui" ? 3 : 0;
  return { ...p, fgHex: C[p.fg], bgHex: C[p.bg], ratio, need, pass: ratio >= need };
};
