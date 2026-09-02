<template>
  <SettingsSection
    label="Appearance"
    description="Theme colors, font size, and UI density."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('appearance.colorMode')"
        label="Color Mode"
        description="Light, dark, or follow the operating system. Dim and OLED apply in dark only."
      >
        <USelect
          v-model="colorMode"
          :items="COLOR_MODE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiFont')"
        label="UI Font"
        description="Override the default UI font (Nunito Sans) with a system font. Leave blank for the default."
      >
        <UInput
          v-model="uiFont"
          placeholder="e.g. Inter, Segoe UI"
          class="w-full"
        />
      </UFormField>

      <div v-show="vis('appearance.primaryColor')">
        <p class="type-item-title text-default mb-2">Primary Color</p>
        <p class="text-xs text-muted mb-2">Accent color for buttons, active states, and links.</p>
        <div class="flex flex-wrap gap-2">
          <UTooltip
            v-for="c in PRIMARY_COLORS"
            :key="c"
            :text="c"
          >
            <button
              type="button"
              :class="[
                'size-8 rounded-md ring-2 transition-colors',
                PRIMARY_SWATCH_CLASSES[c],
                primaryColor === c
                  ? 'ring-primary ring-offset-2 ring-offset-default'
                  : 'ring-transparent hover:ring-default'
              ]"
              @click="primaryColor = c"
            >
              <UIcon
                v-if="primaryColor === c"
                name="i-lucide-check"
                class="size-4 text-white drop-shadow-md mx-auto block"
              />
            </button>
          </UTooltip>
        </div>
        <p
          v-if="primaryMatchesNeutral"
          class="text-xs text-warning mt-2"
        >
          Primary color matches your neutral color — accents may be hard to distinguish.
        </p>
      </div>

      <div v-show="vis('appearance.secondaryColor')">
        <p class="type-item-title text-default mb-2">Secondary Color</p>
        <p class="text-xs text-muted mb-2">Alternative accent for secondary actions and badges.</p>
        <div class="flex flex-wrap gap-2">
          <UTooltip
            v-for="c in PRIMARY_COLORS"
            :key="c"
            :text="c"
          >
            <button
              type="button"
              :class="[
                'size-8 rounded-md ring-2 transition-colors',
                PRIMARY_SWATCH_CLASSES[c],
                secondaryColor === c
                  ? 'ring-primary ring-offset-2 ring-offset-default'
                  : 'ring-transparent hover:ring-default'
              ]"
              @click="secondaryColor = c"
            >
              <UIcon
                v-if="secondaryColor === c"
                name="i-lucide-check"
                class="size-4 text-white drop-shadow-md mx-auto block"
              />
            </button>
          </UTooltip>
        </div>
        <p
          v-if="secondaryMatchesNeutral"
          class="text-xs text-warning mt-2"
        >
          Secondary color matches your neutral color — accents may be hard to distinguish.
        </p>
      </div>

      <div v-show="vis('appearance.neutralColor')">
        <p class="type-item-title text-default mb-2">Neutral Color</p>
        <p class="text-xs text-muted mb-2">Base color for backgrounds, text, and borders.</p>
        <div class="flex flex-wrap gap-2">
          <UTooltip
            v-for="c in NEUTRAL_COLORS"
            :key="c"
            :text="c"
          >
            <button
              type="button"
              :class="[
                'size-8 rounded-md ring-2 transition-colors',
                NEUTRAL_SWATCH_CLASSES[c],
                neutralColor === c
                  ? 'ring-primary ring-offset-2 ring-offset-default'
                  : 'ring-transparent hover:ring-default'
              ]"
              @click="neutralColor = c"
            >
              <UIcon
                v-if="neutralColor === c"
                name="i-lucide-check"
                class="size-4 text-white drop-shadow-md mx-auto block"
              />
            </button>
          </UTooltip>
        </div>
      </div>

      <UFormField
        v-show="vis('appearance.oledMode')"
        label="OLED Mode"
        :description="oledDescription"
      >
        <USwitch
          v-model="oledMode"
          :disabled="isLightAppearance || dimMode"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.dimMode')"
        label="Dim Mode"
        :description="dimDescription"
      >
        <USwitch
          v-model="dimMode"
          :disabled="isLightAppearance"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.terminalAnsiPalette')"
        label="Terminal ANSI Palette"
        description="Curated 16-color palette for terminal output."
      >
        <USelect
          v-model="terminalAnsiPalette"
          :items="ANSI_PALETTE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiScale')"
        label="UI Scale"
        description="Zoom level for the interface."
      >
        <USelect
          v-model="uiScale"
          :items="UI_SCALE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiFontScale')"
        label="UI Font Size"
        description="Scale multiplier for all text sizes in the interface."
      >
        <USelect
          v-model="uiFontScale"
          :items="UI_FONT_SCALE_ITEMS"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('appearance.uiRadius')"
        label="UI Radius"
        :description="`Base border radius: ${uiRadius} rem`"
      >
        <USlider
          v-model="uiRadius"
          :min="0"
          :max="1"
          :step="0.125"
          tooltip
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ColorModePreference, TailwindColor, TailwindNeutral } from '@shared/settings/schema'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const isLightAppearance = computed(() => resolvedColorMode.value === 'light')

