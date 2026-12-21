import { _api, addCollection } from '@iconify/vue'
import tabler from '@iconify-json/tabler/icons.json'
import deviconPlain from '@iconify-json/devicon-plain/icons.json'
import simpleIcons from '@iconify-json/simple-icons/icons.json'

/**
 * Tabler draws most glyphs inside a 3..21 safe area on its 24×24 grid, which
 * reads ~15% smaller than Lucide at UI sizes. Trimming the collection's
 * viewBox inset scales every Tabler icon up optically (~1.17×) without changing
 * any element's layout box, preserving native SVG sharpness and `rotate`/`spin`
 * animations. `svg.iconify { overflow: visible }` in `main.css` keeps the rare
 * edge-hugging glyph (`star`, `cloud`, `json`, …) from clipping its stroke cap.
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
 * Every icon the renderer draws comes from these bundled collections. Anything
 * else would make Iconify fetch it from its public API, which the prod CSP
 * blocks (and which an offline desktop app shouldn't depend on anyway).
 * `__tests__/bundledIcons.test.ts` checks every static icon name against them.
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
