<template>
  <div class="space-y-6">
    <p class="text-sm text-muted">
      A few quick comfort settings — all optional, and changeable anytime in Settings.
    </p>

    <!-- Color mode -->
    <UFormField
      label="Color mode"
      description="Light, dark, or follow the operating system. Changeable anytime in Settings."
    >
      <USelect
        v-model="colorMode"
        :items="COLOR_MODE_ITEMS"
        value-key="value"
        class="w-48"
      />
    </UFormField>

    <!-- Theme -->
    <UFormField
      label="Theme"
      description="Colors the app, plus the editor and terminal background. Every token is customizable in Settings."
    >
      <ThemePicker />
    </UFormField>

    <USeparator />

    <!-- Editor comfort -->
    <div class="space-y-5">
      <UFormField
        label="Editor font size"
        :description="`${fontSize} px`"
      >
        <USlider
          v-model="fontSize"
          :min="12"
          :max="20"
          :step="1"
          tooltip
        />
      </UFormField>

      <UFormField
        label="Line numbers"
        description="Show the line-number gutter in the code editor."
      >
        <USwitch v-model="lineNumbers" />
      </UFormField>

      <UFormField
        label="Indentation guides"
        description="Show the vertical guide lines that mark each indent level."
      >
        <USwitch v-model="indentationGuides" />
      </UFormField>

      <UFormField
        label="Word wrap"
        description="Wrap long lines instead of scrolling horizontally."
      >
        <USwitch v-model="wordWrap" />
      </UFormField>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ColorModePreference } from '@shared/settings/schema'
import ThemePicker from '@renderer/components/settings/theme/ThemePicker.vue'

const settingsStore = useSettingsStore()

const COLOR_MODE_ITEMS = [
  { label: 'System', value: 'system', icon: 'i-tabler-device-desktop' },
  { label: 'Light', value: 'light', icon: 'i-tabler-sun' },
  { label: 'Dark', value: 'dark', icon: 'i-tabler-moon' }
]

const colorMode = computed({
  get: () => settingsStore.get('appearance.colorMode'),
  set: (v: ColorModePreference) => void settingsStore.set('appearance.colorMode', v)
})

// ── Editor comfort ───────────────────────────────────────────────────────
// lineNumbers/wordWrap are enums in the schema; expose them as on/off switches.
const fontSize = computed({
  get: () => settingsStore.get('editor.fontSize'),
  set: (v: number | number[]) => settingsStore.set('editor.fontSize', Array.isArray(v) ? v[0] : v)
})

const lineNumbers = computed({
  get: () => settingsStore.get('editor.lineNumbers') !== 'off',
  set: (v: boolean) => settingsStore.set('editor.lineNumbers', v ? 'on' : 'off')
})

const indentationGuides = computed({
  get: () => settingsStore.get('editor.guides.indentation'),
  set: (v: boolean) => settingsStore.set('editor.guides.indentation', v)
})

const wordWrap = computed({
  get: () => settingsStore.get('editor.wordWrap') !== 'off',
  set: (v: boolean) => settingsStore.set('editor.wordWrap', v ? 'on' : 'off')
})
</script>