const oledDescription = computed(() => {
  if (isLightAppearance.value) return 'OLED Mode is a dark-mode refinement and is off while light.'
  if (dimMode.value) return 'OLED Mode is disabled while Dim Mode is active.'
  return 'Use true-black backgrounds for OLED displays. Deepens backgrounds while preserving your selected theme colors.'
})

const dimDescription = computed(() =>
  isLightAppearance.value
    ? 'Dim Mode is a dark-mode refinement and is off while light.'
    : 'Deepen all neutral backgrounds one shade. Preserves theme colors but renders them at darker values. Overrides OLED Mode while active.'
)

const colorMode = computed({
  get: () => settingsStore.get('appearance.colorMode'),
  set: (v: ColorModePreference) => settingsStore.set('appearance.colorMode', v)
})

const PRIMARY_SWATCH_CLASSES: Record<TailwindColor, string> = {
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

const NEUTRAL_SWATCH_CLASSES: Record<TailwindNeutral, string> = {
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

const PRIMARY_COLORS = Object.keys(PRIMARY_SWATCH_CLASSES) as TailwindColor[]
const NEUTRAL_COLORS = Object.keys(NEUTRAL_SWATCH_CLASSES) as TailwindNeutral[]

const ANSI_PALETTE_ITEMS = [
  { label: 'Default', value: 'default' },
  { label: 'Solarized', value: 'solarized' },
  { label: 'One Dark', value: 'oneDark' },
  { label: 'Dracula', value: 'dracula' }
]

const COLOR_MODE_ITEMS = [
  { label: 'System', value: 'system', icon: 'i-lucide-monitor' },
  { label: 'Light', value: 'light', icon: 'i-lucide-sun' },
  { label: 'Dark', value: 'dark', icon: 'i-lucide-moon' }
]

const UI_SCALE_ITEMS = [
  { label: '80%', value: 0.8 },
  { label: '90%', value: 0.9 },
  { label: '100%', value: 1.0 },
  { label: '110%', value: 1.1 },
  { label: '120%', value: 1.2 }
]

const UI_FONT_SCALE_ITEMS = [
  { label: 'Default (1x)', value: 1 },
  { label: '1.1x', value: 1.1 },
  { label: '1.15x', value: 1.15 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '2x', value: 2 },
  { label: '3x', value: 3 },
  { label: '4x', value: 4 }
]

const primaryColor = computed({
  get: () => settingsStore.get('appearance.primaryColor'),
  set: (v: TailwindColor) => settingsStore.set('appearance.primaryColor', v)
})

const secondaryColor = computed({
  get: () => settingsStore.get('appearance.secondaryColor'),
  set: (v: TailwindColor) => settingsStore.set('appearance.secondaryColor', v)
})

const neutralColor = computed({
  get: () => settingsStore.get('appearance.neutralColor'),
  set: (v: TailwindNeutral) => settingsStore.set('appearance.neutralColor', v)
})

const primaryMatchesNeutral = computed(() => primaryColor.value === neutralColor.value)
const secondaryMatchesNeutral = computed(() => secondaryColor.value === neutralColor.value)

const uiFont = computed({
  get: () => settingsStore.get('appearance.uiFont'),
  set: (v: string) => settingsStore.set('appearance.uiFont', v)
})

const oledMode = computed({
  get: () => settingsStore.get('appearance.oledMode'),
  set: (v: boolean) => settingsStore.set('appearance.oledMode', v)
})

const dimMode = computed({
  get: () => settingsStore.get('appearance.dimMode'),
  set: (v: boolean) => settingsStore.set('appearance.dimMode', v)
})

const terminalAnsiPalette = computed({
  get: () => settingsStore.get('appearance.terminalAnsiPalette'),
  set: (v: string) => settingsStore.set('appearance.terminalAnsiPalette', v)
})

const uiScale = computed({
  get: () => settingsStore.get('appearance.uiScale'),
  set: (v: number) => settingsStore.set('appearance.uiScale', v)
})

const uiFontScale = computed({
  get: () => settingsStore.get('appearance.uiFontScale'),
  set: (v: number) => settingsStore.set('appearance.uiFontScale', v)
})

const uiRadius = computed({
  get: () => settingsStore.get('appearance.uiRadius'),
  set: (v: number | number[]) =>
    settingsStore.set('appearance.uiRadius', Array.isArray(v) ? v[0] : v)
})
</script>
