import type { AppearanceVisualStyle } from '@shared/settings/schema'

type ComponentTheme = Record<string, Record<string, string>>

export const VISUAL_STYLE_ITEMS: Array<{ label: string; value: AppearanceVisualStyle }> = [
  { label: 'Default', value: 'default' },
  { label: 'Glass', value: 'glass' },
  { label: 'Gradient', value: 'gradient' },
  { label: 'Cyberpunk', value: 'cyberpunk' }
]

export const VISUAL_STYLE_CLASSES: Record<AppearanceVisualStyle, string> = {
  default: '',
  glass: 'theme-glass',
  gradient: 'theme-gradient',
  cyberpunk: 'theme-cyberpunk'
}

export const UI_DRESSINGS: Record<AppearanceVisualStyle, ComponentTheme> = {
  default: {},
  glass: {
    button: {
      base: 'backdrop-blur-md shadow-sm ring-1 ring-white/10'
    },
    input: {
      root: 'backdrop-blur-md',
      base: 'bg-default/60 border-white/10'
    },
    textarea: {
      root: 'backdrop-blur-md',
      base: 'bg-default/60 border-white/10'
    },
    select: {
      base: 'backdrop-blur-md bg-default/60 border-white/10'
    },
    selectMenu: {
      content: 'backdrop-blur-xl bg-default/90 border-white/10'
    },
    card: {
      root: 'backdrop-blur-xl bg-default/65 border-white/10 shadow-sm'
    },
    modal: {
      content: 'backdrop-blur-xl bg-default/85 border-white/10 shadow-2xl'
    },
    slideover: {
      content: 'backdrop-blur-xl bg-default/85 border-white/10'
    },
    dropdownMenu: {
      content: 'backdrop-blur-xl bg-default/90 border-white/10 shadow-xl'
    },
    popover: {
      content: 'backdrop-blur-xl bg-default/90 border-white/10 shadow-xl'
    },
    tooltip: {
      content: 'backdrop-blur-md bg-elevated/90 border border-white/10'
    }
  },
  gradient: {
    button: {
      base: 'shadow-sm transition-shadow hover:shadow-md'
    },
    badge: {
      base: 'bg-gradient-to-r from-primary/20 to-secondary/20 text-highlighted ring-1 ring-primary/20'
    },
    progress: {
      indicator: 'bg-gradient-to-r from-primary to-secondary'
    },
    tabs: {
      indicator: 'bg-gradient-to-r from-primary to-secondary'
    },
    navigationMenu: {
      link: 'data-[active=true]:bg-gradient-to-r data-[active=true]:from-primary/20 data-[active=true]:to-secondary/20'
    },
    card: {
      root: 'border-primary/15 shadow-[inset_0_1px_0_color-mix(in_oklab,var(--ui-primary)_18%,transparent)]'
    },
    modal: {
      content:
        'border-primary/15 shadow-[0_24px_80px_color-mix(in_oklab,var(--ui-primary)_14%,transparent)]'
    }
  },
  cyberpunk: {
    button: {
      base: 'uppercase tracking-normal border-primary/35 shadow-[0_0_18px_color-mix(in_oklab,var(--ui-primary)_24%,transparent)]'
    },
    input: {
      base: 'bg-default border-primary/30 focus-visible:ring-primary/70 shadow-[inset_0_0_12px_rgba(255,255,255,0.035)]'
    },
    textarea: {
      base: 'bg-default border-primary/30 focus-visible:ring-primary/70 shadow-[inset_0_0_12px_rgba(255,255,255,0.035)]'
    },
    select: {
      base: 'bg-default border-primary/30 focus-visible:ring-primary/70 shadow-[inset_0_0_12px_rgba(255,255,255,0.035)]'
    },
    card: {
      root: 'border-primary/25 shadow-[0_0_24px_color-mix(in_oklab,var(--ui-primary)_16%,transparent)]'
    },
    modal: {
      content:
        'border-primary/30 shadow-[0_0_48px_color-mix(in_oklab,var(--ui-primary)_22%,transparent)]'
    },
    dropdownMenu: {
      content:
        'border-primary/30 shadow-[0_0_28px_color-mix(in_oklab,var(--ui-primary)_18%,transparent)]'
    },
    tooltip: {
      content:
        'border border-primary/40 shadow-[0_0_16px_color-mix(in_oklab,var(--ui-primary)_30%,transparent)]'
    },
    navigationMenu: {
      link: 'data-[active=true]:shadow-[inset_0_0_18px_color-mix(in_oklab,var(--ui-primary)_16%,transparent)]'
    }
  }
}
