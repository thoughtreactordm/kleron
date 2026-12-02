import { readFile, readdir } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AA_NORMAL,
  BUILT_IN_THEMES,
  CONTRAST_PAIRS,
  DARK_SURFACES,
  contrastRatio,
  findContrastFailures,
  oklch,
  parseColor,
  resolveTheme
} from '../src/shared/theme/index.ts'

// Every colour in the renderer (and the shared code it imports) should come from the theme token layer: Nuxt UI
// semantic classes (`text-error`, `bg-elevated`), the themed ramps (`primary-*`,
// `neutral-*`, …) or `--ui-*` variables. This flags colours that bypass it.
//
// A colour that is fixed on purpose (categorical ramps, QR ink, video
// letterboxing) opts out with a `raw-colour-ok: <reason>` comment on the same
// line or the line above. Files that are categorical throughout are listed below.
//
// Two contrast checks run alongside it (WS49-3), so a regression fails lint:
//  - every built-in theme, in every mode and dark surface, meets CONTRAST_PAIRS;
//  - a `text-<token>/NN` opacity class still clears WCAG AA (4.5:1) on the
//    window and on a raised panel in every built-in. Fading a text token is how
//    secondary text used to slip under AA; use a lower text weight instead, or
//    mark a non-text use with `contrast-ok: <reason>`.
//
// Runs under vite-node so it can import the theme layer's TypeScript directly.

const repo = fileURLToPath(new URL('../', import.meta.url))
const ROOTS = ['src/renderer/src', 'src/shared']

// Paths are repo-relative with forward slashes; a trailing `/` skips a directory.
const ALLOWED_FILES = new Set([
  // Pokémon type colours are the franchise's, not the theme's.
  'src/renderer/src/widgets/PokemonFlyout.vue',
  // Widget manifests name badge colours directly (`red`, `blue`, …).
  'src/renderer/src/components/layout/WidgetSlot.vue',
  // Inline SVG artwork; its colours are the logo's, plus Inkscape metadata.
  'src/renderer/src/components/layout/Logo.vue',
  // The kanban priority ramp and the `in-review` violet are fixed on purpose.
  'src/renderer/src/utils/kanbanMeta.ts',
  // The theme token layer itself: palettes, ramps and hex conversion.
  'src/shared/theme/',
  // Terminal ANSI palettes are fixed colour tables, not theme tokens.
  'src/shared/settings/ansiPalettes.ts'
])

// Vue slot shorthand (`<template #add-row>`, `<template #face>`) is not a hex
// colour, even when the slot name only uses the letters a–f.
const SLOT_SHORTHAND = /<template\b[^>]*\s$/

const PALETTES =
  'slate|gray|zinc|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const UTILITIES =
  'bg|text|border(?:-[trblxyse])?|ring|fill|stroke|from|via|to|outline|decoration|divide|shadow|accent|caret|placeholder'

