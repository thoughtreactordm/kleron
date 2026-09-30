<template>
  <div class="space-y-2">
    <!--
      `indicator="hidden"` only visually hides the radio — its `container` keeps
      its height and the wrapper centres its text — so both are reset here to
      leave a single left-aligned row per tile.

      The column count is fixed rather than auto-fill: the settings row sizes
      this control to its content, and auto-fill inside a shrink-to-fit box
      reflows every time that content changes width.
    -->
    <URadioGroup
      v-model="themeName"
      :items="items"
      variant="card"
      size="sm"
      orientation="horizontal"
      indicator="hidden"
      :ui="{
        fieldset: 'grid grid-cols-2 sm:grid-cols-3 gap-2',
        item: 'items-center p-2 cursor-pointer hover:bg-elevated/50 has-data-[state=checked]:bg-elevated/50',
        container: 'sr-only',
        wrapper: 'min-w-0 text-start',
        label: 'cursor-pointer'
      }"
    >
      <template #label="{ item }">
        <span class="flex items-center gap-2.5">
          <span
            class="flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 ring ring-default"
            :style="{ backgroundColor: swatches[item.value]?.surface }"
          >
            <span
              v-for="(color, index) in swatches[item.value]?.accents ?? []"
              :key="index"
              class="size-2.5 rounded-full"
              :style="{ backgroundColor: color }"
            />
          </span>
          <span class="type-item-title truncate text-highlighted">{{ item.label }}</span>
        </span>
      </template>
    </URadioGroup>

    <!-- `w-0 min-w-full`: wraps to the tiles' width instead of setting it. -->
    <p
      v-if="selected"
      class="type-supporting w-0 min-w-full text-start text-muted"
    >
      {{ selected.description }}
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * The built-in themes as slim selectable tiles, each previewed in the mode and
 * dark surface currently showing. Swatch colours are read from each theme's own
 * resolved tokens at runtime — never from a palette class — so the preview is
 * exactly what selecting it will paint.
 */
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { BUILT_IN_THEMES, findTheme, selectTheme } from '@shared/theme'

const settingsStore = useSettingsStore()

const themeName = computed({
  get: () => settingsStore.get('theme.name'),
  set: (v: string) => settingsStore.set('theme.name', v)
})

/* No `description` here — one line under the grid says it for the selected theme. */
const items = BUILT_IN_THEMES.map((theme) => ({ value: theme.id, label: theme.label }))

const selected = computed(() => findTheme(themeName.value))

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
