/**
 * Familiar avatar data (spec-familiar-avatar). Fourteen sculpted animals built
 * on depth layers (`ears`, `head`, `detail`) with shared kawaii cartoon eyes,
 * mouths, brows, fur ramps, and expressions.
 */

import type {
  FamiliarEyeColor,
  FamiliarFurColor,
  FamiliarSpeciesId,
  FamiliarTone
} from '@shared/familiar/avatar'

export type { FamiliarEyeColor, FamiliarFurColor, FamiliarSpeciesId, FamiliarTone }

export type FamiliarExpression =
  'idle' | 'asleep' | 'working' | 'needs' | 'done' | 'failed' | 'denied'

export type FamiliarPaletteStop = 100 | 300 | 400 | 500 | 700 | 800 | 900

export interface FamiliarPalette {
  100: string
  300: string
  400: string
  500: string
  700: string
  800: string
  900: string
  /** Near-black fur: pale ink and a forced rim outline. */
  dark?: boolean
}

export interface FamiliarToneSpec {
  label: string
  fur: FamiliarPaletteStop
  shade: FamiliarPaletteStop
  line: FamiliarPaletteStop
}

export type FamiliarEyeShape = 'open' | 'wide' | 'focus' | 'sleep' | 'happy' | 'squeeze' | 'flat'

export interface FamiliarEyeDef {
  d: string
  mirror?: boolean
}

export type FamiliarMouthShape = 'omega' | 'sleepy' | 'hum' | 'o' | 'smile' | 'wobble' | 'frown'

export type FamiliarBrowShape = 'raised' | 'worried' | 'annoyed'

export interface FamiliarExpressionDef {
  label: string
  hint: string
  chip: string
  eyes: FamiliarEyeShape
  mouth: FamiliarMouthShape
  blush?: number
  blink?: boolean
  peek?: boolean
  eyeBoost?: number
  brows?: FamiliarBrowShape
  sweat?: boolean
  sparkle?: boolean
  zzz?: boolean
}

/** The part of an animal its accent colour paints. */
export type FamiliarAccentPart = 'eyes' | 'ears' | 'nose' | 'face' | 'spots' | 'gills'

/**
 * Which part takes the accent colour (stored as the look's `eye`).
 * `ink` paints nothing, leaving the part as drawn.
 */
export interface FamiliarAccentSpec {
  part: FamiliarAccentPart
  /** The picker's name for the part. */
  label: string
  /** The fur-ramp stop the accent is painted at. Eyes use their iris colour instead. */
  stop?: FamiliarPaletteStop
  /** Geometry drawn only while an accent is picked, over the detail layer. */
  svg?: string
}

/** One animal: depth-layered geometry (`ears`, `head`, `detail`), face anchors, defaults, and accent. */
export interface FamiliarSpecies {
  label: string
  accent: FamiliarAccentSpec
  colors: {
    color: FamiliarFurColor
    eye: FamiliarEyeColor
    tone?: FamiliarTone
  }
  /** Back depth plane (ears, tufts, antennae, gills): counter-shifts during 2.5D gaze. */
  ears: string
  /** Pivot plane: sculpted head silhouette and soft shading/sheen. */
  head: string
  /** Front-mid depth plane (muzzle, nose, beak, mask, whiskers): shifts forward during 2.5D gaze. */
  detail: string
  /** Keep dark ink on `midnight` fur when the face sits on a pale mask. */
  faceOnLight?: boolean
  eyeY: number
  eyeDX: number
  eyeScale: number
  mouthY: number | null
  mouthScale?: number
  blushDX: number
  blushY: number
  browLift?: number
  miniEye?: number
  z: readonly [number, number]
  crop: readonly [number, number]
}

