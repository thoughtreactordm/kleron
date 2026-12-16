/**
 * Paint one familiar to an SVG string (spec-familiar-avatar). Builds the depth
 * layers (`ears`, `head`, `detail`, `accent`, `blush`, `face`, `extras`), size
 * thresholds, dark-fur rules, and deterministic blink phase.
 */
import {
  accentFill,
  BROWS,
  EYES,
  EXPR,
  IRIS,
  MOUTHS,
  PAL,
  SPECIES,
  TONES,
  type FamiliarExpression,
  type FamiliarEyeColor,
  type FamiliarFurColor,
  type FamiliarSpeciesId,
  type FamiliarTone
} from './kit'

/** Maximum size (px) that uses the circular zoomed badge crop when `badge` is enabled. */
export const BADGE_MAX_SIZE = 36

/** Minimum size (px) that enables 2.5D perspective tilt and cursor gaze; smaller sizes stay flat. */
export const PORTRAIT_MIN_SIZE = 44

export interface AvatarOptions {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  eye: FamiliarEyeColor
  tone: FamiliarTone
  expression: FamiliarExpression
  size: number
  /** `true` (default) crops at <= 36px; `false` always renders full portrait; `'always'` forces circular badge at any size. */
  badge?: boolean | 'always'
  backdrop?: 'none' | 'dark' | 'pale'
  /** Draw a crisp circular ring + soft disc backdrop in badge mode (default true). */
  ring?: boolean
  outline?: boolean
  swap?: boolean
  /** Deterministic seed for blink animation phase so re-renders never jump-cut. */
  seed?: string
}

let clipSeq = 0

const PALE_INK = '#ece8f4' // raw-colour-ok: avatar prototype
const DARK_PUPIL = '#0b0b10' // raw-colour-ok: avatar prototype
const DARK_FACE_PUPIL = '#14131c' // raw-colour-ok: avatar prototype
const NOSE_PINK = '#fb7185' // raw-colour-ok: avatar prototype
const DARK_MOUTH = '#17121c' // raw-colour-ok: avatar prototype

/** Stable negative animation-delay in [-5.19, 0]s derived from `seed`. */
function hashDelay(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return -Number((((h >>> 0) % 520) / 100).toFixed(2))
}

