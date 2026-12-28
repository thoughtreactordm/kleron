import { _api, addCollection } from '@iconify/vue'
import tabler from '@iconify-json/tabler/icons.json'
import deviconPlain from '@iconify-json/devicon-plain/icons.json'
import simpleIcons from '@iconify-json/simple-icons/icons.json'

/**
 * Trims Tabler's viewBox inset so its glyphs, drawn in a 3..21 safe area, scale up about 1.17×
 * without changing layout boxes. `svg.iconify { overflow: visible }` in `main.css` keeps
 * edge-hugging glyphs such as `star` from clipping.
 */
export const TABLER_VIEWBOX_INSET = 1.75

const tablerScaled = {
  ...tabler,
  left: TABLER_VIEWBOX_INSET,
  top: TABLER_VIEWBOX_INSET,
  width: (tabler.width ?? 24) - TABLER_VIEWBOX_INSET * 2,
  height: (tabler.height ?? 24) - TABLER_VIEWBOX_INSET * 2
}

/**
 * Every icon the renderer draws must come from these bundled collections: anything else would make
 * Iconify fetch from its public API, which the prod CSP blocks. `__tests__/bundledIcons.test.ts`
 * checks every static icon name against them.
 */
export const BUNDLED_ICON_COLLECTIONS = [tablerScaled, deviconPlain, simpleIcons]

/**
 * Register the bundled collections and cut Iconify off from the network. An
 * icon missing from the bundle answers 404, which Iconify treats as "not
 * found" (blank icon, no retry against its fallback hosts), and warns once so
 * the diagnostics log names it.
 */
export function installBundledIcons(): void {
  for (const collection of BUNDLED_ICON_COLLECTIONS) addCollection(collection)
  _api.setFetch(async (input) => {
    console.warn(`[icons] not bundled, left blank: ${decodeURIComponent(String(input))}`)
    return new Response(null, { status: 404 })
  })
}