/** Fur ramps. Midnight's 700–900 stops are a lighter rim light, used only as the outline. */
export const PAL: Readonly<Record<FamiliarFurColor, FamiliarPalette>> = {
  midnight: {
    100: '#4e4b6e', // raw-colour-ok: avatar prototype
    300: '#36344f', // raw-colour-ok: avatar prototype
    400: '#2b293f', // raw-colour-ok: avatar prototype
    500: '#222133', // raw-colour-ok: avatar prototype
    700: '#66638a', // raw-colour-ok: avatar prototype
    800: '#595678', // raw-colour-ok: avatar prototype
    900: '#4d4a69', // raw-colour-ok: avatar prototype
    dark: true
  },
  amber: {
    100: '#fef3c7', // raw-colour-ok: avatar prototype
    300: '#fcd34d', // raw-colour-ok: avatar prototype
    400: '#fbbf24', // raw-colour-ok: avatar prototype
    500: '#f59e0b', // raw-colour-ok: avatar prototype
    700: '#b45309', // raw-colour-ok: avatar prototype
    800: '#92400e', // raw-colour-ok: avatar prototype
    900: '#78350f' // raw-colour-ok: avatar prototype
  },
  orange: {
    100: '#ffedd5', // raw-colour-ok: avatar prototype
    300: '#fdba74', // raw-colour-ok: avatar prototype
    400: '#fb923c', // raw-colour-ok: avatar prototype
    500: '#f97316', // raw-colour-ok: avatar prototype
    700: '#c2410c', // raw-colour-ok: avatar prototype
    800: '#9a3412', // raw-colour-ok: avatar prototype
    900: '#7c2d12' // raw-colour-ok: avatar prototype
  },
  rose: {
    100: '#ffe4e6', // raw-colour-ok: avatar prototype
    300: '#fda4af', // raw-colour-ok: avatar prototype
    400: '#fb7185', // raw-colour-ok: avatar prototype
    500: '#f43f5e', // raw-colour-ok: avatar prototype
    700: '#be123c', // raw-colour-ok: avatar prototype
    800: '#9f1239', // raw-colour-ok: avatar prototype
    900: '#881337' // raw-colour-ok: avatar prototype
  },
  pink: {
    100: '#fce7f3', // raw-colour-ok: avatar prototype
    300: '#f9a8d4', // raw-colour-ok: avatar prototype
    400: '#f472b6', // raw-colour-ok: avatar prototype
    500: '#ec4899', // raw-colour-ok: avatar prototype
    700: '#be185d', // raw-colour-ok: avatar prototype
    800: '#9d174d', // raw-colour-ok: avatar prototype
    900: '#831843' // raw-colour-ok: avatar prototype
  },
  violet: {
    100: '#ede9fe', // raw-colour-ok: avatar prototype
    300: '#c4b5fd', // raw-colour-ok: avatar prototype
    400: '#a78bfa', // raw-colour-ok: avatar prototype
    500: '#8b5cf6', // raw-colour-ok: avatar prototype
    700: '#6d28d9', // raw-colour-ok: avatar prototype
    800: '#5b21b6', // raw-colour-ok: avatar prototype
    900: '#4c1d95' // raw-colour-ok: avatar prototype
  },
  indigo: {
    100: '#e0e7ff', // raw-colour-ok: avatar prototype
    300: '#a5b4fc', // raw-colour-ok: avatar prototype
    400: '#818cf8', // raw-colour-ok: avatar prototype
    500: '#6366f1', // raw-colour-ok: avatar prototype
    700: '#4338ca', // raw-colour-ok: avatar prototype
    800: '#3730a3', // raw-colour-ok: avatar prototype
    900: '#312e81' // raw-colour-ok: avatar prototype
  },
  sky: {
    100: '#e0f2fe', // raw-colour-ok: avatar prototype
    300: '#7dd3fc', // raw-colour-ok: avatar prototype
    400: '#38bdf8', // raw-colour-ok: avatar prototype
    500: '#0ea5e9', // raw-colour-ok: avatar prototype
    700: '#0369a1', // raw-colour-ok: avatar prototype
    800: '#075985', // raw-colour-ok: avatar prototype
    900: '#0c4a6e' // raw-colour-ok: avatar prototype
  },
  teal: {
    100: '#ccfbf1', // raw-colour-ok: avatar prototype
    300: '#5eead4', // raw-colour-ok: avatar prototype
    400: '#2dd4bf', // raw-colour-ok: avatar prototype
    500: '#14b8a6', // raw-colour-ok: avatar prototype
    700: '#0f766e', // raw-colour-ok: avatar prototype
    800: '#115e59', // raw-colour-ok: avatar prototype
    900: '#134e4a' // raw-colour-ok: avatar prototype
  },
  emerald: {
    100: '#d1fae5', // raw-colour-ok: avatar prototype
    300: '#6ee7b7', // raw-colour-ok: avatar prototype
    400: '#34d399', // raw-colour-ok: avatar prototype
    500: '#10b981', // raw-colour-ok: avatar prototype
    700: '#047857', // raw-colour-ok: avatar prototype
    800: '#065f46', // raw-colour-ok: avatar prototype
    900: '#064e3b' // raw-colour-ok: avatar prototype
  },
  lime: {
    100: '#ecfccb', // raw-colour-ok: avatar prototype
    300: '#bef264', // raw-colour-ok: avatar prototype
    400: '#a3e635', // raw-colour-ok: avatar prototype
    500: '#84cc16', // raw-colour-ok: avatar prototype
    700: '#4d7c0f', // raw-colour-ok: avatar prototype
    800: '#3f6212', // raw-colour-ok: avatar prototype
    900: '#365314' // raw-colour-ok: avatar prototype
  },
  stone: {
    100: '#f5f5f4', // raw-colour-ok: avatar prototype
    300: '#d6d3d1', // raw-colour-ok: avatar prototype
    400: '#a8a29e', // raw-colour-ok: avatar prototype
    500: '#78716c', // raw-colour-ok: avatar prototype
    700: '#44403c', // raw-colour-ok: avatar prototype
    800: '#292524', // raw-colour-ok: avatar prototype
    900: '#1c1917' // raw-colour-ok: avatar prototype
  },
  slate: {
    100: '#f1f5f9', // raw-colour-ok: avatar prototype
    300: '#cbd5e1', // raw-colour-ok: avatar prototype
    400: '#94a3b8', // raw-colour-ok: avatar prototype
    500: '#64748b', // raw-colour-ok: avatar prototype
    700: '#334155', // raw-colour-ok: avatar prototype
    800: '#1e293b', // raw-colour-ok: avatar prototype
    900: '#0f172a' // raw-colour-ok: avatar prototype
  }
}

/** How a fur ramp maps to fur, shade, and outline stops. */
export const TONES: Readonly<Record<FamiliarTone, FamiliarToneSpec>> = {
  pastel: { label: 'Pastel', fur: 300, shade: 400, line: 700 },
  soft: { label: 'Soft', fur: 400, shade: 500, line: 800 },
  rich: { label: 'Rich', fur: 500, shade: 700, line: 900 }
}

/**
 * The colour an animal's accent part is painted, or null for `ink`, which
 * leaves it as drawn (a solid-ink eye or nose, plain ears, no spots).
 */
export function accentFill(species: FamiliarSpeciesId, accent: FamiliarEyeColor): string | null {
  if (accent === 'ink') return null
  const spec = SPECIES[species].accent
  return spec.part === 'eyes' ? IRIS[accent] : PAL[accent][spec.stop ?? 400]
}

/** Accent colours, as eyes. `ink` is the solid-ink eye; the rest draw an iris and pupil. */
export const IRIS: Readonly<Record<FamiliarEyeColor, string | null>> = {
  ink: null,
  amber: '#fbbf24', // raw-colour-ok: avatar prototype
  lime: '#a3e635', // raw-colour-ok: avatar prototype
  emerald: '#34d399', // raw-colour-ok: avatar prototype
  sky: '#38bdf8', // raw-colour-ok: avatar prototype
  violet: '#a78bfa', // raw-colour-ok: avatar prototype
  rose: '#fb7185' // raw-colour-ok: avatar prototype
}

/** Shared kawaii cartoon eyes. `.eye-track` glides smoothly toward the cursor inside the eye. */
export const EYES: Readonly<Record<FamiliarEyeShape, FamiliarEyeDef>> = {
  open: {
    d:
      '<ellipse rx="4.5" ry="5.5" class="eye-fill"/>' +
      '<g class="eye-track">' +
      '<ellipse rx="2.4" ry="3.7" class="pupil"/>' +
      '<circle cx="1.6" cy="-2.0" r="1.75" class="hl"/>' +
      '<circle cx="-1.3" cy="2.0" r="0.72" class="hl-sm"/>' +
      '</g>'
  },
  wide: {
    d:
      '<ellipse rx="5.3" ry="6.4" class="eye-fill"/>' +
      '<g class="eye-track">' +
      '<ellipse rx="3.1" ry="4.4" class="pupil"/>' +
      '<circle cx="1.9" cy="-2.4" r="2.1" class="hl"/>' +
      '<circle cx="-1.6" cy="2.3" r="0.95" class="hl-sm"/>' +
      '</g>'
  },
  focus: {
    d:
      '<path d="M-4.6 -1.4 Q0 -3.7 4.6 -1.4 A4.6 4.8 0 0 1 -4.6 -1.4 Z" class="eye-fill"/>' +
      '<g class="eye-track">' +
      '<ellipse cy="0.85" rx="2.05" ry="2.35" class="pupil"/>' +
      '<circle cx="1.5" cy="0.1" r="1.45" class="hl"/>' +
      '</g>'
  },
  sleep: { d: '<path d="M-5 -0.8 Q0 4.6 5 -0.8" class="ink-stroke"/>' },
  happy: { d: '<path d="M-5.2 2.2 Q0 -4.8 5.2 2.2" class="ink-stroke"/>' },
  squeeze: { d: '<path d="M-4 -3.8 L3.6 0 L-4 3.8" class="ink-stroke"/>', mirror: true },
  flat: { d: '<path d="M-5 0 H5" class="ink-stroke"/>' }
}

