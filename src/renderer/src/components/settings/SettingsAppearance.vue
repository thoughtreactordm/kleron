<template>
  <div>
    <SettingsDrill
      v-model="openView"
      section="appearance"
      :item-label="studioTitle"
      fallback-label="Customize Theme"
      :filter="filter"
    >
      <template #crumb>
        <span class="inline-flex min-w-0 items-center gap-2">
          <span
            v-if="activeSwatch"
            class="flex size-5 shrink-0 items-center justify-center gap-0.5 rounded ring ring-default"
            :style="{ backgroundColor: activeSwatch.surface }"
            aria-hidden="true"
          >
            <span
              v-for="(color, index) in activeSwatch.accents"
              :key="index"
              class="size-1.5 rounded-full"
              :style="{ backgroundColor: color }"
            />
          </span>
          <span class="truncate">{{ studioTitle }}</span>
        </span>
      </template>

      <template #list="{ open }">
        <div class="space-y-8">
          <ThemeGallery
            v-if="!syncingDesktop"
            v-show="vis('theme.name') || vis('theme.activeCustomId')"
            :override-count="overrideCount"
            @customize="open(THEME_EDITOR_ITEM)"
            @save-legacy="modals?.openSaveLegacy()"
          />

          <div class="space-y-1">
            <UFormField
              v-if="syncingDesktop || Boolean(props.filter)"
              v-show="vis('theme.overrides')"
              :label="label('theme.overrides')"
              :description="
                syncingDesktop
                  ? 'Your desktop supplies colors; other overrides still apply.'
                  : desc('theme.overrides')
              "
            >
              <UButton
                color="neutral"
                variant="subtle"
                size="sm"
                icon="i-tabler-adjustments-horizontal"
                trailing-icon="i-tabler-chevron-right"
                :label="
                  overrideCount > 0 ? `Open Theme Editor (${overrideCount})` : 'Open Theme Editor'
                "
                data-open-theme-editor
                @click="open(THEME_EDITOR_ITEM)"
              />
            </UFormField>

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
          </div>

          <div
            v-show="showPolishSection"
            class="space-y-2"
          >
            <h3
              v-if="!props.filter"
              class="type-section-label text-highlighted"
            >
              Polish
            </h3>
            <div class="space-y-1">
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
              >
                <template #description>
                  <span class="block">{{ desc('appearance.polish.glass') }}</span>
                  <span
                    v-if="glassHelp"
                    class="mt-1 block text-warning"
                  >
                    {{ glassHelp }}
                  </span>
                </template>
                <USwitch v-model="polishGlass" />
              </UFormField>

              <template v-if="polishGlass || Boolean(props.filter)">
                <UFormField
                  v-show="vis('appearance.polish.glassCanvas')"
                  :label="label('appearance.polish.glassCanvas')"
                >
                  <template #description>
                    <span class="block">{{ desc('appearance.polish.glassCanvas') }}</span>
                    <span
                      v-if="glassCanvasHelp"
                      class="mt-1 block"
                      :class="glassWindowBackingChanged ? 'text-warning' : 'text-dimmed'"
                    >
                      {{ glassCanvasHelp }}
                    </span>
                  </template>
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
              </template>
            </div>
          </div>

          <ThemeCustomCssSection :filter="props.filter" />

          <div
            v-show="showDisplaySection"
            class="space-y-2"
          >
            <h3
              v-if="!props.filter"
              class="type-section-label text-highlighted"
            >
              Display
            </h3>
            <div class="space-y-1">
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

              <UFormField
                v-show="vis('appearance.reduceMotion')"
                :label="label('appearance.reduceMotion')"
                :description="desc('appearance.reduceMotion')"
              >
                <USwitch v-model="reduceMotion" />
              </UFormField>
            </div>
          </div>
        </div>
      </template>

      <template #detail>
        <ThemeStudio
          v-model="themeOverrides"
          :desktop-synced="syncingDesktop"
          :data-inventory-item="THEME_EDITOR_ITEM"
          @save-as="modals?.openSaveAs()"
          @rename="modals?.openRename()"
          @delete="modals?.openDelete()"
        />
      </template>
    </SettingsDrill>

    <ThemeFileModals ref="modals" />
  </div>
