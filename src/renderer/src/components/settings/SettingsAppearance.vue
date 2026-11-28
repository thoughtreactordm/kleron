<template>
  <SettingsSection section="appearance">
    <div class="space-y-6">
      <UFormField
        v-show="vis('appearance.colorMode')"
        :label="label('appearance.colorMode')"
        description="Light, dark, or follow the operating system. Every theme has both."
      >
        <USelect
          v-model="colorMode"
          :items="COLOR_MODE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-if="isLinux"
        v-show="vis('theme.colorSource')"
        :label="label('theme.colorSource')"
        description="Sync colors with your desktop."
      >
        <NoctaliaControl />
      </UFormField>

      <UFormField
        v-if="!syncingNoctalia"
        v-show="vis('theme.name')"
        :label="label('theme.name')"
        class="settings-row-stacked"
        description="Colors the app, plus the background, cursor and selection of the editor and terminal. Code and terminal colors are set in the Editor and Terminal sections."
      >
        <ThemePicker />
      </UFormField>

      <UFormField
        v-show="vis('theme.overrides')"
        :label="label('theme.overrides')"
        :description="
          syncingNoctalia
            ? 'Noctalia supplies colors; other overrides still apply.'
            : 'Change any color, surface, text weight, font, radius or timing over the selected theme. Contrast is checked against WCAG 2.1 AA as you edit.'
        "
      >
        <ThemeEditorControl v-model="themeOverrides" />
      </UFormField>

      <UFormField
        v-show="vis('appearance.panelSpacing')"
        label="Panel Spacing"
        description="Gaps between panels, each one a rounded card on the window background. Flush keeps them touching. For another gap, set Panel spacing under Customize tokens."
      >
        <template #label>
          Panel Spacing
          <UBadge
            label="Experimental"
            color="warning"
            variant="subtle"
            size="sm"
            class="ms-1.5 align-middle"
          />
        </template>
        <USelect
          v-model="panelSpacing"
          :items="panelSpacingItems"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-if="!syncingNoctalia"
        v-show="vis('theme.darkSurface')"
        :label="label('theme.darkSurface')"
        :description="darkSurfaceDescription"
      >
        <USelect
          v-model="darkSurface"
          :items="DARK_SURFACE_ITEMS"
          value-key="value"
          :disabled="isLightAppearance || syncingNoctalia"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiScale')"
        :label="label('appearance.uiScale')"
        description="Zoom level for the interface."
      >
        <USelect
          v-model="uiScale"
          :items="UI_SCALE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ColorModePreference } from '@shared/settings/schema'
import { UI_SCALE_STEPS } from '@shared/settings/defaults'
import { panelGapPx, type DarkSurface, type ThemeOverrides } from '@shared/theme'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'
import { currentTheme, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { setPanelSpacing } from '@renderer/theme/panelSpacing'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsSection from './SettingsSection.vue'
import NoctaliaControl from './theme/NoctaliaControl.vue'
import ThemePicker from './theme/ThemePicker.vue'
import ThemeEditorControl from './theme/ThemeEditorControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const isLinux = window.api.platform === 'linux'
const syncingNoctalia = computed(
  () => isLinux && settingsStore.get('theme.colorSource') === 'noctalia'
)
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

const UI_SCALE_ITEMS = UI_SCALE_STEPS.map((value) => ({
  label: `${Math.round(value * 100)}%`,
  value
}))

const darkSurfaceDescription = computed(() =>
  syncingNoctalia.value
    ? 'Noctalia controls background colors while sync is enabled.'
    : isLightAppearance.value
      ? 'A dark-mode refinement — it applies again when you switch to dark.'
      : 'Dim deepens every background one step; OLED takes the window to true black while panels and popovers keep their depth.'
)

const colorMode = computed({
  get: () => settingsStore.get('appearance.colorMode'),
  set: (v: ColorModePreference) => settingsStore.set('appearance.colorMode', v)
})

const darkSurface = computed({
  get: () => settingsStore.get('theme.darkSurface'),
  set: (v: DarkSurface) => settingsStore.set('theme.darkSurface', v)
})

// The token editor commits on every keystroke and picker drag frame. The
// repaint follows the local value at once, and the write waits for a pause.
const themeOverrides = computed({
  get: () => settingsStore.get('theme.overrides'),
  set: (v: ThemeOverrides) => {
    settingsStore.set('theme.overrides', v, { debounceMs: 300 }).catch((error) =>
      notifyError({
        title: 'Could not save theme overrides',
        description: 'Your last edit to the theme was reverted. Try the change again.',
        error
      })
    )
  }
})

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

const uiScale = computed({
  get: () => settingsStore.get('appearance.uiScale'),
  set: (v: number) => settingsStore.set('appearance.uiScale', v)
})
</script>
