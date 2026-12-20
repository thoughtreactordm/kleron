<template>
  <SettingsSection section="appearance">
    <div class="space-y-6">
      <UFormField
        v-show="vis('appearance.colorMode')"
        :label="label('appearance.colorMode')"
        :description="desc('appearance.colorMode')"
      >
        <SettingControl
          setting-key="appearance.colorMode"
          :items="COLOR_MODE_ITEMS"
        />
      </UFormField>

      <UFormField
        v-if="isLinux()"
        v-show="vis('theme.colorSource')"
        :label="label('theme.colorSource')"
        :description="desc('theme.colorSource')"
      >
        <NoctaliaControl />
      </UFormField>

      <UFormField
        v-if="!syncingDesktop"
        v-show="vis('theme.systemAccent')"
        :label="label('theme.systemAccent')"
        :description="systemAccentDescription"
      >
        <USwitch v-model="useSystemAccent" />
      </UFormField>

      <UFormField
        v-if="!syncingDesktop"
        v-show="vis('theme.darkSurface')"
        :label="label('theme.darkSurface')"
        :description="darkSurfaceDescription"
      >
        <SettingControl
          setting-key="theme.darkSurface"
          :items="DARK_SURFACE_ITEMS"
          :disabled="isLightAppearance || syncingDesktop"
        />
      </UFormField>

      <section
        v-show="showThemeWorkspace"
        id="appearance-theme-editor"
        class="space-y-4 pt-2"
        aria-label="Themes and tokens"
      >
        <div
          v-if="!props.filter"
          class="space-y-0.5"
        >
          <h3 class="type-section-label text-highlighted">Themes & tokens</h3>
          <p class="type-supporting text-muted">
            Switch between built-in and saved portable themes, toggle UI polish layers, and edit
            individual design tokens live with WCAG 2.1 AA contrast checks.
          </p>
        </div>

        <ThemeBar
          v-show="showThemeBar"
          :desktop-synced="syncingDesktop"
        />

        <ThemePreviewStrip v-show="showPreviewStrip" />

        <ThemePolishStrip
          v-show="showPolishStrip"
          :filter="props.filter"
        />

        <ThemeTokenEditor
          v-show="vis('theme.overrides')"
          v-model="themeOverrides"
          :desktop-synced="syncingDesktop"
        />
      </section>

      <UFormField
        v-show="vis('appearance.panelSpacing')"
        label="Panel Spacing"
        description="Gaps between panels, so each is a rounded card. Flush keeps them touching."
      >
        <USelect
          v-model="panelSpacing"
          :items="panelSpacingItems"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.hubBackdrop')"
        :label="label('appearance.hubBackdrop')"
        :description="desc('appearance.hubBackdrop')"
      >
        <SettingControl
          setting-key="appearance.hubBackdrop"
          :items="HUB_BACKDROP_ITEMS"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiScale')"
        :label="label('appearance.uiScale')"
        :description="desc('appearance.uiScale')"
      >
        <SettingControl
          setting-key="appearance.uiScale"
          :items="UI_SCALE_ITEMS"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { isLinux } from '@shared/platform'
import { syncsDesktopPalette } from '@shared/theme/noctalia'
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { HubBackdropStyle } from '@shared/settings'
import { UI_SCALE_STEPS } from '@shared/settings/defaults'
import { panelGapPx, parseOverrides, type DarkSurface, type ThemeOverrides } from '@shared/theme'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'
import { currentTheme, resolvedColorMode, systemAccent } from '@renderer/composables/useThemeSync'
import { setPanelSpacing } from '@renderer/theme/panelSpacing'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import NoctaliaControl from './theme/NoctaliaControl.vue'
import ThemeBar from './theme/ThemeBar.vue'
import ThemePreviewStrip from './theme/ThemePreviewStrip.vue'
import ThemePolishStrip from './theme/ThemePolishStrip.vue'
import ThemeTokenEditor from './theme/ThemeTokenEditor.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const syncingDesktop = computed(() => syncsDesktopPalette(settingsStore.get('theme.colorSource')))
const isLightAppearance = computed(() => resolvedColorMode.value === 'light')

