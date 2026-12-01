import type ui from '@nuxt/ui/vite'
import { THEME_COLORS, PALETTE_COLOR_MAP } from '../src/shared/uiColors'

/**
 * The `@nuxt/ui/vite` plugin options, shared by the renderer build
 * (electron.vite.config.ts) and the mounted component tests (vitest.config.ts)
 * so both resolve the same components and theme.
 */
export const nuxtUiOptions: Parameters<typeof ui>[0] = {
  // No vue-router: the renderer is one view (the Hub over the space's
  // grid), so ULink renders plain anchors.
  router: false,
  // Register the full chromatic Tailwind palette as theme colors so every
  // color-aware component (UBadge variants, etc.) accepts them via `color`.
  theme: {
    colors: THEME_COLORS
  },
  ui: {
    colors: {
      primary: 'amber',
      neutral: 'stone',
      // Each palette maps to itself → emits --ui-<name> / --ui-color-<name>-*
      ...PALETTE_COLOR_MAP
    },
    header: {
      slots: {
        title: 'text-md font-bold font-mono'
      }
    }
  }
}
