<template>
  <div class="space-y-2">
    <!--
      One swatch chip per theme, the name only on hover and under the row for
      the selected one. `indicator="hidden"` only visually hides the radio, so
      its `container` is reset too; the selection and focus rings sit on the
      item so they wrap the chip with a gap.
    -->
    <URadioGroup
      v-model="themeName"
      :items="items"
      variant="list"
      orientation="horizontal"
      indicator="hidden"
      :ui="{
        fieldset: 'gap-1.5',
        item: 'rounded-lg p-0.5 ring-2 ring-transparent transition-shadow hover:ring-accented has-data-[state=checked]:ring-primary has-focus-visible:outline-1 has-focus-visible:-outline-offset-1 has-focus-visible:outline-primary',
        container: 'sr-only',
        label: 'cursor-pointer'
      }"
    >
      <template #label="{ item }">
        <UTooltip :text="item.label">
          <span
            class="fx-raised flex size-9 items-center justify-center gap-0.5 rounded-md ring ring-default"
            :style="{ backgroundColor: swatches[item.value]?.surface }"
          >
            <span
              v-for="(color, index) in swatches[item.value]?.accents ?? []"
              :key="index"
              class="size-2 rounded-full"
              :style="{ backgroundColor: color }"
            />
            <span class="sr-only">{{ item.label }}</span>
          </span>
        </UTooltip>
      </template>
    </URadioGroup>

    <!-- `w-0 min-w-full`: wraps to the chips' width instead of setting it. -->
    <p
      v-if="customThemesStore.activeTheme"
      class="type-supporting w-0 min-w-full text-start text-muted"
    >
      Using custom theme
      <span class="text-highlighted">{{ customThemesStore.activeTheme.name }}</span>
      · Based on {{ activeBaseLabel }}
    </p>
    <p
      v-else-if="selected"
      class="type-supporting w-0 min-w-full text-start text-muted"
    >
      <span class="text-highlighted">{{ selected.label }}</span>
      · {{ selected.description }}
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * The built-in themes as swatch chips, each previewed in the mode and
 * dark surface currently showing. Swatch colours are read from each theme's own
 * resolved tokens at runtime — never from a palette class — so the preview is
 * exactly what selecting it will paint.
 */
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { BUILT_IN_THEMES, findTheme, selectTheme } from '@shared/theme'

const settingsStore = useSettingsStore()
const customThemesStore = useCustomThemesStore()

const themeName = computed({
  get: () => (customThemesStore.activeCustomId ? '' : settingsStore.get('theme.name')),
  set: (v: string) => {
    void customThemesStore.selectBuiltInTheme(v)
  }
})

/* No `description` here — one line under the grid says it for the selected theme. */
const items = BUILT_IN_THEMES.map((theme) => ({ value: theme.id, label: theme.label }))

const selected = computed(() => findTheme(themeName.value))
const activeBaseLabel = computed(() => {
  const baseId = customThemesStore.activeTheme?.baseTheme ?? settingsStore.get('theme.name')
  return findTheme(baseId)?.label ?? baseId
})

const swatches = computed(() => {
  const darkSurface = settingsStore.get('theme.darkSurface')
  return Object.fromEntries(
    BUILT_IN_THEMES.map((theme) => {
      const { tokens } = selectTheme({
        themeId: theme.id,
        mode: resolvedColorMode.value,
        darkSurface
      }).resolved
      return [
        theme.id,
        {
          surface: tokens.get('surface.base'),
          accents: [
            tokens.get('accent.primary'),
            tokens.get('accent.secondary'),
            tokens.get('text.muted')
          ]
        }
      ]
    })
  )
})
</script>