/** Shared mouth shapes, drawn at each species' mouth anchor. */
export const MOUTHS: Readonly<Record<FamiliarMouthShape, string>> = {
  omega: '<path d="M-4.6 -1.1 Q-2.3 2.9 0 -0.2 Q2.3 2.9 4.6 -1.1" class="ink-stroke thin"/>',
  sleepy: '<path d="M-1.9 0 Q0 1.6 1.9 0" class="ink-stroke thin"/>',
  hum: '<path d="M-3 0.2 Q-0.3 1.9 3.1 0.3" class="ink-stroke thin"/>',
  o: '<ellipse cy="0.6" rx="2.3" ry="2.9" class="mouth-fill"/>',
  smile:
    '<path d="M-5.2 -1.5 Q0 9.4 5.2 -1.5 Z" class="mouth-fill"/><ellipse cy="2.6" rx="2.4" ry="1.25" class="tongue"/>',
  wobble: '<path d="M-5 1 Q-2.5 -1.6 0 1 Q2.5 3.6 5 1" class="ink-stroke thin"/>',
  frown: '<path d="M-3.6 1.8 Q0 -1.4 3.6 1.8" class="ink-stroke thin"/>'
}

/** Brow strokes for needs, failed, and denied. */
export const BROWS: Readonly<Record<FamiliarBrowShape, string>> = {
  raised: 'M-4 0.5 Q0 -2.4 4 0.5',
  worried: 'M-4.5 0.9 L4 -2.2',
  annoyed: 'M-4.5 -2 L4 1.1'
}

/** Expression recipes: eyes, mouth, and the extras each state paints. */
export const EXPR: Readonly<Record<FamiliarExpression, FamiliarExpressionDef>> = {
  idle: {
    label: 'Idle',
    hint: 'nothing queued',
    chip: 'idle',
    eyes: 'open',
    mouth: 'omega',
    blush: 0.35,
    blink: true
  },
  asleep: {
    label: 'Asleep',
    hint: 'off / outside uptime',
    chip: 'asleep',
    eyes: 'sleep',
    mouth: 'sleepy',
    zzz: true
  },
  working: {
    label: 'Working',
    hint: 'run in progress',
    chip: 'running',
    eyes: 'focus',
    mouth: 'hum',
    blink: true,
    peek: true,
    eyeBoost: 1.14
  },
  needs: {
    label: 'Needs you',
    hint: 'approval queued / parked',
    chip: 'needs you',
    eyes: 'wide',
    mouth: 'o',
    brows: 'raised',
    blink: true
  },
  done: {
    label: 'Done',
    hint: 'run finished / approved',
    chip: 'done',
    eyes: 'happy',
    mouth: 'smile',
    blush: 0.62,
    sparkle: true
  },
  failed: {
    label: 'Failed',
    hint: 'run errored',
    chip: 'failed',
    eyes: 'squeeze',
    mouth: 'wobble',
    brows: 'worried',
    sweat: true
  },
  denied: {
    label: 'Denied',
    hint: 'policy blocked a call',
    chip: 'blocked',
    eyes: 'flat',
    mouth: 'frown',
    brows: 'annoyed'
  }
}

