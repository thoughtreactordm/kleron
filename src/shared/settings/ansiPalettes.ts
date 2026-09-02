// ---------------------------------------------------------------------------
// Curated ANSI 16-color palette presets for the terminal
// ---------------------------------------------------------------------------
// Each named palette has a dark and a light variant. The 16 ANSI slots are
// not a mechanical invert of each other — yellow that reads on stone-900
// washes out on stone-50 — so the light sets are designed, not derived.
// Solarized is the exception: the official 16-color table is shared, and
// only the terminal chrome (background / foreground) changes with the mode.

/** The 16 standard ANSI terminal colors. All values are hex strings (#rrggbb). */
export interface AnsiPalette {
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

/** Standard terminal colors — VS Code Dark+. */
const defaultDark: AnsiPalette = {
  black: '#000000',
  red: '#cd3131',
  green: '#0dbc79',
  yellow: '#e5e510',
  blue: '#2472c8',
  magenta: '#bc3fbc',
  cyan: '#11a8cd',
  white: '#e5e5e5',
  brightBlack: '#666666',
  brightRed: '#f14c4c',
  brightGreen: '#23d18b',
  brightYellow: '#f5f543',
  brightBlue: '#3b8eea',
  brightMagenta: '#d670d6',
  brightCyan: '#29b8db',
  brightWhite: '#ffffff'
}

/** VS Code Light+ — same hues, ink-weight so they sit on a light cell. */
const defaultLight: AnsiPalette = {
  black: '#000000',
  red: '#cd3131',
  green: '#00bc00',
  yellow: '#949800',
  blue: '#0451a5',
  magenta: '#bc05bc',
  cyan: '#0598bc',
  white: '#555555',
  brightBlack: '#666666',
  brightRed: '#cd3131',
  brightGreen: '#14ce14',
  brightYellow: '#b5ba00',
  brightBlue: '#0451a5',
  brightMagenta: '#bc05bc',
  brightCyan: '#0598bc',
  brightWhite: '#a5a5a5'
}

/** Official Solarized 16-color table — shared by dark and light. */
const solarized: AnsiPalette = {
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#002b36',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3'
}

/** Atom One Dark. */
const oneDark: AnsiPalette = {
  black: '#282c34',
  red: '#e06c75',
  green: '#98c379',
  yellow: '#e5c07b',
  blue: '#61afef',
  magenta: '#c678dd',
  cyan: '#56b6c2',
  white: '#abb2bf',
  brightBlack: '#5c6370',
  brightRed: '#e06c75',
  brightGreen: '#98c379',
  brightYellow: '#e5c07b',
  brightBlue: '#61afef',
  brightMagenta: '#c678dd',
  brightCyan: '#56b6c2',
  brightWhite: '#ffffff'
}

/** Atom One Light — same family, darker inks on paper. */
const oneLight: AnsiPalette = {
  black: '#383a42',
  red: '#e45649',
  green: '#50a14f',
  yellow: '#c18401',
  blue: '#4078f2',
  magenta: '#a626a4',
  cyan: '#0184bc',
  white: '#a0a1a7',
  brightBlack: '#4f525e',
  brightRed: '#ca1243',
  brightGreen: '#2d8a2f',
  brightYellow: '#c18401',
  brightBlue: '#4078f2',
  brightMagenta: '#a626a4',
  brightCyan: '#0184bc',
  brightWhite: '#383a42'
}

/** Dracula. */
const draculaDark: AnsiPalette = {
  black: '#21222c',
  red: '#ff5555',
  green: '#50fa7b',
  yellow: '#f1fa8c',
  blue: '#bd93f9',
  magenta: '#ff79c6',
  cyan: '#8be9fd',
  white: '#f8f8f2',
  brightBlack: '#6272a4',
  brightRed: '#ff6e6e',
  brightGreen: '#69ff94',
  brightYellow: '#ffffa5',
  brightBlue: '#d6acff',
  brightMagenta: '#ff92df',
  brightCyan: '#a4ffff',
  brightWhite: '#ffffff'
}

/**
 * Alucard-informed Dracula light — the same magenta/cyan/purple identity,
 * shifted down in luminance so it reads on a cream cell instead of #282a36.
 */
const draculaLight: AnsiPalette = {
  black: '#545246',
  red: '#a30d2d',
  green: '#317a26',
  yellow: '#7c5009',
  blue: '#1e6ea7',
  magenta: '#a24186',
  cyan: '#007f7d',
  white: '#6c664b',
  brightBlack: '#7a7668',
  brightRed: '#cb3a2a',
  brightGreen: '#4b8b31',
  brightYellow: '#ae7e18',
  brightBlue: '#2a82bb',
  brightMagenta: '#bc6aa0',
  brightCyan: '#1d9a97',
  brightWhite: '#1b1918'
}

const ANSI_PALETTES_DARK: Record<string, AnsiPalette> = {
  default: defaultDark,
  solarized,
  oneDark,
  dracula: draculaDark
}

const ANSI_PALETTES_LIGHT: Record<string, AnsiPalette> = {
  default: defaultLight,
  solarized,
  oneDark: oneLight,
  dracula: draculaLight
}

/** Dark variants — the historical export. Prefer `resolveAnsiPalette`. */
export const ANSI_PALETTES: Record<string, AnsiPalette> = ANSI_PALETTES_DARK

/** Pick the light or dark 16-color table for a named palette. */
export function resolveAnsiPalette(id: string, isLight = false): AnsiPalette {
  const table = isLight ? ANSI_PALETTES_LIGHT : ANSI_PALETTES_DARK
  return table[id] ?? table['default']
}
