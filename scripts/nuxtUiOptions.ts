import type ui from '@nuxt/ui/vite'
import { THEME_COLORS, PALETTE_COLOR_MAP } from '../src/shared/uiColors'

/**
 * Polish roles (spec-themes-2 TH5 / spec-ui-effects), attached once here so every
 * Nuxt UI control in the app takes part. The classes do nothing until a polish is on:
 * theme/polish.css keys on the root flags. Nuxt UI extends its own theme with these,
 * so they add to the default classes rather than replacing them.
 */
const FIELD = 'fx-field'
const OVERLAY = { slots: { content: 'fx-overlay' } }
const MENU_ITEM_HIGHLIGHT = 'data-highlighted:not-data-disabled:before:bg-accented/75'
const MENU_ACTIVE_VARIANTS = {
  active: {
    true: { item: 'before:bg-accented/50' },
    false: { item: MENU_ITEM_HIGHLIGHT }
  }
}
const DROPDOWN_ACTIVE_VARIANTS = {
  active: {
    true: { item: 'before:bg-accented/50' },
    false: {
      item: 'data-highlighted:before:bg-accented/75 data-[state=open]:before:bg-accented/75'
    }
  }
}
const SELECT_OVERLAY = { slots: { content: 'fx-overlay', item: MENU_ITEM_HIGHLIGHT } }
const fieldVariants = { outline: FIELD, soft: FIELD, subtle: FIELD }
const colorClasses = Object.fromEntries(['neutral', ...THEME_COLORS].map((c) => [c, `fx-c-${c}`]))
const rootColorClasses = Object.fromEntries(
  ['neutral', ...THEME_COLORS].map((c) => [c, { root: `fx-c-${c}` }])
)
const indicatorColorClasses = Object.fromEntries(
  ['neutral', ...THEME_COLORS].map((c) => [c, { indicator: `fx-c-${c}` }])
)
const polishRoles = {
  button: {
    variants: {
      variant: {
        solid: 'fx-control fx-raised fx-solid fx-face',
        outline: 'fx-control fx-raised',
        soft: 'fx-control fx-raised',
        subtle: 'fx-control fx-raised',
        ghost: 'fx-control',
        link: ''
      },
      // The button's own color, for its face tone and hue-matched rim.
      color: colorClasses
    }
  },
  badge: {
    variants: {
      variant: {
        solid: 'fx-chip fx-solid fx-face',
        outline: 'fx-chip',
        soft: 'fx-chip',
        subtle: 'fx-chip'
      },
      color: colorClasses
    }
  },
  kbd: {
    variants: {
      variant: {
        solid: 'fx-kbd fx-solid fx-face',
        outline: 'fx-kbd',
        soft: 'fx-kbd',
        subtle: 'fx-kbd'
      },
      color: colorClasses
    }
  },
  input: { variants: { variant: fieldVariants } },
  textarea: { variants: { variant: fieldVariants } },
  inputNumber: { variants: { variant: fieldVariants } },
  inputTags: { variants: { variant: fieldVariants } },
  inputMenu: { variants: { variant: fieldVariants }, ...SELECT_OVERLAY },
  select: { variants: { variant: fieldVariants }, ...SELECT_OVERLAY },
  selectMenu: { variants: { variant: fieldVariants }, ...SELECT_OVERLAY },
  chatPrompt: {
    variants: {
      variant: {
        outline: { root: FIELD },
        soft: { root: FIELD },
        subtle: { root: FIELD }
      }
    }
  },
  chatMessage: {
    variants: {
      variant: {
        solid: { content: 'fx-card fx-solid' },
        outline: { content: 'fx-card' },
        soft: { content: 'fx-card' },
        subtle: { content: 'fx-card' }
      }
    }
  },
  checkbox: {
    slots: { base: 'fx-well fx-check' },
    variants: {
      variant: {
        card: { root: 'fx-card' }
      }
    }
  },
  radioGroup: {
    slots: { base: 'fx-well fx-radio' },
    variants: {
      variant: {
        card: { item: 'fx-card' }
      }
    }
  },
  switch: { slots: { base: 'fx-well fx-switch-track', thumb: 'fx-raised fx-knob' } },
  alert: {
    variants: {
      variant: {
        solid: { root: 'fx-card fx-solid' },
        outline: { root: 'fx-card' },
        soft: { root: 'fx-card' },
        subtle: { root: 'fx-card' }
      },
      color: rootColorClasses
    }
  },
  dropdownMenu: {
    slots: { content: 'fx-overlay', viewport: 'fx-divide-y' },
    variants: DROPDOWN_ACTIVE_VARIANTS
  },
  contextMenu: { ...OVERLAY, variants: DROPDOWN_ACTIVE_VARIANTS },
  popover: OVERLAY,
  modal: {
    slots: { content: 'fx-overlay fx-divide-y' },
    variants: { overlay: { true: { overlay: 'fx-scrim' } } }
  },
  slideover: { slots: { overlay: 'fx-scrim', content: 'fx-overlay fx-divide-y' } },
  commandPalette: { slots: { root: 'fx-divide-y' }, variants: MENU_ACTIVE_VARIANTS },
  separator: {
    variants: {
      orientation: {
        horizontal: { border: 'fx-divider-h' },
        vertical: { border: 'fx-divider-v' }
      }
    }
  },
  drawer: { slots: { overlay: 'fx-scrim', content: 'fx-overlay' } },
  tooltip: OVERLAY,
  toast: { slots: { root: 'fx-overlay' } },
  editorSuggestionMenu: { ...OVERLAY, variants: MENU_ACTIVE_VARIANTS },
  editorEmojiMenu: { ...OVERLAY, variants: MENU_ACTIVE_VARIANTS },
  editorToolbar: {
    variants: {
      layout: {
        bubble: { base: 'fx-overlay' },
        floating: { base: 'fx-overlay' }
      }
    }
  },
  card: { slots: { root: 'fx-card fx-divide-y' } },
  tabs: {
    variants: {
      variant: {
        pill: { list: 'fx-well', indicator: 'fx-raised fx-tab-pill fx-solid fx-face' }
      },
      color: indicatorColorClasses
    }
  },
  progress: { slots: { base: 'fx-well', indicator: 'fx-progress-fill' } },
  slider: { slots: { track: 'fx-well fx-slider-track', thumb: 'fx-raised fx-knob' } }
}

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
        root: 'fx-header',
        title: 'text-md font-bold font-mono'
      }
    },
    ...polishRoles
  }
}
