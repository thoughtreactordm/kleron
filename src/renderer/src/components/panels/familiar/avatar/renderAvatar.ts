/**
 * Paint one familiar to an SVG string (spec-familiar-avatar). Port of the
 * prototype's `avatar()`: same layers, size thresholds, and dark-fur rules.
 * `badge` defaults to true and `backdrop` to `none`.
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

export interface AvatarOptions {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  eye: FamiliarEyeColor
  tone: FamiliarTone
  expression: FamiliarExpression
  size: number
  badge?: boolean
  backdrop?: 'none' | 'dark' | 'pale'
  outline?: boolean
  swap?: boolean
}

let clipSeq = 0

const PALE_INK = '#ece8f4' // raw-colour-ok: avatar prototype
const DARK_PUPIL = '#0b0b10' // raw-colour-ok: avatar prototype
const NOSE_PINK = '#fb7185' // raw-colour-ok: avatar prototype
const DARK_MOUTH = '#17121c' // raw-colour-ok: avatar prototype

export function renderAvatar(o: AvatarOptions): string {
  const sp = SPECIES[o.species]
  const e = EXPR[o.expression]
  const c = PAL[o.color]
  const t = TONES[o.tone]
  const badgeOn = o.badge ?? true
  const backdrop = o.backdrop ?? 'none'
  const badge = badgeOn && o.size <= 32
  const mini = !badge && o.size <= 24
  const tiny = o.size <= 20
  // Dark fur: pale ink, dark mouth interior, forced rim outline.
  const dark = c.dark === true
  // The look's `eye` is its accent: an iris for eyed animals, another part's colour for the rest.
  const accentPart = sp.accent.part
  const eyeColor = accentPart === 'eyes' ? o.eye : 'ink'
  const accent = accentPart === 'eyes' ? null : accentFill(o.species, o.eye)
  const eyeKey = dark && eyeColor === 'ink' ? 'amber' : eyeColor
  const iris = IRIS[eyeKey]
  const ink = dark ? PALE_INK : c[900]
  const pupil = dark ? DARK_PUPIL : c[900]
  const nose = o.color === 'rose' || o.color === 'pink' ? c[700] : NOSE_PINK
  const mouthInk = dark ? DARK_MOUTH : ink
  const vars =
    `--fur:${c[t.fur]};--shade:${c[t.shade]};--light:${c[100]};--line:${c[t.line]};--ink:${ink};--nose:${nose};--eye:${iris || ink};--pupil:${pupil};--mouth:${mouthInk}` +
    (accent ? `;--accent:${accent}` : '')
  const es = sp.eyeScale * (mini ? sp.miniEye || 1.5 : 1) * (e.eyeBoost || 1)
  // Prototype negates the two-decimal string, which coerces it back to a number.
  const delay = -Number((Math.random() * 5).toFixed(2))

  let eyes = ''
  for (const side of [-1, 1]) {
    const mx = EYES[e.eyes].mirror && side === 1 ? -1 : 1
    eyes +=
      `<g transform="translate(${50 + side * sp.eyeDX} ${sp.eyeY}) scale(${es * mx} ${es})">` +
      `<g class="${e.blink ? 'blink' : ''}" style="animation-delay:${delay}s"><g class="${e.peek ? (side === -1 ? 'peek-l' : 'peek-r') : ''}">${EYES[e.eyes].d}</g></g></g>`
  }

  let brows = ''
  let mouth = ''
  let blush = ''
  let extras = ''
  if (!mini) {
    if (e.brows) {
      const by = sp.eyeY - (sp.browLift || 9.5) * sp.eyeScale
      for (const side of [-1, 1]) {
        brows += `<g transform="translate(${50 + side * sp.eyeDX} ${by}) scale(${(side === -1 ? 1 : -1) * sp.eyeScale} ${sp.eyeScale})"><path d="${BROWS[e.brows]}" class="ink-stroke thin"/></g>`
      }
    }
    if (sp.mouthY !== null) {
      mouth = `<g transform="translate(50 ${sp.mouthY}) scale(${sp.mouthScale || 1})"><g class="${e.peek ? 'peek-mouth' : ''}">${MOUTHS[e.mouth]}</g></g>`
    }
    if (e.blush) {
      blush = `<g opacity="${e.blush}"><ellipse class="blush" cx="${50 - sp.blushDX}" cy="${sp.blushY}" rx="5.5" ry="3"/><ellipse class="blush" cx="${50 + sp.blushDX}" cy="${sp.blushY}" rx="5.5" ry="3"/></g>`
    }
    if (e.sweat) {
      extras += `<path class="sweat" transform="translate(${50 + sp.eyeDX + 11} ${sp.eyeY - 7})" d="M0 -5 Q4.2 1 0 3.4 Q-4.2 1 0 -5 Z"/>`
    }
    if (e.zzz && !badge) {
      const [zx, zy] = sp.z
      extras += `<text class="zz" x="${zx - 8}" y="${zy + 8}">z</text><text class="zz" x="${zx}" y="${zy}" style="font-size:8px;animation-delay:1.1s">z</text>`
    }
  }

  const body =
    `<g data-layer="base" class="">${sp.base}</g><g data-layer="detail">${sp.detail}</g>` +
    (accent && sp.accent.svg ? `<g data-layer="accent">${sp.accent.svg}</g>` : '') +
    `<g data-layer="blush">${blush}</g>` +
    `<g data-layer="face" class="${o.swap ? 'swap' : ''}"><g data-layer="eyes">${eyes}</g><g data-layer="brows">${brows}</g><g data-layer="mouth">${mouth}</g></g>` +
    `<g data-layer="extras">${extras}</g>`
  const cls = `fam${o.outline ? ' outline' : ''}${dark ? ' rim' : ''}${iris ? ' iris' : ''}${accent ? ` acc-${accentPart}` : ''}${mini ? ' mini' : ''}${badge ? ' badge' : ''}${tiny ? ' tiny' : ''}`
  const head = `width="${o.size}" height="${o.size}" style="${vars}" role="img" aria-label="${o.species}, ${e.label}"`
  if (!badge) return `<svg class="${cls}" viewBox="-4 -4 108 108" ${head}>${body}</svg>`

  const [cy, r] = sp.crop
  const id = `fam-clip-${++clipSeq}`
  // Dark fur vanishes on a dark UI at badge size, so "none" falls back to a lifted disc behind it.
  const bd = backdrop === 'none' && c.dark ? 'pale' : backdrop
  const disc = bd === 'none' ? '' : `<circle class="backdrop-${bd}" cx="50" cy="${cy}" r="${r}"/>`
  return (
    `<svg class="${cls}" viewBox="${50 - r} ${cy - r} ${2 * r} ${2 * r}" ${head}>` +
    `<defs><clipPath id="${id}"><circle cx="50" cy="${cy}" r="${r}"/></clipPath></defs>` +
    `<g clip-path="url(#${id})">${disc}${body}</g></svg>`
  )
}
