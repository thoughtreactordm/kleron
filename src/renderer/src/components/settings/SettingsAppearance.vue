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
        v-show="vis('theme.name')"
        :label="label('theme.name')"
        class="settings-row-stacked"
        :description="desc('theme.name')"
      >
        <ThemePicker />
      </UFormField>

      <UFormField
        v-if="!syncingDesktop"
        v-show="vis('theme.activeCustomId')"
        :label="label('theme.activeCustomId')"
        class="settings-row-stacked"
        :description="desc('theme.activeCustomId')"
      >
        <CustomThemesControl />
      </UFormField>

      <UFormField
        v-show="vis('theme.overrides')"
        :label="label('theme.overrides')"
        :description="
          syncingDesktop
            ? 'Your desktop supplies colors; other overrides still apply.'
            : 'Change any color, surface, text weight, font, radius or timing over the selected theme. Contrast is checked against WCAG 2.1 AA as you edit.'
        "
      >
        <ThemeEditorControl v-model="themeOverrides" />
      </UFormField>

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
        v-show="vis('appearance.polish.depth')"
        :label="label('appearance.polish.depth')"
        :description="desc('appearance.polish.depth')"
      >
        <USwitch v-model="polishDepth" />
      </UFormField>

      <UFormField
        v-show="vis('appearance.polish.sheen')"
        :label="label('appearance.polish.sheen')"
        :description="desc('appearance.polish.sheen')"
      >
        <USwitch v-model="polishSheen" />
      </UFormField>

      <UFormField
        v-show="vis('appearance.polish.glass')"
        :label="label('appearance.polish.glass')"
        :description="desc('appearance.polish.glass')"
        :help="glassHelp"
      >
        <USwitch v-model="polishGlass" />
      </UFormField>

      <div
        v-if="polishGlass || Boolean(props.filter)"
        class="space-y-6 ps-4 border-s-2 border-default"
      >
        <UFormField
          v-show="vis('appearance.polish.glassCanvas')"
          :label="label('appearance.polish.glassCanvas')"
          :description="desc('appearance.polish.glassCanvas')"
          :help="glassCanvasHelp"
        >
          <USwitch
            v-model="polishGlassCanvas"
            :disabled="glassWindow.support === 'unsupported'"
          />
        </UFormField>

        <UFormField
          v-show="vis('appearance.polish.glassCanvasOpacity')"
          :label="label('appearance.polish.glassCanvasOpacity')"
          :description="desc('appearance.polish.glassCanvasOpacity')"
        >
          <SettingControl
            setting-key="appearance.polish.glassCanvasOpacity"
            :disabled="!polishGlassCanvas || glassWindow.support === 'unsupported'"
          />
        </UFormField>
      </div>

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
import { panelGapPx, type DarkSurface } from '@shared/theme'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'
import { currentTheme, resolvedColorMode, systemAccent } from '@renderer/composables/useThemeSync'
import { setPanelSpacing } from '@renderer/theme/panelSpacing'
import { POLISH_GLASS_KEYS, POLISH_KEYS } from '@renderer/theme/polish'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import NoctaliaControl from './theme/NoctaliaControl.vue'
import ThemePicker from './theme/ThemePicker.vue'
import CustomThemesControl from './theme/CustomThemesControl.vue'
import ThemeEditorControl from './theme/ThemeEditorControl.vue'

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
const themeOverrides = settingModel('theme.overrides', {
  debounceMs: 300,
  errorTitle: "Couldn't save your theme edit"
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

const polishDepth = settingModel(POLISH_KEYS.depth)
const polishSheen = settingModel(POLISH_KEYS.sheen)
const polishGlass = settingModel(POLISH_KEYS.glass)
const polishGlassCanvas = settingModel(POLISH_GLASS_KEYS.canvas)

const glassWindow = window.api?.glassWindowState ?? {
  seeThrough: false,
  support: 'unsupported' as const
}

const desiredGlassWindow = computed(() => polishGlass.value && polishGlassCanvas.value)
const glassWindowBackingChanged = computed(
  () => glassWindow.support !== 'unsupported' && desiredGlassWindow.value !== glassWindow.seeThrough
)

const glassHelp = computed<string | undefined>(() => {
  if (glassWindow.support !== 'unsupported' && !polishGlass.value && glassWindow.seeThrough) {
    return 'Menus and canvas are solid immediately. Restart Kleron to restore a standard opaque window backing.'
  }
  return undefined
})

const glassCanvasHelp = computed<string | undefined>(() => {
  if (glassWindow.support === 'unsupported') {
    return 'Native window translucency is unavailable on this platform or session; menus and dialogs still frost.'
  }
  if (glassWindowBackingChanged.value) {
    if (desiredGlassWindow.value) {
      return glassWindow.support === 'compositor'
        ? 'Restart Kleron to enable translucent window backing; your compositor decides whether the desktop blurs.'
        : 'Restart Kleron to enable translucent window backing.'
    }
    return 'Canvas is solid immediately. Restart Kleron to restore a standard opaque window backing.'
  }
  if (desiredGlassWindow.value && glassWindow.support === 'compositor') {
    return 'Window translucency is active; your compositor decides whether the desktop behind it blurs.'
  }
  return undefined
})
</script>
