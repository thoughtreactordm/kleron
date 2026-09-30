/**
 * Themed pill used as a native drag image. The element lives off-screen in the
 * DOM just long enough for the browser to snapshot it, and reads its colours
 * from the theme's `--ui-*` variables so it follows every theme.
 */

interface PillDragImageOptions {
  /** `primary` = accent pill, `neutral` = raised surface chip. */
  tone?: 'primary' | 'neutral'
  /** Render the label in the mono font role (file paths, identifiers). */
  mono?: boolean
  /** Cursor offset within the pill. */
  offsetX?: number
  offsetY?: number
}

const TONES = {
  primary: { color: 'var(--ui-text-inverted)', background: 'var(--ui-primary)', border: 'none' },
  neutral: {
    color: 'var(--ui-text-highlighted)',
    background: 'var(--ui-bg-elevated)',
    border: '1px solid var(--ui-border-accented)'
  }
} as const

export function setPillDragImage(
  dataTransfer: DataTransfer,
  label: string,
  { tone = 'primary', mono = false, offsetX = 14, offsetY = 14 }: PillDragImageOptions = {}
): void {
  const el = document.createElement('div')
  el.textContent = label
  Object.assign(el.style, {
    position: 'fixed',
    top: '-9999px',
    left: '-9999px',
    padding: '6px 12px',
    borderRadius: 'var(--radius-md)',
    fontFamily: mono ? 'var(--font-mono)' : 'inherit',
    fontSize: 'var(--text-xs)',
    fontWeight: '600',
    lineHeight: '1',
    ...TONES[tone],
    boxShadow: '0 6px 16px rgba(0, 0, 0, 0.35)', // raw-colour-ok: shadow
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    zIndex: '9999'
  } satisfies Partial<CSSStyleDeclaration>)
  document.body.appendChild(el)
  dataTransfer.setDragImage(el, offsetX, offsetY)
  window.setTimeout(() => el.remove(), 0)
}