/** All 14 shipped animals: depth layers (`ears`, `head`, `detail`), anchors, and defaults. */
export const SPECIES: Readonly<Record<FamiliarSpeciesId, FamiliarSpecies>> = {
  cat: {
    label: 'Cat',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'midnight', eye: 'amber' },
    ears: `<g class="ear-l">
             <path class="fur sil" d="M17 50 Q16 25 22 11.5 Q24 7.5 28.5 11 Q40 19 48 30 Z"/>
             <path class="light" d="M23.5 40 Q23.5 27 26.8 18.5 Q34 24 41 31 Q33 33 28.5 39 Z"/>
           </g>
           <g class="ear-r">
             <path class="fur sil" d="M83 50 Q84 25 78 11.5 Q76 7.5 71.5 11 Q60 19 52 30 Z"/>
             <path class="light" d="M76.5 40 Q76.5 27 73.2 18.5 Q66 24 59 31 Q67 33 71.5 39 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M14 52 Q15 28 43 26.5 Q47 22.5 50 26.2 Q53 22.5 57 26.5 Q85 28 86 52 Q91 56.5 88 61.5 Q91 66.5 84 71.5 Q78 82 67 87 Q59 90 50 90 Q41 90 33 87 Q22 82 16 71.5 Q9 66.5 12 61.5 Q9 56.5 14 52 Z"/>
           <path class="soft-shade" d="M16 66 Q26 84 50 86.5 Q74 84 84 66 Q79 81 67 87 Q59 90 50 90 Q41 90 33 87 Q21 81 16 66 Z"/>
           <path class="shade" d="M48.5 27.5 Q50 35 51.5 27.5 Z M42 28.5 Q44 34.5 45.5 28.5 Z M54.5 28.5 Q56 34.5 58 28.5 Z" opacity="0.55"/>
           <ellipse class="soft-sheen" cx="40" cy="36" rx="11" ry="3.6" transform="rotate(-10 40 36)"/>`,
    detail: `<ellipse class="light" cx="44.5" cy="70.5" rx="7.5" ry="5.5" opacity="0.22"/><ellipse class="light" cx="55.5" cy="70.5" rx="7.5" ry="5.5" opacity="0.22"/>
             <path class="nose" d="M46.4 63 Q50 61.8 53.6 63 Q51.4 67 50 67 Q48.6 67 46.4 63 Z"/>
             <circle class="hl-sm" cx="49" cy="63.7" r="0.85"/>
             <g class="whisk-l"><path class="whisk" d="M22 63.2 Q13.5 60.8 5 61.5 M22 67.4 Q14 68.5 6 71.2"/></g>
             <g class="whisk-r"><path class="whisk" d="M78 63.2 Q86.5 60.8 95 61.5 M78 67.4 Q86 68.5 94 71.2"/></g>`,
    eyeY: 54.5,
    eyeDX: 15,
    eyeScale: 1.02,
    mouthY: 69.8,
    blushDX: 26,
    blushY: 64.5,
    z: [84, 24],
    crop: [52, 34]
  },
  fox: {
    label: 'Fox',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'orange', eye: 'ink' },
    ears: `<g class="ear-l">
             <path class="fur sil" d="M13 50 Q14 23 18.5 8.5 Q20 4.5 24 7.8 Q36 18 47 30 Z"/>
             <path class="shade" d="M15.6 28 Q17 16 18.5 8.5 Q20 4.5 24 7.8 Q28 11.5 32 15.5 Q23 19 15.6 28 Z"/>
             <path class="light" d="M20.5 39 Q21.5 27 23.8 18.5 Q31 23.5 38.5 30.5 Q30 33 25.5 38 Z"/>
           </g>
           <g class="ear-r">
             <path class="fur sil" d="M87 50 Q86 23 81.5 8.5 Q80 4.5 76 7.8 Q64 18 53 30 Z"/>
             <path class="shade" d="M84.4 28 Q83 16 81.5 8.5 Q80 4.5 76 7.8 Q72 11.5 68 15.5 Q77 19 84.4 28 Z"/>
             <path class="light" d="M79.5 39 Q78.5 27 76.2 18.5 Q69 23.5 61.5 30.5 Q70 33 74.5 38 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M12 52 Q14 27 44 26.5 Q48 22.5 50 26 Q52 22.5 56 26.5 Q86 27 88 52 Q94 58 89 64 Q93 70 84 74 Q76 82 66 86 Q57 90.5 50 91 Q43 90.5 34 86 Q24 82 16 74 Q7 70 11 64 Q6 58 12 52 Z"/>
           <ellipse class="soft-sheen" cx="41" cy="35" rx="11" ry="3.5" transform="rotate(-8 41 35)"/>`,
    detail: `<path class="light" d="M12 62 Q23 60 33 64 L30 67 Q40 67 50 71 Q60 67 70 67 L67 64 Q77 60 88 62 Q90 69 83 74 Q75 82 66 86 Q57 90.2 50 90.5 Q43 90.2 34 86 Q25 82 17 74 Q10 69 12 62 Z"/>
             <path class="soft-shade" d="M24 80 Q38 89 50 90 Q62 89 76 80 Q64 89.5 50 90.5 Q36 89.5 24 80 Z"/>
             <ellipse class="light" cx="35.5" cy="43" rx="3.4" ry="2" transform="rotate(-14 35.5 43)" opacity="0.55"/>
             <ellipse class="light" cx="64.5" cy="43" rx="3.4" ry="2" transform="rotate(14 64.5 43)" opacity="0.55"/>
             <path class="ink-fill" d="M45.4 73.8 Q50 71.5 54.6 73.8 Q53 78.2 50 78.4 Q47 78.2 45.4 73.8 Z"/>
             <circle class="hl-sm" cx="48.8" cy="74.2" r="0.9"/>`,
    eyeY: 53.5,
    eyeDX: 17,
    eyeScale: 1,
    browLift: 10,
    mouthY: 81.2,
    blushDX: 27.5,
    blushY: 67.5,
    z: [86, 26],
    crop: [63, 32]
  },
  rabbit: {
    label: 'Rabbit',
    accent: { part: 'ears', label: 'Inner ears', stop: 300 },
    colors: { color: 'stone', eye: 'rose', tone: 'pastel' },
    ears: `<g class="ear-l">
             <path class="fur sil" d="M35 42 Q26 24 26.5 11 Q27 3.5 34 4.5 Q42.5 5.8 44 19 Q45 31 43 41 Z"/>
             <path class="light acc-target" d="M36 37 Q30.5 24 31 14 Q31.5 9.5 35 10 Q39.5 11 40.2 20.5 Q40.6 30 39.5 37 Z"/>
           </g>
           <g class="ear-r">
             <path class="fur sil" d="M57 41 Q56 29 58 17 Q60 5 69 5 Q76 5.5 76.5 14 Q77 25 65 42 Z"/>
             <path class="light acc-target" d="M60.5 37 Q60.2 28 61.5 19 Q63 10.5 68 10.5 Q71.8 11 71.8 16 Q71.5 25 64 37 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M16 61 Q18 37 44 35.5 Q48 31 50 34.8 Q52 31 56 35.5 Q82 37 84 61 Q87 74 76 84 Q65 92 50 92 Q35 92 24 84 Q13 74 16 61 Z"/>
           <path class="soft-shade" d="M17 70 Q28 88 50 89.5 Q72 88 83 70 Q80 83 70 88.5 Q61 92 50 92 Q39 92 30 88.5 Q20 83 17 70 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="43.5" rx="10.5" ry="3.4" transform="rotate(-8 42 43.5)"/>`,
    detail: `<ellipse class="light" cx="43.5" cy="74" rx="8" ry="6.8"/><ellipse class="light" cx="56.5" cy="74" rx="8" ry="6.8"/>
             <ellipse class="light" cx="50" cy="78" rx="8.5" ry="5.5"/>
             <path class="nose" d="M47 67 Q50 65.8 53 67 Q51.2 70.2 50 70.2 Q48.8 70.2 47 67 Z"/>
             <circle class="hl-sm" cx="49" cy="67.5" r="0.75"/>
             <g class="whisk-l"><path class="whisk" d="M22 68.5 Q15.5 66.8 9.5 67.4 M22 72.2 Q16 73 10.5 75"/></g>
             <g class="whisk-r"><path class="whisk" d="M78 68.5 Q84.5 66.8 90.5 67.4 M78 72.2 Q84 73 89.5 75"/></g>`,
    eyeY: 59.5,
    eyeDX: 15,
    eyeScale: 0.98,
    mouthY: 76.4,
    blushDX: 26,
    blushY: 70,
    z: [84, 42],
    crop: [56, 33]
  },
  bear: {
    label: 'Bear',
    accent: { part: 'nose', label: 'Nose', stop: 500 },
    colors: { color: 'amber', eye: 'ink', tone: 'rich' },
    ears: `<g class="ear-l">
             <circle class="fur sil" cx="22.5" cy="30.5" r="13"/>
             <circle class="shade" cx="23" cy="31" r="7.5" opacity="0.5"/>
             <circle class="light" cx="23.5" cy="31.5" r="5.6"/>
           </g>
           <g class="ear-r">
             <circle class="fur sil" cx="77.5" cy="30.5" r="13"/>
             <circle class="shade" cx="77" cy="31" r="7.5" opacity="0.5"/>
             <circle class="light" cx="76.5" cy="31.5" r="5.6"/>
           </g>`,
    head: `<path class="fur sil" d="M13 56 Q14 28 43 25.8 Q47 21.5 50 25.2 Q53 21.5 57 25.8 Q86 28 87 56 Q89 72 77 83 Q65 91.5 50 91.5 Q35 91.5 23 83 Q11 72 13 56 Z"/>
           <path class="soft-shade" d="M15 66 Q26 86 50 88.5 Q74 86 85 66 Q82 81 71 87 Q62 91.5 50 91.5 Q38 91.5 29 87 Q18 81 15 66 Z"/>
           <ellipse class="light" cx="35.5" cy="41.5" rx="3.2" ry="1.9" transform="rotate(-12 35.5 41.5)" opacity="0.35"/>
           <ellipse class="light" cx="64.5" cy="41.5" rx="3.2" ry="1.9" transform="rotate(12 64.5 41.5)" opacity="0.35"/>
           <ellipse class="soft-sheen" cx="42" cy="33.5" rx="11.5" ry="3.8" transform="rotate(-8 42 33.5)"/>`,
    detail: `<path class="soft-shade" d="M35 74 Q50 87 65 74 Q63 85 50 85.5 Q37 85 35 74 Z"/>
             <ellipse class="light" cx="50" cy="72" rx="16" ry="11.8"/>
             <path class="ink-fill acc-target" d="M44.6 66 Q50 63.6 55.4 66 Q53.2 70.8 50 70.8 Q46.8 70.8 44.6 66 Z"/>
             <circle class="hl-sm" cx="48.5" cy="66.2" r="0.95"/>`,
    eyeY: 52.5,
    eyeDX: 16,
    eyeScale: 1,
    browLift: 10.2,
    mouthY: 77,
    blushDX: 27.5,
    blushY: 63.5,
    z: [86, 22],
    crop: [52, 34]
  },
  owl: {
    label: 'Owl',
    accent: { part: 'face', label: 'Face', stop: 300 },
    colors: { color: 'stone', eye: 'ink' },
    ears: `<g class="ear-l"><path class="shade sil" d="M21 40 Q14 28 11 11 Q12 6.5 16.5 9 Q23 13 28 19 Q26 14 28.5 12.5 Q36 19 43 29 Z"/></g>
           <g class="ear-r"><path class="shade sil" d="M79 40 Q86 28 89 11 Q88 6.5 83.5 9 Q77 13 72 19 Q74 14 71.5 12.5 Q64 19 57 29 Z"/></g>`,
    head: `<path class="fur sil" d="M12 54 Q13 27 36 25 Q45 24.5 50 28.5 Q55 24.5 64 25 Q87 27 88 54 Q90 65 82 75 Q74 86 61 90 Q55 92.5 50 91 Q45 92.5 39 90 Q26 86 18 75 Q10 65 12 54 Z"/>
           <path class="soft-shade" d="M15 65 Q25 85 50 88 Q75 85 85 65 Q80 81 67 88 Q58 92 50 91 Q42 92 33 88 Q20 81 15 65 Z"/>
           <path class="grain" d="M37 82 q4 3.5 8 0 q5 4 10 0 q4 3.5 8 0" opacity="0.65"/>
           <ellipse class="soft-sheen" cx="38" cy="30.5" rx="9" ry="2.8" transform="rotate(-12 38 30.5)"/>`,
    detail: `<path class="light acc-target" d="M50 38 C42 28 22 30 19 49 C17 65 28 74 41 72.5 C46 72 48.5 74.5 50 76.5 C51.5 74.5 54 72 59 72.5 C72 74 83 65 81 49 C78 30 58 28 50 38 Z"/>
             <path class="shade" d="M21 35 Q35 28 50 38 Q65 28 79 35 Q65 24 50 32 Q35 24 21 35 Z"/>
             <path class="beak" d="M44.5 61.5 Q50 58.2 55.5 61.5 Q53 68 50 72.4 Q47 68 44.5 61.5 Z"/>
             <path class="beak-shade" d="M50 58.6 Q53 60 55.5 61.5 Q53 68 50 72.4 Z"/>
             <path class="beak-hl" d="M48.8 61.8 Q48.2 65.5 49.4 69.2"/>`,
    eyeY: 53.5,
    eyeDX: 16,
    eyeScale: 1.22,
    browLift: 9.2,
    mouthY: null,
    blushDX: 29,
    blushY: 67,
    miniEye: 1.32,
    z: [88, 26],
    crop: [55, 34]
  },
  frog: {
    label: 'Frog',
    accent: {
      part: 'spots',
      label: 'Spots',
      stop: 400,
      svg: `<circle class="acc" cx="50" cy="43" r="2.8"/>
            <circle class="acc" cx="15.5" cy="68" r="2.7"/><circle class="acc" cx="22.5" cy="76" r="1.8"/>
            <circle class="acc" cx="84.5" cy="68" r="2.7"/><circle class="acc" cx="77.5" cy="76" r="1.8"/>`
    },
    colors: { color: 'emerald', eye: 'amber' },
    ears: '',
    head: `<path class="fur sil" d="M50 35 C53 21 73 17 81 29.5 C85 36 84.5 43 83.5 46.5 C93.5 52.5 94 69 84 79.5 C75 88.5 63 90.5 50 90.5 C37 90.5 25 88.5 16 79.5 C6 69 6.5 52.5 16.5 46.5 C15.5 43 15 36 19 29.5 C27 17 47 21 50 35 Z"/>
           <path class="light" d="M23 76 Q36 72 50 73 Q64 72 77 76 Q71 87.5 50 89 Q29 87.5 23 76 Z" opacity="0.48"/>
           <path class="soft-shade" d="M11 67 Q24 85 50 87.5 Q76 85 89 67 Q83 82 69 87.5 Q60 90.5 50 90.5 Q40 90.5 31 87.5 Q17 82 11 67 Z"/>
           <path class="soft-sheen" d="M23 26 Q31 22 38 26 Q31 24.5 23 26 Z M62 26 Q69 22 77 26 Q69 24.5 62 26 Z"/>
           <ellipse class="soft-sheen" cx="50" cy="40.5" rx="9" ry="2.8"/>`,
    detail: `<circle class="light" cx="31" cy="35" r="10.8"/><circle class="light" cx="69" cy="35" r="10.8"/>
             <path class="shade" d="M21 31 Q31 23 41 31 Q31 27 21 31 Z M59 31 Q69 23 79 31 Q69 27 59 31 Z" opacity="0.38"/>
             <circle class="ink-fill" cx="45.8" cy="53.5" r="1.2" opacity="0.55"/><circle class="ink-fill" cx="54.2" cy="53.5" r="1.2" opacity="0.55"/>`,
    eyeY: 35.5,
    eyeDX: 19,
    eyeScale: 1.08,
    browLift: 11,
    mouthY: 64.5,
    mouthScale: 1.75,
    blushDX: 31.5,
    blushY: 62,
    miniEye: 1.25,
    z: [90, 20],
    crop: [47, 35]
  },
  raven: {
    label: 'Raven',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'midnight', eye: 'violet' },
    ears: `<g class="ear-l"><path class="fur sil" d="M35 28 Q34 11 46 5 Q44 14 48 18 Q54 7 68 7 Q60 15 61 20 Q70 15 76 19 Q67 26 62 30 Z"/></g>
           <g class="ear-l"><path class="shade sil" d="M22 57 Q9 64 5 74 Q15 74 21 71 Q12 80 12 87 Q23 85 33 80 Z"/></g>
           <g class="ear-r"><path class="shade sil" d="M78 57 Q91 64 95 74 Q85 74 79 71 Q88 80 88 87 Q77 85 67 80 Z"/></g>`,
    head: `<path class="fur sil" d="M21 46 Q23 26 42 22 Q50 20.5 58 22 Q77 26 79 46 Q86 58 82 71 Q76 82 65 86 L61 90 Q55 88 50 91 Q45 88 39 90 L35 86 Q24 82 18 71 Q14 58 21 46 Z"/>
           <path class="soft-shade" d="M18 65 Q28 83 50 86 Q72 83 82 65 Q77 80 65 86 L61 90 Q55 88 50 91 Q45 88 39 90 L35 86 Q23 80 18 65 Z"/>
           <path class="grain" d="M36 81 q4 3 8 0 M56 81 q4 3 8 0" opacity="0.55"/>
           <path class="soft-sheen" d="M28 34 Q38 24 52 25 Q41 29 31 39 Z"/>
           <path class="soft-sheen" d="M72 34 Q66 27 58 25 Q65 30 70 38 Z" opacity="0.1"/>`,
    detail: `<path class="beak sil" d="M38 57 Q44 49.8 50 49.2 Q56 49.8 62 57 Q58 68.5 51.8 78.5 Q50 82 48.2 78.5 Q42 68.5 38 57 Z"/>
             <path class="beak-shade" d="M50 49.2 Q56 49.8 62 57 Q58 68.5 51.8 78.5 Q50 82 50 81 Z"/>
             <path class="beak-hl" d="M48.4 53 Q47.6 63 49.2 74"/>
             <path class="fur" d="M44 51.5 Q50 55.2 56 51.5 Q50 48 44 51.5 Z"/>`,
    eyeY: 48,
    eyeDX: 14.5,
    eyeScale: 1.12,
    browLift: 9.6,
    mouthY: null,
    blushDX: 25.5,
    blushY: 61,
    miniEye: 1.32,
    z: [86, 22],
    crop: [54, 34]
  },
  bat: {
    label: 'Bat',
    accent: { part: 'ears', label: 'Inner ears', stop: 300 },
    colors: { color: 'violet', eye: 'rose', tone: 'rich' },
    ears: `<g class="ear-l">
             <path class="fur sil" d="M27 46 Q11 40 7 25 Q6 14 10 6 Q20 10 30 19 Q38 25 43 32 Z"/>
             <path class="light acc-target" d="M26 40 Q15 35 13 24 Q12.5 17 15 12 Q23 16 30 23 Q35 28 38 33 Z"/>
             <path class="fur" d="M12.5 29 Q17 28 19 32 Q15 33 12.5 29 Z"/>
           </g>
           <g class="ear-r">
             <path class="fur sil" d="M73 46 Q89 40 93 25 Q94 14 90 6 Q80 10 70 19 Q62 25 57 32 Z"/>
             <path class="light acc-target" d="M74 40 Q85 35 87 24 Q87.5 17 85 12 Q77 16 70 23 Q65 28 62 33 Z"/>
             <path class="fur" d="M87.5 29 Q83 28 81 32 Q85 33 87.5 29 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M15 58 Q16 32 42 29 Q47 23 50 28 Q54 22 57 29 Q84 32 85 58 Q85 73 73 82 Q62 88.5 50 88.5 Q38 88.5 27 82 Q15 73 15 58 Z"/>
           <path class="soft-shade" d="M18 65 Q28 83 50 85 Q72 83 82 65 Q77 79 66 85 Q58 88.5 50 88.5 Q42 88.5 34 85 Q23 79 18 65 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="37" rx="11" ry="3.5" transform="rotate(-10 42 37)"/>`,
    detail: `<path class="nose" d="M50 58.2 Q53.2 61.2 52.8 63.6 Q51.4 65 50 64.4 Q48.6 65 47.2 63.6 Q46.8 61.2 50 58.2 Z"/>`,
    eyeY: 53.5,
    eyeDX: 15,
    eyeScale: 1.04,
    mouthY: 71.2,
    blushDX: 25,
    blushY: 64,
    z: [86, 28],
    crop: [52, 34]
  },
  mouse: {
    label: 'Mouse',
    accent: { part: 'ears', label: 'Inner ears', stop: 300 },
    colors: { color: 'slate', eye: 'rose', tone: 'soft' },
    ears: `<g class="ear-l">
             <g transform="rotate(-18 22 28)">
               <ellipse class="fur sil" cx="21" cy="27" rx="18.5" ry="16.5"/>
               <ellipse class="shade" cx="22" cy="28" rx="13.2" ry="11.5" opacity="0.35"/>
               <ellipse class="light acc-target" cx="22.5" cy="28.5" rx="11.5" ry="10"/>
               <path class="fur" d="M13 31 Q18 29 21 33 Q17 35 13 31 Z" opacity="0.65"/>
             </g>
           </g>
           <g class="ear-r">
             <g transform="rotate(18 78 28)">
               <ellipse class="fur sil" cx="79" cy="27" rx="18.5" ry="16.5"/>
               <ellipse class="shade" cx="78" cy="28" rx="13.2" ry="11.5" opacity="0.35"/>
               <ellipse class="light acc-target" cx="77.5" cy="28.5" rx="11.5" ry="10"/>
               <path class="fur" d="M87 31 Q82 29 79 33 Q83 35 87 31 Z" opacity="0.65"/>
             </g>
           </g>`,
    head: `<path class="fur sil" d="M21 53 Q23 33 44 31 Q48 27 50 30.5 Q52 27 56 31 Q77 33 79 53 Q86 64 78 75 Q69 85 56 89.5 Q52.5 91.5 50 91.5 Q47.5 91.5 44 89.5 Q31 85 22 75 Q14 64 21 53 Z"/>
           <path class="soft-shade" d="M20 66 Q29 83 50 88.5 Q71 83 80 66 Q76 79 64 86.5 Q55 91 50 91.5 Q45 91 36 86.5 Q24 79 20 66 Z"/>
           <ellipse class="soft-sheen" cx="43" cy="38.5" rx="9.5" ry="3.1" transform="rotate(-9 43 38.5)"/>`,
    detail: `<path class="light" d="M27 72 Q36 63 50 64 Q64 63 73 72 Q68 85 50 90.5 Q32 85 27 72 Z" opacity="0.72"/>
             <path class="nose" d="M46.4 66 Q50 64.2 53.6 66 Q52.2 70.4 50 70.8 Q47.8 70.4 46.4 66 Z"/>
             <circle class="hl-sm" cx="48.8" cy="66.3" r="0.9"/>
             <g class="whisk-l"><path class="whisk" d="M26 67 Q16 64.5 7 65.8 M26 71.5 Q17 72.5 9 75.5"/></g>
             <g class="whisk-r"><path class="whisk" d="M74 67 Q84 64.5 93 65.8 M74 71.5 Q83 72.5 91 75.5"/></g>`,
    eyeY: 56,
    eyeDX: 14,
    eyeScale: 1.04,
    browLift: 9.8,
    mouthY: 76.5,
    mouthScale: 0.92,
    blushDX: 24,
    blushY: 67.5,
    z: [88, 22],
    crop: [49, 37]
  },
  redpanda: {
    label: 'Red Panda',
    accent: { part: 'face', label: 'Mask', stop: 100 },
    colors: { color: 'orange', eye: 'ink', tone: 'rich' },
    ears: `<g class="ear-l">
             <path class="light sil" d="M16 44 Q11 28 17 17 Q24 12 34 19 Q40 24 43 32 Z"/>
             <path class="shade" d="M19.5 39 Q17 29 20.5 22.5 Q25 20 31.5 24.5 Q35 28 37 33 Z"/>
           </g>
           <g class="ear-r">
             <path class="light sil" d="M84 44 Q89 28 83 17 Q76 12 66 19 Q60 24 57 32 Z"/>
             <path class="shade" d="M80.5 39 Q83 29 79.5 22.5 Q75 20 68.5 24.5 Q65 28 63 33 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M12 52 Q14 27 44 26 Q48 22 50 25.8 Q52 22 56 26 Q86 27 88 52 Q94 58 89 64 Q92 70 84 74 Q76 83 65 87.5 Q57 90.5 50 90.5 Q43 90.5 35 87.5 Q24 83 16 74 Q8 70 11 64 Q6 58 12 52 Z"/>
           <path class="soft-shade" d="M15 65 Q25 84 50 87.5 Q75 84 85 65 Q80 81 66 87.5 Q58 90.5 50 90.5 Q42 90.5 34 87.5 Q20 81 15 65 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="34" rx="10.5" ry="3.3" transform="rotate(-8 42 34)"/>`,
    detail: `<path class="light acc-target" d="M11 60 Q22 57 31 62 Q35 67 33 77 Q22 77 14 70 Q9 65 11 60 Z"/>
             <path class="light acc-target" d="M89 60 Q78 57 69 62 Q65 67 67 77 Q78 77 86 70 Q91 65 89 60 Z"/>
             <path class="shade" d="M28 57 Q33 64 36 77 Q40 70 37 59 Q33 55 28 57 Z M72 57 Q67 64 64 77 Q60 70 63 59 Q67 55 72 57 Z"/>
             <ellipse class="light acc-target" cx="50" cy="73.5" rx="15.5" ry="11.5"/>
             <ellipse class="light acc-target" cx="35" cy="42.5" rx="4.6" ry="2.9" transform="rotate(-14 35 42.5)"/>
             <ellipse class="light acc-target" cx="65" cy="42.5" rx="4.6" ry="2.9" transform="rotate(14 65 42.5)"/>
             <path class="ink-fill" d="M45.4 66.8 Q50 64.5 54.6 66.8 Q52.6 71 50 71 Q47.4 71 45.4 66.8 Z"/>
             <circle class="hl-sm" cx="48.6" cy="67" r="0.9"/>`,
    eyeY: 54.5,
    eyeDX: 15.5,
    eyeScale: 0.98,
    browLift: 10.6,
    mouthY: 77,
    blushDX: 28,
    blushY: 66.5,
    z: [86, 22],
    crop: [55, 34]
  },
  axolotl: {
    label: 'Axolotl',
    accent: { part: 'gills', label: 'Gills', stop: 500 },
    colors: { color: 'pink', eye: 'rose', tone: 'pastel' },
    ears: `<g class="gills-l">
             <path class="shade acc-target sil" d="M27 42 Q15 30 9 20 Q12 16 17 20 Q14 14 18 11 Q22 14 24 22 Q22 16 26 16 Q29 22 32 35 Z"/>
             <path class="shade acc-target sil" d="M22 53 Q8 48 2 41 Q4 37 11 40 Q7 35 12 34 Q16 37 24 45 Z"/>
             <path class="shade acc-target sil" d="M23 64 Q10 66 4 62 Q6 57 14 58 Q10 54 16 54 Q20 56 26 60 Z"/>
             <path class="gill-hl" d="M26 39 Q17 29 14 22 M21 51 Q11 46 8 42 M22 62 Q13 63 9 61"/>
           </g>
           <g class="gills-r">
             <path class="shade acc-target sil" d="M73 42 Q85 30 91 20 Q88 16 83 20 Q86 14 82 11 Q78 14 76 22 Q78 16 74 16 Q71 22 68 35 Z"/>
             <path class="shade acc-target sil" d="M78 53 Q92 48 98 41 Q96 37 89 40 Q93 35 88 34 Q84 37 76 45 Z"/>
             <path class="shade acc-target sil" d="M77 64 Q90 66 96 62 Q94 57 86 58 Q90 54 84 54 Q80 56 74 60 Z"/>
             <path class="gill-hl" d="M74 39 Q83 29 86 22 M79 51 Q89 46 92 42 M78 62 Q87 63 91 61"/>
           </g>`,
    head: `<path class="fur sil" d="M16 56 Q18 31 50 30 Q82 31 84 56 Q87 70 76 81 Q65 89 50 89 Q35 89 24 81 Q13 70 16 56 Z"/>
           <path class="light" d="M25 75 Q37 71 50 72 Q63 71 75 75 Q69 86 50 88 Q31 86 25 75 Z" opacity="0.52"/>
           <path class="soft-shade" d="M17 66 Q27 83 50 86 Q73 83 83 66 Q78 80 67 86 Q58 89 50 89 Q42 89 33 86 Q22 80 17 66 Z"/>
           <ellipse class="soft-sheen" cx="38" cy="37.5" rx="8.5" ry="3" transform="rotate(-14 38 37.5)"/>
           <circle class="soft-sheen" cx="50" cy="35" r="2.2"/>`,
    detail: `<circle class="shade" cx="46" cy="40" r="1.5" opacity="0.32"/><circle class="shade" cx="54" cy="42" r="1.2" opacity="0.28"/><circle class="shade" cx="25" cy="46" r="1.4" opacity="0.28"/><circle class="shade" cx="75" cy="46" r="1.4" opacity="0.28"/>`,
    eyeY: 54,
    eyeDX: 17,
    eyeScale: 1.04,
    mouthY: 67.5,
    mouthScale: 1.38,
    blushDX: 25.5,
    blushY: 63.5,
    z: [88, 22],
    crop: [54, 41]
  },
  shiba: {
    label: 'Shiba',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'amber', eye: 'ink', tone: 'soft' },
    ears: `<g class="ear-l">
             <path class="fur sil" d="M16 49 Q16 25 22 12 Q24.5 8 29 11.5 Q40 20 47 32 Z"/>
             <path class="shade" d="M22.5 39 Q23 27 26.5 19 Q33 24 40 31.5 Z" opacity="0.45"/>
             <path class="light" d="M24.5 39 Q25 29 27.5 23 Q33 27 38 32 Z"/>
           </g>
           <g class="ear-r">
             <path class="fur sil" d="M84 49 Q84 25 78 12 Q75.5 8 71 11.5 Q60 20 53 32 Z"/>
             <path class="shade" d="M77.5 39 Q77 27 73.5 19 Q67 24 60 31.5 Z" opacity="0.45"/>
             <path class="light" d="M75.5 39 Q75 29 72.5 23 Q67 27 62 32 Z"/>
           </g>`,
    head: `<path class="fur sil" d="M12 54 Q14 28 44 27 Q48 23 50 26.5 Q52 23 56 27 Q86 28 88 54 Q94 62 89 71 Q83 82 70 87 Q60 90.5 50 90.5 Q40 90.5 30 87 Q17 82 11 71 Q6 62 12 54 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="34.5" rx="10.5" ry="3.3" transform="rotate(-7 42 34.5)"/>`,
    detail: `<path class="light" d="M12 63 Q21 56 32 59 Q41 61 50 56 Q59 61 68 59 Q79 56 88 63 Q90 73 81 80 Q71 87.5 50 90 Q29 87.5 19 80 Q10 73 12 63 Z"/>
             <path class="soft-shade" d="M22 80 Q36 88.5 50 89.5 Q64 88.5 78 80 Q66 89.5 50 90.5 Q34 89.5 22 80 Z"/>
             <ellipse class="light" cx="35" cy="42.5" rx="4.2" ry="2.7" transform="rotate(-14 35 42.5)"/>
             <ellipse class="light" cx="65" cy="42.5" rx="4.2" ry="2.7" transform="rotate(14 65 42.5)"/>
             <path class="ink-fill" d="M45.2 66.8 Q50 64.5 54.8 66.8 Q52.8 71.2 50 71.2 Q47.2 71.2 45.2 66.8 Z"/>
             <circle class="hl-sm" cx="48.5" cy="67" r="0.9"/>`,
    eyeY: 54.5,
    eyeDX: 15.5,
    eyeScale: 0.98,
    browLift: 10.6,
    mouthY: 77,
    blushDX: 28,
    blushY: 68,
    z: [86, 22],
    crop: [58, 34]
  },
  moth: {
    label: 'Moth',
    accent: { part: 'ears', label: 'Antennae', stop: 400 },
    colors: { color: 'teal', eye: 'amber', tone: 'pastel' },
    ears: `<g class="ear-l">
             <path class="shade acc-target sil" d="M40 31 Q31 15 15 9 Q14 14 21 17 Q14 17 15 22 Q22 22 26 24 Q19 25 21 30 Q29 29 37 34 Z"/>
             <path class="gill-hl" d="M38 30 Q30 18 18 12"/>
           </g>
           <g class="ear-r">
             <path class="shade acc-target sil" d="M60 31 Q69 15 85 9 Q86 14 79 17 Q86 17 85 22 Q78 22 74 24 Q81 25 79 30 Q71 29 63 34 Z"/>
             <path class="gill-hl" d="M62 30 Q70 18 82 12"/>
           </g>`,
    head: `<path class="light sil" d="M18 55 Q12 60 14 70 Q11 80 23 85 Q31 92 43 90 Q50 95 57 90 Q69 92 77 85 Q89 80 86 70 Q88 60 82 55 Z"/>
           <path class="fur sil" d="M18 53 Q19 29 44 27.5 Q48 23.5 50 27 Q52 23.5 56 27.5 Q81 29 82 53 Q82 69 70 77 Q60 83 50 83 Q40 83 30 77 Q18 69 18 53 Z"/>
           <path class="soft-shade" d="M20 61 Q30 78 50 80.5 Q70 78 80 61 Q75 74 64 80 Q57 83 50 83 Q43 83 36 80 Q25 74 20 61 Z"/>
           <path class="light" d="M16 69 Q22 79 32 77 Q38 85 45 81 Q50 87 55 81 Q62 85 68 77 Q78 79 84 69 Q84 80 75 84 Q67 91 56 89 Q50 94 44 89 Q33 91 25 84 Q16 80 16 69 Z"/>
           <path class="soft-shade" d="M23 82 Q36 89 50 90 Q64 89 77 82 Q67 92 56 90 Q50 94.5 44 90 Q33 92 23 82 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="35" rx="10" ry="3.3" transform="rotate(-10 42 35)"/>`,
    detail: '',
    eyeY: 53.5,
    eyeDX: 15.5,
    eyeScale: 1.15,
    browLift: 9.6,
    mouthY: 67.5,
    mouthScale: 0.85,
    blushDX: 25,
    blushY: 64,
    z: [88, 22],
    crop: [52, 36]
  },
  otter: {
    label: 'Otter',
    accent: { part: 'nose', label: 'Nose', stop: 500 },
    colors: { color: 'stone', eye: 'ink', tone: 'rich' },
    ears: `<g class="ear-l">
             <circle class="fur sil" cx="15.5" cy="40" r="8.8"/>
             <circle class="shade" cx="16.5" cy="40.5" r="4.8" opacity="0.65"/>
           </g>
           <g class="ear-r">
             <circle class="fur sil" cx="84.5" cy="40" r="8.8"/>
             <circle class="shade" cx="83.5" cy="40.5" r="4.8" opacity="0.65"/>
           </g>`,
    head: `<path class="fur sil" d="M14 55 Q15 30 44 28 Q48 24.5 50 27.8 Q52 24.5 56 28 Q85 30 86 55 Q90 71 78 82 Q66 90.5 50 90.5 Q34 90.5 22 82 Q10 71 14 55 Z"/>
           <path class="soft-shade" d="M15 66 Q26 85 50 88 Q74 85 85 66 Q80 81 67 87.5 Q59 90.5 50 90.5 Q41 90.5 33 87.5 Q20 81 15 66 Z"/>
           <ellipse class="soft-sheen" cx="42" cy="36" rx="11" ry="3.4" transform="rotate(-7 42 36)"/>`,
    detail: `<path class="light" d="M17 62 Q26 54 40 58 Q50 61 60 58 Q74 54 83 62 Q86 74 75 82 Q64 89.5 50 89.5 Q36 89.5 25 82 Q14 74 17 62 Z"/>
             <ellipse class="light" cx="42.5" cy="71.5" rx="9" ry="7"/>
             <ellipse class="light" cx="57.5" cy="71.5" rx="9" ry="7"/>
             <path class="soft-shade" d="M25 80 Q37 88 50 89 Q63 88 75 80 Q63 89.5 50 89.5 Q37 89.5 25 80 Z"/>
             <path class="ink-fill acc-target" d="M43.5 64.5 Q50 61 56.5 64.5 Q54.5 70.2 50 70.6 Q45.5 70.2 43.5 64.5 Z"/>
             <circle class="hl-sm" cx="48.2" cy="64.6" r="1.05"/>
             <g class="whisk-l"><path class="whisk" d="M26 67.5 Q16 65.5 7 66.8 M26 71.5 Q16.5 72 8 74.5 M27 75 Q19 77 12 80"/></g>
             <g class="whisk-r"><path class="whisk" d="M74 67.5 Q84 65.5 93 66.8 M74 71.5 Q83.5 72 92 74.5 M73 75 Q81 77 88 80"/></g>`,
    eyeY: 51,
    eyeDX: 15.5,
    eyeScale: 0.96,
    browLift: 9.8,
    mouthY: 76.5,
    blushDX: 27.5,
    blushY: 64.5,
    z: [86, 24],
    crop: [56, 34]
  }
}

/** Reaction labels and the expression they flash. */
export const REACTIONS = [
  ['Approved', 'done'],
  ['Denied', 'denied'],
  ['Run failed', 'failed'],
  ['New approval', 'needs']
] as const satisfies readonly (readonly [string, FamiliarExpression])[]