const CHECKS = [
  // `neutral-*` is absent on purpose: Nuxt UI routes it through the theme ramp.
  ['palette utility', new RegExp(`\\b(?:${UTILITIES})-(?:${PALETTES})-\\d{2,3}\\b`, 'g')],
  ['palette utility', new RegExp(`\\b(?:${UTILITIES})-(?:white|black)\\b`, 'g')],
  ['palette variable', new RegExp(`--color-(?:${PALETTES}|white|black)\\b`, 'g')],
  ['hex colour', /(?<![\w&#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g],
  ['colour function', /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[\d.]/g],
  [
    'colour keyword',
    /\b(?:color|background(?:-color)?|border(?:-[a-z]+)?-color|fill|stroke):\s*(?:white|black)\b/g
  ]
]

const COMMENT_LINE = /^\s*(?:\*|\/\/|\/\*|<!--)/
const OPT_OUT = 'raw-colour-ok'
const CONTRAST_OPT_OUT = 'contrast-ok'
const findings = []
const contrastFindings = []

/* -------------------------------------------------------------------------- */
/* Token contrast                                                              */
/* -------------------------------------------------------------------------- */

/** Every built-in, both modes, and each dark surface depth. */
const RESOLVED = BUILT_IN_THEMES.flatMap((theme) =>
  [
    { mode: 'light', darkSurface: 'default' },
    ...DARK_SURFACES.map((darkSurface) => ({ mode: 'dark', darkSurface }))
  ].map(({ mode, darkSurface }) => ({
    label: `${theme.id}/${mode}${darkSurface === 'default' ? '' : `/${darkSurface}`}`,
    tokens: resolveTheme({ theme, mode, darkSurface }).tokens
  }))
)

for (const { label, tokens } of RESOLVED) {
  for (const f of findContrastFailures(tokens, CONTRAST_PAIRS)) {
    contrastFindings.push(
      `${label} ${f.pair.foreground} on ${f.pair.background} (${f.pair.where}): ` +
        `${f.ratio.toFixed(2)} < ${f.required}`
    )
  }
}

// Nuxt UI text utilities → the token each one paints with.
const TEXT_TOKENS = {
  dimmed: 'text.dimmed',
  muted: 'text.muted',
  toned: 'text.toned',
  default: 'text.base',
  highlighted: 'text.highlighted',
  primary: 'accent.primary',
  secondary: 'accent.secondary',
  success: 'accent.success',
  info: 'accent.info',
  warning: 'accent.warning',
  error: 'accent.error'
}
const TEXT_OPACITY = new RegExp(
  `\\btext-(${Object.keys(TEXT_TOKENS).join('|')})\\/(\\d{1,3})\\b`,
  'g'
)
const OPACITY_SURFACES = ['surface.base', 'surface.elevated']

/** The lowest ratio a token at `alpha` reaches on either surface in any built-in. */
const worstRatioCache = new Map()
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function worstRatio(token, alpha) {
  const key = `${token}/${alpha}`
  if (worstRatioCache.has(key)) return worstRatioCache.get(key)
  let worst = Infinity
  for (const { tokens } of RESOLVED) {
    const fg = parseColor(tokens.get(token) ?? '')
    if (!fg) continue
    for (const surface of OPACITY_SURFACES) {
      const bg = parseColor(tokens.get(surface) ?? '')
      if (!bg) continue
      worst = Math.min(worst, contrastRatio(oklch(fg.l, fg.c, fg.h, fg.alpha * alpha), bg))
    }
  }
  worstRatioCache.set(key, worst)
  return worst
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    // Forward slashes on every OS: ALLOWED_FILES is written that way, and on
    // Windows `relative` returns backslashes, so the allowlist never matched.
    const file = relative(repo, path).split(sep).join('/')
    if (ALLOWED_FILES.has(entry.isDirectory() ? `${file}/` : file)) continue
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') await scan(path)
      continue
    }
    if (!['.vue', '.css', '.ts'].includes(extname(entry.name))) continue
    if (/\.(?:test|spec)\.ts$/.test(entry.name)) continue

    const lines = (await readFile(path, 'utf8')).split('\n')
    // An HTML opt-out above a multi-line opening tag covers the whole tag,
    // since a comment cannot sit between its attributes.
    let inCoveredTag = false
    lines.forEach((text, i) => {
      const previous = lines[i - 1] ?? ''
      const opensCoveredTag =
        /^\s*<!--/.test(previous) && previous.includes(OPT_OUT) && /^\s*<[\w-]+/.test(text)
      const covered = inCoveredTag || text.includes(OPT_OUT) || previous.includes(OPT_OUT)
      if (inCoveredTag && />\s*$/.test(text)) inCoveredTag = false
      if (opensCoveredTag && !/>\s*$/.test(text)) inCoveredTag = true
      if (COMMENT_LINE.test(text)) return
      if (!text.includes(CONTRAST_OPT_OUT) && !previous.includes(CONTRAST_OPT_OUT)) {
        for (const match of text.matchAll(TEXT_OPACITY)) {
          const ratio = worstRatio(TEXT_TOKENS[match[1]], Number(match[2]) / 100)
          if (ratio < AA_NORMAL) {
            contrastFindings.push(
              `${file}:${i + 1} ${match[0]} reaches ${ratio.toFixed(2)}:1 (needs ${AA_NORMAL})`
            )
          }
        }
      }
      if (covered) return
      for (const [label, pattern] of CHECKS) {
        for (const match of text.matchAll(pattern)) {
          if (label === 'hex colour' && SLOT_SHORTHAND.test(text.slice(0, match.index))) continue
          findings.push(`${file}:${i + 1} ${label}: ${match[0]}`)
        }
      }
    })
  }
}

for (const dir of ROOTS) await scan(join(repo, dir))

if (contrastFindings.length > 0) {
  console.error('Text below WCAG AA contrast found:')
  console.error(contrastFindings.join('\n'))
  console.error(
    `\nRaise the token in src/shared/theme/, use a lower text weight (text-dimmed) instead of ` +
      `fading one, or mark a non-text use with "${CONTRAST_OPT_OUT}: <reason>".\n`
  )
  process.exitCode = 1
}

if (findings.length > 0) {
  console.error('Colours outside the theme token layer found:')
  console.error(findings.join('\n'))
  console.error(
    `\nUse a semantic class or --ui-* variable, or mark a deliberate one with "${OPT_OUT}: <reason>".`
  )
  process.exitCode = 1
} else if (contrastFindings.length === 0) {
  console.log('Colour audit passed.')
}
