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

    <!-- Theme colors -->
    <div class="space-y-4">
      <div
        v-for="row in COLOR_ROWS"
        :key="row.key"
      >
        <p class="type-item-title text-default mb-1">{{ row.label }} color</p>
        <p class="text-xs text-muted mb-2">{{ row.desc }}</p>
        <div class="flex flex-wrap gap-1.5">
          <UTooltip
            v-for="c in COLORS"
            :key="c"
            :text="c"
          >
            <button
              type="button"
              :class="[
                'size-7 rounded-md ring-2 transition-colors',
                SWATCH_CLASSES[c],
                colorOf(row.key) === c
                  ? 'ring-primary ring-offset-2 ring-offset-default'
                  : 'ring-transparent hover:ring-default'
              ]"
              @click="setColor(row.key, c)"
            >
              <UIcon
                v-if="colorOf(row.key) === c"
                name="i-lucide-check"
                class="size-4 text-white drop-shadow-md mx-auto block"
              />
            </button>
          </UTooltip>
        </div>
      </div>
    </div>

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
import type { ColorModePreference, TailwindColor } from '@shared/settings/schema'

const settingsStore = useSettingsStore()

const COLOR_MODE_ITEMS = [
  { label: 'System', value: 'system', icon: 'i-lucide-monitor' },
  { label: 'Light', value: 'light', icon: 'i-lucide-sun' },
  { label: 'Dark', value: 'dark', icon: 'i-lucide-moon' }
]

const colorMode = computed({
  get: () => settingsStore.get('appearance.colorMode'),
  set: (v: ColorModePreference) => void settingsStore.set('appearance.colorMode', v)
})

// ── Theme colors ─────────────────────────────────────────────────────────
// Mirrors SettingsAppearance.vue's swatch lookup; one map drives all three rows.
const SWATCH_CLASSES: Record<TailwindColor, string> = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  lime: 'bg-lime-500',
  green: 'bg-green-500',
  emerald: 'bg-emerald-500',
  teal: 'bg-teal-500',
  cyan: 'bg-cyan-500',
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  violet: 'bg-violet-500',
  purple: 'bg-purple-500',
  fuchsia: 'bg-fuchsia-500',
  pink: 'bg-pink-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
  gray: 'bg-gray-500',
  zinc: 'bg-zinc-500',
  neutral: 'bg-neutral-500',
  stone: 'bg-stone-500',
  mist: 'bg-mist-500',
  mauve: 'bg-mauve-500',
  taupe: 'bg-taupe-500',
  olive: 'bg-olive-500'
}

const COLORS = Object.keys(SWATCH_CLASSES) as TailwindColor[]

type ColorKey = 'appearance.primaryColor' | 'appearance.secondaryColor' | 'appearance.neutralColor'

const COLOR_ROWS: { key: ColorKey; label: string; desc: string }[] = [
  { key: 'appearance.primaryColor', label: 'Primary', desc: 'Buttons, active states, and links.' },
  {
    key: 'appearance.secondaryColor',
    label: 'Secondary',
    desc: 'Alternative accent for secondary actions and badges.'
  },
  { key: 'appearance.neutralColor', label: 'Neutral', desc: 'Backgrounds, text, and borders.' }
]

const colorOf = (key: ColorKey): TailwindColor => settingsStore.get(key)
const setColor = (key: ColorKey, c: TailwindColor): void => void settingsStore.set(key, c)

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