export function renderAvatar(o: AvatarOptions): string {
  const sp = SPECIES[o.species]
  const e = EXPR[o.expression]
  const c = PAL[o.color]
  const t = TONES[o.tone]
  const badgeMode = o.badge ?? true
  const backdrop = o.backdrop ?? 'none'
  const ring = o.ring ?? true
  const badge = badgeMode === 'always' || (badgeMode === true && o.size <= BADGE_MAX_SIZE)
  const flat = badge || o.size < PORTRAIT_MIN_SIZE
  const mini = !badge && o.size <= 24
  const tiny = o.size <= 20
  // Dark fur: pale ink, dark mouth interior, forced rim outline (faces on pale masks keep dark ink).
  const dark = c.dark === true && !sp.faceOnLight
  // The look's `eye` is its accent: an iris for eyed animals, another part's colour for the rest.
  const accentPart = sp.accent.part
  const eyeColor = accentPart === 'eyes' ? o.eye : 'ink'
  const accent = accentPart === 'eyes' ? null : accentFill(o.species, o.eye)
  const eyeKey = dark && eyeColor === 'ink' ? 'amber' : eyeColor
  const iris = IRIS[eyeKey]
  const ink = dark ? PALE_INK : c[900]
  const pupil = dark ? DARK_PUPIL : c.dark ? DARK_FACE_PUPIL : c[900]
  const nose = o.color === 'rose' || o.color === 'pink' ? c[700] : NOSE_PINK
  const mouthInk = dark ? DARK_MOUTH : ink
  const vars =
    `--fur:${c[t.fur]};--shade:${c[t.shade]};--light:${c[100]};--line:${c[t.line]};--ink:${ink};--nose:${nose};--eye:${iris || ink};--pupil:${pupil};--mouth:${mouthInk}` +
    (accent ? `;--accent:${accent}` : '')
  const es = sp.eyeScale * (mini ? sp.miniEye || 1.45 : 1) * (e.eyeBoost || 1)
  const delay = hashDelay(o.seed ?? `${o.species}:${o.color}:${o.size}`)

  let eyes = ''
  for (const side of [-1, 1]) {
    const mx = EYES[e.eyes].mirror && side === 1 ? -1 : 1
    const perspCls = side === -1 ? 'eye-persp-l' : 'eye-persp-r'
    const peekCls = e.peek ? (side === -1 ? 'peek-l' : 'peek-r') : ''
    eyes +=
      `<g transform="translate(${50 + side * sp.eyeDX} ${sp.eyeY}) scale(${es * mx} ${es})">` +
      `<g class="${perspCls}"><g class="${e.blink ? 'blink' : ''}" style="animation-delay:${delay}s"><g class="${peekCls}">${EYES[e.eyes].d}</g></g></g></g>`
  }

  let brows = ''
  let mouth = ''
  let blush = ''
  let extras = ''
  if (!mini) {
    if (e.brows) {
      const by = sp.eyeY - (sp.browLift || 9.8) * sp.eyeScale
      for (const side of [-1, 1]) {
        brows += `<g transform="translate(${50 + side * sp.eyeDX} ${by}) scale(${(side === -1 ? 1 : -1) * sp.eyeScale} ${sp.eyeScale})"><path d="${BROWS[e.brows]}" class="ink-stroke thin"/></g>`
      }
    }
    if (sp.mouthY !== null) {
      mouth = `<g transform="translate(50 ${sp.mouthY}) scale(${sp.mouthScale || 1})"><g class="${e.peek ? 'peek-mouth' : ''}">${MOUTHS[e.mouth]}</g></g>`
    }
    if (e.blush) {
      blush = `<g opacity="${e.blush}"><ellipse class="blush" cx="${50 - sp.blushDX}" cy="${sp.blushY}" rx="5.6" ry="3.1"/><ellipse class="blush" cx="${50 + sp.blushDX}" cy="${sp.blushY}" rx="5.6" ry="3.1"/></g>`
    }
    if (e.sweat) {
      extras += `<g transform="translate(${50 + sp.eyeDX + 11.5} ${sp.eyeY - 8})"><path class="sweat sweat-anim" d="M0 -5.2 Q4.3 1.1 0 3.6 Q-4.3 1.1 0 -5.2 Z"/></g>`
    }
    if (e.sparkle && !badge) {
      extras +=
        `<g transform="translate(15 24)"><path class="sparkle sparkle-anim" d="M0 -5.5 Q1 -1 5.5 0 Q1 1 0 5.5 Q-1 1 -5.5 0 Q-1 -1 0 -5.5 Z"/></g>` +
        `<g transform="translate(86 27) scale(0.75)"><path class="sparkle sparkle-anim" style="animation-delay:0.65s" d="M0 -5.5 Q1 -1 5.5 0 Q1 1 0 5.5 Q-1 1 -5.5 0 Q-1 -1 0 -5.5 Z"/></g>`
    }
    if (e.zzz && !badge) {
      const [zx, zy] = sp.z
      extras +=
        `<g transform="translate(${zx - 10} ${zy + 5}) scale(1.12)"><path class="zz-path" d="M-3.6 -3.6 H3.6 L-3.6 3.6 H3.6"/></g>` +
        `<g transform="translate(${zx} ${zy - 4}) scale(0.76)"><path class="zz-path" style="animation-delay:1.15s" d="M-3.6 -3.6 H3.6 L-3.6 3.6 H3.6"/></g>`
    }
  }

  const rig =
    `<g class="rig">` +
    `<g data-layer="ears" class="px-ears">${sp.ears}</g>` +
    `<g data-layer="head">${sp.head}</g>` +
    `<g data-layer="detail" class="px-detail">${sp.detail}</g>` +
    (accent && sp.accent.svg
      ? `<g data-layer="accent" class="px-detail">${sp.accent.svg}</g>`
      : '') +
    `<g data-layer="blush" class="px-blush">${blush}</g>` +
    `<g data-layer="face" class="px-face"><g class="${o.swap ? 'swap' : ''}"><g data-layer="eyes">${eyes}</g><g data-layer="brows">${brows}</g><g data-layer="mouth">${mouth}</g></g></g>` +
    `<g data-layer="extras">${extras}</g>` +
    `</g>`

  const cls = `fam expr-${o.expression}${o.outline ? ' outline' : ''}${c.dark ? ' rim' : ''}${iris ? ' iris' : ''}${accent ? ` acc-${accentPart}` : ''}${mini ? ' mini' : ''}${badge ? ' badge' : ''}${flat ? ' flat' : ''}${tiny ? ' tiny' : ''}`
  const head = `width="${o.size}" height="${o.size}" style="${vars}" role="img" aria-label="${sp.label}, ${e.label}"`
  if (!badge) return `<svg class="${cls}" viewBox="-4 -4 108 108" ${head}>${rig}</svg>`

  const [cy, r] = sp.crop
  const id = `fam-clip-${++clipSeq}`
  // Dark fur vanishes on a dark UI at badge size, so "none" falls back to a lifted disc behind it.
  // Non-dark badges with a ring get a soft circular backdrop so the disc reads cleanly on light & dark themes.
  const bd = backdrop === 'none' && c.dark ? 'pale' : backdrop
  const disc =
    bd !== 'none'
      ? `<circle class="backdrop-${bd}" cx="50" cy="${cy}" r="${r}"/>`
      : ring
        ? `<circle class="backdrop-soft" cx="50" cy="${cy}" r="${r}"/>`
        : ''
  // Inset by 0.5px in SVG units so the 1px non-scaling-stroke ring sits flush inside the circular edge.
  const ringR = Number((r - r / Math.max(o.size, 1)).toFixed(2))
  const ringEl = ring
    ? `<circle class="badge-ring" cx="50" cy="${cy}" r="${ringR}" vector-effect="non-scaling-stroke"/>`
    : ''
  return (
    `<svg class="${cls}" viewBox="${50 - r} ${cy - r} ${2 * r} ${2 * r}" ${head}>` +
    `<defs><clipPath id="${id}"><circle cx="50" cy="${cy}" r="${r}"/></clipPath></defs>` +
    `<g clip-path="url(#${id})">${disc}${rig}</g>${ringEl}</svg>`
  )
}
