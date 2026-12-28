import { ref } from 'vue'

/**
 * True while the Hub is on screen. A project can be open behind it, so ask this, not whether a
 * project is open, before opening anything into the grid. Kept out of useSpacesStrip, which pulls
 * in a .vue module, so node-only tests can import it.
 */
export const atHub = ref(true)