const COLOR_MODE_ITEMS = [
  { label: 'System', value: 'system', icon: 'i-lucide-monitor' },
  { label: 'Light', value: 'light', icon: 'i-lucide-sun' },
  { label: 'Dark', value: 'dark', icon: 'i-lucide-moon' }
]

const DARK_SURFACE_ITEMS: { label: string; value: DarkSurface; icon: string }[] = [
  { label: 'Theme default', value: 'default', icon: 'i-lucide-moon' },
  { label: 'Dim', value: 'dim', icon: 'i-lucide-moon-star' },
  { label: 'OLED black', value: 'oled', icon: 'i-lucide-circle' }
]

const HUB_BACKDROP_ITEMS: { label: string; value: HubBackdropStyle; icon: string }[] = [
  { label: 'Hex halftone', value: 'halftone', icon: 'i-lucide-hexagon' },
  { label: 'Static', value: 'static', icon: 'i-lucide-image' },
  { label: 'Off', value: 'off', icon: 'i-lucide-eye-off' }
]

const UI_SCALE_ITEMS = UI_SCALE_STEPS.map((value) => ({
  label: `${Math.round(value * 100)}%`,
  value
}))

const darkSurfaceDescription = computed(() =>
  syncingDesktop.value
    ? 'Your desktop controls background colors while sync is enabled.'
    : isLightAppearance.value
      ? 'A dark-mode refinement — it applies again when you switch to dark.'
      : 'Dim deepens every background one step; OLED takes the window to true black while panels and popovers keep their depth.'
)

const useSystemAccent = settingModel('theme.systemAccent')
const systemAccentDescription = computed(() =>
  useSystemAccent.value && !systemAccent.value
    ? "Your system doesn't report an accent color, so the theme's primary color stays."
    : desc('theme.systemAccent')
)

// The token editor commits on every keystroke and picker drag frame. The
// repaint follows the local value at once, and the write waits for a pause.
const rawThemeOverrides = settingModel('theme.overrides', {
  debounceMs: 300,
  errorTitle: "Couldn't save your theme edit"
})
const themeOverrides = computed<ThemeOverrides>({
  get: () => parseOverrides(rawThemeOverrides.value),
  set: (next) => {
    rawThemeOverrides.value = next
  }
})

const showThemeBar = computed(() => vis('theme.name') || vis('theme.activeCustomId'))
const showPolishStrip = computed(
  () =>
    vis('appearance.polish.depth') ||
    vis('appearance.polish.sheen') ||
    vis('appearance.polish.glass') ||
    vis('appearance.polish.glassCanvas') ||
    vis('appearance.polish.glassCanvasOpacity')
)
const showPreviewStrip = computed(
  () => !props.filter || showThemeBar.value || showPolishStrip.value || vis('theme.overrides')
)
const showThemeWorkspace = computed(
  () => showThemeBar.value || showPolishStrip.value || vis('theme.overrides')
)

// Panel spacing writes `theme.overrides['shape.panelGap']`, so it has no
// settings key or experience-mode tier and shows in every mode (spec S2, S20).
// It reads the painted gap, so a custom value from the token editor shows as
// Custom rather than as the nearest preset.
const CUSTOM_SPACING = 'custom'
const panelGap = computed(() => panelGapPx(currentTheme.value.resolved.tokens))

const panelSpacing = computed({
  get: (): PanelSpacing | typeof CUSTOM_SPACING =>
    PANEL_SPACINGS.find((p) => p.px === panelGap.value)?.id ?? CUSTOM_SPACING,
  set: (id: PanelSpacing | typeof CUSTOM_SPACING) => {
    // setPanelSpacing reports its own failures.
    if (id !== CUSTOM_SPACING) void setPanelSpacing(id)
  }
})

const panelSpacingItems = computed(() => [
  ...PANEL_SPACINGS.map((p) => ({ label: `${p.label} (${p.px}px)`, value: p.id as string })),
  ...(panelSpacing.value === CUSTOM_SPACING
    ? [{ label: `Custom (${panelGap.value}px)`, value: CUSTOM_SPACING, disabled: true }]
    : [])
])
</script>
