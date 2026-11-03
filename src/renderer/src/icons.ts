import { _api, addCollection } from '@iconify/vue'
import lucide from '@iconify-json/lucide/icons.json'
import deviconPlain from '@iconify-json/devicon-plain/icons.json'
import simpleIcons from '@iconify-json/simple-icons/icons.json'

/**
 * Every icon the renderer draws comes from these bundled collections. Anything
 * else would make Iconify fetch it from its public API, which the prod CSP
 * blocks (and which an offline desktop app shouldn't depend on anyway).
 * `__tests__/bundledIcons.test.ts` checks every static icon name against them.
 */
export const BUNDLED_ICON_COLLECTIONS = [lucide, deviconPlain, simpleIcons]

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