</template>

<script setup lang="ts">
import { isLinux } from '@shared/platform'
import { syncsDesktopPalette } from '@shared/theme/noctalia'
import { computed, ref } from 'vue'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'
import type { HubBackdropStyle } from '@shared/settings'
import { UI_SCALE_STEPS } from '@shared/settings/defaults'
import {
  findTheme,
  panelGapPx,
  parseOverrides,
  type DarkSurface,
  type ThemeOverrides
} from '@shared/theme'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'
import { currentTheme, resolvedColorMode, systemAccent } from '@renderer/composables/useThemeSync'
import { setPanelSpacing } from '@renderer/theme/panelSpacing'
import { POLISH_GLASS_KEYS, POLISH_KEYS } from '@renderer/theme/polish'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsDrill from './SettingsDrill.vue'
import SettingControl from './SettingControl.vue'
import NoctaliaControl from './theme/NoctaliaControl.vue'
import ThemeCustomCssSection from './theme/ThemeCustomCssSection.vue'
import ThemeGallery from './theme/ThemeGallery.vue'
import ThemeStudio from './theme/ThemeStudio.vue'
import ThemeFileModals from './theme/ThemeFileModals.vue'

const THEME_EDITOR_ITEM = 'theme-editor'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const customThemesStore = useCustomThemesStore()

const openView = ref<string | null>(null)
const modals = ref<InstanceType<typeof ThemeFileModals> | null>(null)

const syncingDesktop = computed(() => syncsDesktopPalette(settingsStore.get('theme.colorSource')))
const isLightAppearance = computed(() => resolvedColorMode.value === 'light')

const studioTitle = computed(
  () =>
    customThemesStore.activeTheme?.name ??
    findTheme(settingsStore.get('theme.name'))?.label ??
    'Customize Theme'
)

const activeSwatch = computed(() => {
  const tokens = currentTheme.value.resolved.tokens
  return {
    surface: tokens.get('surface.base'),
    accents: [tokens.get('accent.primary'), tokens.get('accent.secondary')]
  }
})

const COLOR_MODE_ITEMS = [
  { label: 'System', value: 'system', icon: 'i-tabler-device-desktop' },
  { label: 'Light', value: 'light', icon: 'i-tabler-sun' },
  { label: 'Dark', value: 'dark', icon: 'i-tabler-moon' }
]

const DARK_SURFACE_ITEMS: { label: string; value: DarkSurface; icon: string }[] = [
  { label: 'Theme default', value: 'default', icon: 'i-tabler-moon' },
  { label: 'Dim', value: 'dim', icon: 'i-tabler-moon-stars' },
  { label: 'OLED black', value: 'oled', icon: 'i-tabler-circle' }
]

const HUB_BACKDROP_ITEMS: { label: string; value: HubBackdropStyle; icon: string }[] = [
  { label: 'Hex halftone', value: 'halftone', icon: 'i-tabler-hexagon' },
  { label: 'Static', value: 'static', icon: 'i-tabler-photo' },
  { label: 'Off', value: 'off', icon: 'i-tabler-eye-off' }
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
const overrideCount = computed(() => Object.keys(themeOverrides.value).length)

const showPolishSection = computed(
  () =>
    vis('appearance.polish.depth') ||
    vis('appearance.polish.sheen') ||
    vis('appearance.polish.glass') ||
    vis('appearance.polish.glassCanvas') ||
    vis('appearance.polish.glassCanvasOpacity')
)
const showDisplaySection = computed(
  () =>
    vis('appearance.panelSpacing') ||
    vis('appearance.hubBackdrop') ||
    vis('appearance.uiScale') ||
    vis('appearance.reduceMotion')
)

const reduceMotion = settingModel('appearance.reduceMotion')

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

// Panel spacing writes `theme.overrides['shape.panelGap']`, so it has no settings key or
// experience-mode tier and shows in every mode. It reads the painted gap, so a custom value from
// the token editor shows as Custom rather than as the nearest preset.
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
