// Color themes for the OpenDex TUI.
//
// Only backgrounds, the text scale, and neutral borders vary between
// themes. Status colors (green/red/blue/amber/yellow), the selection
// blue, the thought accent, and the queued-entry purple are part of
// the fixed design language and stay constant, so every theme keeps
// the same one-accent semantics.

export interface Theme {
  name: string;
  root: string;         // app background behind everything
  panel: string;        // feed cards, code blocks, slash rows
  modal: string;        // modal surfaces
  input: string;        // composer box
  border: string;       // card borders, inline-code bg, selected rows
  borderStrong: string; // separators, disabled borders
  text: string;         // body text
  focus: string;        // headings, active-row text
  textSoft: string;     // secondary text, diff context lines
  textDim: string;      // secondary labels, quoted text
  textMute: string;     // hints, idle labels, keys
  textFaint: string;    // decorative borders only
}

// zinc: the audited default - identical to the pre-theme literals.
export const zincTheme: Theme = {
  name: "zinc",
  root: "#111113",
  panel: "#16161a",
  modal: "#18181b",
  input: "#1a1a1e",
  border: "#27272a",
  borderStrong: "#3f3f46",
  text: "#e4e4e7",
  focus: "#f4f4f5",
  textSoft: "#d4d4d8",
  textDim: "#a1a1aa",
  textMute: "#71717a",
  textFaint: "#52525b"
};

// midnight: blue-black surfaces, cool slate text scale.
export const midnightTheme: Theme = {
  name: "midnight",
  root: "#0a0d13",
  panel: "#0f141f",
  modal: "#121826",
  input: "#151d2e",
  border: "#202b3d",
  borderStrong: "#2d3a52",
  text: "#dde5f2",
  focus: "#f4f7fc",
  textSoft: "#c3cddd",
  textDim: "#94a3b8",
  textMute: "#64748b",
  textFaint: "#475569"
};

// contrast: true-black surfaces with the text scale pushed up for
// readability in bright rooms (WCAG-friendly step spacing).
export const contrastTheme: Theme = {
  name: "contrast",
  root: "#000000",
  panel: "#0b0b0d",
  modal: "#101013",
  input: "#161619",
  border: "#3a3a40",
  borderStrong: "#52525b",
  text: "#f4f4f5",
  focus: "#ffffff",
  textSoft: "#e4e4e7",
  textDim: "#c0c0c6",
  textMute: "#9a9aa2",
  textFaint: "#71717a"
};

export const themes: Record<string, Theme> = {
  zinc: zincTheme,
  midnight: midnightTheme,
  contrast: contrastTheme
};

let current: Theme = zincTheme;

export function getTheme(): Theme {
  return current;
}

export function setTheme(name: string): void {
  current = themes[name] || zincTheme;
}

export function themeNames(): string[] {
  return Object.keys(themes);
}
