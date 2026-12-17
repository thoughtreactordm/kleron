/**
 * Shared UTabs styling for in-panel sub-tabs (Editor / Terminal / Wiki / Prose).
 *
 * The dock's tab treatment, one level down (spaced-panels §9.4): the strip
 * carries an offset shade, the active tab is open at the bottom, covers the
 * strip line so the line breaks under it, and meets the line through two
 * concave scoop flares. Corners and flares share `--kleron-tab-radius` /
 * `--kleron-flare-size` with the dock tabs, so a radius-0 theme gets square
 * joins here too. Pair with `variant="link"`, `color="neutral"`, `size="xs"`.
 *
 * The flares are the trigger's `::before` (start) and `::after` (end). The link
 * variant only uses `::after` for its SSR underline fallback, which needs the
 * indicator element absent; `indicator: 'hidden'` keeps it in the DOM, so the
 * pseudo-elements are free.
 *
 * The close control is a `TabCloseGlyph` in the `#trailing` slot, always
 * visible by design (fixes the Wiki strip's old hide-on-unfocused behaviour).
 * A tab's trigger is itself a button, so nothing focusable may sit inside it,
 * and a tablist may own only tabs: put other controls beside the UTabs, not in
 * its `#list-*` slots (axe nested-interactive / aria-required-children).
 */
// `border-default` only colours the bottom border the link variant already
// draws. `mb-0` drops the variant's `-mb-px`, which pulls that line under the
// next element: a positioned one (Terminal's xterm stack) paints over it. The
// inline padding leaves the first and last tabs' flares room.
const LIST = 'p-0 mb-0 shrink-0 gap-0.5 px-[max(4px,var(--kleron-tab-radius))] pt-1 border-default'

export const PANEL_TABS_UI = {
  root: 'items-stretch',
  // The Terminal panel's offset shade, so the tabs read as a row apart from the
  // content and the active tab as part of it.
  list: `${LIST} bg-elevated dark:bg-neutral-950/40`,
  // Hide the sliding underline; the active trigger's background is the indicator.
  indicator: 'hidden',
  trigger: [
    'max-w-48 rounded-t-(--kleron-tab-radius) rounded-b-none border border-b-0 border-transparent',
    // No colour fade into the active state: the flares appear at full strength,
    // so a fading background would flash the strip line through the tab's foot.
    'data-[state=active]:bg-default data-[state=active]:border-default data-[state=active]:transition-none',
    // Cover the list/strip's 1px bottom border under the active tab without
    // changing trigger height (which would shift centred labels on switch).
    // The shadow is one hairline (`--kleron-hairline`, one rendered border):
    // a literal 1px is 1.25 device px at 125% and spills past the 1-device-px
    // line. Stacked twice so subpixel alpha still compounds to opaque.
    'data-[state=active]:shadow-[0_var(--kleron-hairline)_0_var(--ui-bg),0_var(--kleron-hairline)_0_var(--ui-bg)]',
    // Flares: a square of side r + min(r, hairline) on each bottom corner,
    // outside the tab and over its 1px side border. A scoop corner turns it
    // into a concave fillet whose border runs from the tab side down into the
    // line. With `border-b-0` on every trigger, only the strip's single bottom
    // border sits below the padding box, so dropping one hairline lands on the
    // line without drift at fractional scales.
    "data-[state=active]:before:content-[''] data-[state=active]:after:content-['']",
    'data-[state=active]:before:absolute data-[state=active]:after:absolute',
    'data-[state=active]:before:bottom-[calc(-1*var(--kleron-hairline))] data-[state=active]:after:bottom-[calc(-1*var(--kleron-hairline))]',
    'data-[state=active]:before:right-full data-[state=active]:after:left-full',
    'data-[state=active]:before:size-(--kleron-flare-size) data-[state=active]:after:size-(--kleron-flare-size)',
    'data-[state=active]:before:bg-default data-[state=active]:after:bg-default',
    'data-[state=active]:before:border-default data-[state=active]:after:border-default',
    'data-[state=active]:before:border-t data-[state=active]:before:border-l data-[state=active]:before:rounded-tl-[100%]',
    'data-[state=active]:after:border-t data-[state=active]:after:border-r data-[state=active]:after:rounded-tr-[100%]',
    'data-[state=active]:before:[corner-shape:scoop] data-[state=active]:after:[corner-shape:scoop]',
    // Scope `pointer-events-none` to `data-[state=active]`: in Tailwind v4 any
    // bare `before:*`/`after:*` utility sets `content: var(--tw-content)` (`""`),
    // which creates static pseudo-elements on inactive tabs and adds two extra
    // flex `gap-1` slots (+8px) that vanish when the active tab switches them to
    // `position: absolute`.
    'data-[state=active]:before:pointer-events-none data-[state=active]:after:pointer-events-none'
  ].join(' '),
  content: 'flex-1 min-h-0 relative'
}

/**
 * For a panel that already paints the offset shade behind its tabs (Terminal,
 * whose whole section carries it). A second, translucent layer would darken it.
 */
export const PANEL_TABS_UI_UNSHADED = { ...PANEL_TABS_UI, list: LIST }

/**
 * For a strip whose wrapper paints the bottom line, so controls beside the
 * tablist sit on the same line: the list draws none (the active tab still
 * covers the wrapper's line through its 1px shadow). Wrap the UTabs in
 * `flex items-stretch border-b border-default`.
 */
export const PANEL_TABS_UI_IN_STRIP = {
  ...PANEL_TABS_UI_UNSHADED,
  list: `${LIST} border-b-0`
}

/**
 * The tab id a key event came from, when it landed on a tab trigger (Reka ids
 * each trigger `…-trigger-<value>`); null for keys from anywhere else, such as
 * an editor inside the tab content.
 */
export function tabIdFromTrigger(
  target: EventTarget | null,
  ids: readonly string[]
): string | null {
  const el = target as HTMLElement | null
  if (el?.getAttribute('role') !== 'tab') return null
  return ids.find((id) => el.id.endsWith(`-trigger-${id}`)) ?? null
}
