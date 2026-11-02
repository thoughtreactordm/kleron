/**
 * Familiar avatar data (spec-familiar-avatar). The fur ramps and expression
 * pieces are copied from the familiars prototype; the animals' geometry from
 * the avatar prototype's v7, which shares the same kit shape.
 */

import type {
  FamiliarEyeColor,
  FamiliarFurColor,
  FamiliarSpeciesId,
  FamiliarTone
} from '@shared/familiar/types'

export type { FamiliarEyeColor, FamiliarFurColor, FamiliarSpeciesId, FamiliarTone }

export type FamiliarExpression =
  | 'idle'
  | 'asleep'
  | 'working'
  | 'needs'
  | 'done'
  | 'failed'
  | 'denied'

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
  zzz?: boolean
}

/** The part of an animal its accent colour paints. */
export type FamiliarAccentPart = 'eyes' | 'ears' | 'nose' | 'face' | 'spots'

/**
 * Kleron's own addition to v7's animals: which part takes the accent colour
 * (stored as the look's `eye`). `ink` paints nothing, leaving the part as drawn.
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

/** One animal: geometry in paint order, face anchors, its default colours, and its accent. */
export interface FamiliarSpecies {
  label: string
  accent: FamiliarAccentSpec
  colors: {
    color: FamiliarFurColor
    eye: FamiliarEyeColor
    tone?: FamiliarTone
  }
  base: string
  detail: string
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
    100: '#4a4766', // raw-colour-ok: avatar prototype
    300: '#34324a', // raw-colour-ok: avatar prototype
    400: '#2b293d', // raw-colour-ok: avatar prototype
    500: '#232233', // raw-colour-ok: avatar prototype
    700: '#5a5878', // raw-colour-ok: avatar prototype
    800: '#535170', // raw-colour-ok: avatar prototype
    900: '#4b4966', // raw-colour-ok: avatar prototype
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

/** Shared eye shapes. Filled eyes use eye-fill plus a pupil shown only in iris mode. */
export const EYES: Readonly<Record<FamiliarEyeShape, FamiliarEyeDef>> = {
  open: {
    d: '<ellipse rx="4.2" ry="5.2" class="eye-fill"/><ellipse rx="1.6" ry="3.6" class="pupil"/><circle cx="1.5" cy="-2" r="1.5" class="hl"/>'
  },
  wide: {
    d: '<ellipse rx="5" ry="6.2" class="eye-fill"/><ellipse rx="2.8" ry="4.2" class="pupil"/><circle cx="1.8" cy="-2.4" r="2" class="hl"/><circle cx="-1.7" cy="2.3" r="0.9" class="hl"/>'
  },
  focus: {
    d: '<path d="M-4.4 -1.4 Q0 -3.6 4.4 -1.4 A4.4 4.6 0 0 1 -4.4 -1.4 Z" class="eye-fill"/><ellipse cy="0.9" rx="1.4" ry="2.1" class="pupil"/><circle cx="1.5" cy="0.2" r="1.3" class="hl"/>'
  },
  sleep: { d: '<path d="M-5 -1 Q0 4.5 5 -1" class="ink-stroke"/>' },
  happy: { d: '<path d="M-5 2.2 Q0 -5 5 2.2" class="ink-stroke"/>' },
  squeeze: { d: '<path d="M-4 -4 L3.6 0 L-4 4" class="ink-stroke"/>', mirror: true },
  flat: { d: '<path d="M-5 0 H5" class="ink-stroke"/>' }
}

/** Shared mouth shapes, drawn at each species' mouth anchor. */
export const MOUTHS: Readonly<Record<FamiliarMouthShape, string>> = {
  omega: '<path d="M-4.6 -1.2 Q-2.3 2.8 0 -0.2 Q2.3 2.8 4.6 -1.2" class="ink-stroke thin"/>',
  sleepy: '<path d="M-1.8 0 Q0 1.5 1.8 0" class="ink-stroke thin"/>',
  hum: '<path d="M-3 0.2 Q-0.4 1.8 3 0.3" class="ink-stroke thin"/>',
  o: '<ellipse cy="0.6" rx="2.2" ry="2.8" class="mouth-fill"/>',
  smile:
    '<path d="M-5 -1.6 Q0 9.2 5 -1.6 Z" class="mouth-fill"/><ellipse cy="2.5" rx="2.2" ry="1.2" class="tongue"/>',
  wobble: '<path d="M-5 1 Q-2.5 -1.6 0 1 Q2.5 3.6 5 1" class="ink-stroke thin"/>',
  frown: '<path d="M-3.6 1.8 Q0 -1.4 3.6 1.8" class="ink-stroke thin"/>'
}

/** Brow strokes for needs, failed, and denied. */
export const BROWS: Readonly<Record<FamiliarBrowShape, string>> = {
  raised: 'M-4 0.5 Q0 -2.4 4 0.5',
  worried: 'M-4.5 0.8 L4 -2.2',
  annoyed: 'M-4.5 -2 L4 1'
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
    eyeBoost: 1.15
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
    blush: 0.6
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

/** Each animal: base (ears and head, in paint order), detail (muzzle, nose, beak), anchors, and default colours. */
export const SPECIES: Readonly<Record<FamiliarSpeciesId, FamiliarSpecies>> = {
  cat: {
    label: 'Cat',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'midnight', eye: 'amber' },
    base: `<path class="fur sil" d="M19 48 L23 13 Q24 9 27.5 11.5 L49 31 Z"/><path class="light" d="M25 39 L27 20 L40 31 Z"/>
           <path class="fur sil" d="M81 48 L77 13 Q76 9 72.5 11.5 L51 31 Z"/><path class="light" d="M75 39 L73 20 L60 31 Z"/>
           <ellipse class="fur sil" cx="50" cy="58" rx="38" ry="31"/>`,
    detail: `<path class="nose" d="M46.6 63.2 Q50 62.4 53.4 63.2 Q51.2 66.8 50 66.8 Q48.8 66.8 46.6 63.2 Z"/>
             <path class="whisk" d="M7 61 L23 63.5 M8 69.5 L23 67.5 M93 61 L77 63.5 M92 69.5 L77 67.5"/>`,
    eyeY: 55,
    eyeDX: 15,
    eyeScale: 1,
    mouthY: 69.5,
    blushDX: 25,
    blushY: 64,
    z: [84, 24],
    crop: [50, 34]
  },
  fox: {
    label: 'Fox',
    accent: { part: 'eyes', label: 'Eyes' },
    colors: { color: 'orange', eye: 'ink' },
    base: `<path class="shade sil" d="M13 50 L18 9 Q19 5 22.5 7.5 L47 30 Z"/><path class="light" d="M20.5 39 L22.5 17 L37.5 30 Z"/>
           <path class="shade sil" d="M87 50 L82 9 Q81 5 77.5 7.5 L53 30 Z"/><path class="light" d="M79.5 39 L77.5 17 L62.5 30 Z"/>
           <path class="fur sil" d="M10 54 Q11 28 50 28 Q89 28 90 54 Q90 71 68 83 Q57 90.5 50 91 Q43 90.5 32 83 Q10 71 10 54 Z"/>`,
    detail: `<path class="light" d="M12.5 61 Q28 61 40 67 Q50 72 60 67 Q72 61 87.5 61 Q84 75 68 84 Q57 90 50 90.3 Q43 90 32 84 Q16 75 12.5 61 Z"/>
             <ellipse class="ink-fill" cx="50" cy="75" rx="4.2" ry="3"/>`,
    eyeY: 54,
    eyeDX: 17,
    eyeScale: 1,
    mouthY: 81,
    blushDX: 27,
    blushY: 67,
    z: [86, 26],
    crop: [64, 31]
  },
  rabbit: {
    label: 'Rabbit',
    accent: { part: 'ears', label: 'Inner ears', stop: 300 },
    colors: { color: 'stone', eye: 'rose', tone: 'pastel' },
    base: `<g transform="rotate(-12 38 36)"><ellipse class="fur sil" cx="38" cy="22" rx="9" ry="22"/><ellipse class="light" cx="38" cy="24" rx="4.5" ry="15"/></g>
           <g transform="rotate(12 62 36)"><ellipse class="fur sil" cx="62" cy="22" rx="9" ry="22"/><ellipse class="light" cx="62" cy="24" rx="4.5" ry="15"/></g>
           <ellipse class="fur sil" cx="50" cy="64" rx="35" ry="28"/>`,
    detail: `<circle class="light" cx="45" cy="73" r="6.5"/><circle class="light" cx="55" cy="73" r="6.5"/>
             <path class="nose" d="M47.4 67.4 Q50 66.6 52.6 67.4 Q51 70 50 70 Q49 70 47.4 67.4 Z"/>`,
    eyeY: 60,
    eyeDX: 15,
    eyeScale: 0.95,
    mouthY: 76,
    blushDX: 25,
    blushY: 70,
    z: [84, 42],
    crop: [56, 32]
  },
  bear: {
    label: 'Bear',
    accent: { part: 'nose', label: 'Nose', stop: 500 },
    colors: { color: 'amber', eye: 'ink', tone: 'rich' },
    base: `<circle class="fur sil" cx="23" cy="31" r="12"/><circle class="light" cx="23" cy="31" r="6"/>
           <circle class="fur sil" cx="77" cy="31" r="12"/><circle class="light" cx="77" cy="31" r="6"/>
           <ellipse class="fur sil" cx="50" cy="58" rx="37" ry="33"/>`,
    detail: `<ellipse class="light" cx="50" cy="72" rx="15" ry="11"/>
             <path class="ink-fill" d="M45 66.6 Q50 64.4 55 66.6 Q53 70.6 50 70.6 Q47 70.6 45 66.6 Z"/>`,
    eyeY: 53,
    eyeDX: 16,
    eyeScale: 1,
    mouthY: 76.5,
    blushDX: 27,
    blushY: 63,
    z: [86, 22],
    crop: [52, 34]
  },
  owl: {
    label: 'Owl',
    accent: { part: 'face', label: 'Face', stop: 300 },
    colors: { color: 'stone', eye: 'ink' },
    base: `<path class="shade sil" d="M21 38 L15 10 Q15 6.5 18.5 8.5 L41 25 Z"/><path class="shade sil" d="M79 38 L85 10 Q85 6.5 81.5 8.5 L59 25 Z"/>
           <ellipse class="fur sil" cx="50" cy="56" rx="38" ry="36"/>`,
    detail: `<circle class="light" cx="34" cy="52" r="15"/><circle class="light" cx="66" cy="52" r="15"/>
             <path class="beak" d="M45.5 63 Q50 61 54.5 63 L50.8 71 Q50 72.2 49.2 71 Z"/>`,
    eyeY: 52,
    eyeDX: 16,
    eyeScale: 1.3,
    mouthY: null,
    blushDX: 30,
    blushY: 68,
    miniEye: 1.35,
    z: [88, 26],
    crop: [56, 33]
  },
  frog: {
    label: 'Frog',
    accent: {
      part: 'spots',
      label: 'Spots',
      stop: 400,
      svg: `<circle class="acc" cx="50" cy="42" r="2.6"/>
            <circle class="acc" cx="17" cy="70" r="2.4"/><circle class="acc" cx="23.5" cy="77" r="1.6"/>
            <circle class="acc" cx="83" cy="70" r="2.4"/><circle class="acc" cx="76.5" cy="77" r="1.6"/>`
    },
    colors: { color: 'emerald', eye: 'amber' },
    base: `<ellipse class="fur sil" cx="50" cy="61" rx="42" ry="28"/>
           <circle class="fur sil" cx="31" cy="35" r="15"/><circle class="fur sil" cx="69" cy="35" r="15"/>`,
    detail: `<circle class="light" cx="31" cy="35" r="10.5"/><circle class="light" cx="69" cy="35" r="10.5"/>
             <circle class="ink-fill" cx="46" cy="54" r="1.1" opacity=".55"/><circle class="ink-fill" cx="54" cy="54" r="1.1" opacity=".55"/>`,
    eyeY: 35,
    eyeDX: 19,
    eyeScale: 1.1,
    browLift: 11,
    mouthY: 65,
    mouthScale: 1.8,
    blushDX: 31,
    blushY: 62,
    miniEye: 1.25,
    z: [90, 20],
    crop: [47, 34]
  }
}

/** Reaction labels and the expression they flash. */
export const REACTIONS = [
  ['Approved', 'done'],
  ['Denied', 'denied'],
  ['Run failed', 'failed'],
  ['New approval', 'needs']
] as const satisfies readonly (readonly [string, FamiliarExpression])[]
