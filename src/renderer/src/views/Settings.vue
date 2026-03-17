<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Header -->
    <div class="flex items-center justify-between border-b border-default px-4 py-2 shrink-0">
      <p class="text-sm font-medium">Settings</p>
      <UButton
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        color="neutral"
        title="Close"
        @click="router.back()"
      />
    </div>

    <!-- Sidebar + content -->
    <div class="flex flex-1 min-h-0">
      <!-- Sidebar nav -->
      <div class="w-56 border-r border-default shrink-0 p-3">
        <UNavigationMenu
          :items="navItems"
          orientation="vertical"
          color="neutral"
          variant="pill"
          class="w-full"
        />
      </div>

      <!-- Content area -->
      <div class="flex-1 p-8 overflow-auto">
        <h2 class="text-lg font-semibold mb-1">{{ currentSection?.label }}</h2>
        <p class="text-sm text-muted mb-6">{{ currentSection?.description }}</p>

        <!-- Startup section -->
        <div v-if="activeSection === 'startup'" class="space-y-6">
          <UFormField label="Reopen last project on startup" :description="reopenDescription">
            <USwitch v-model="reopenLastProject" />
          </UFormField>
        </div>

        <!-- General section -->
        <div v-else-if="activeSection === 'general'" class="space-y-6">
          <UFormField
            label="Skip delete confirmation"
            description="When enabled, files are deleted immediately without a confirmation dialog."
          >
            <USwitch v-model="skipDeleteConfirm" />
          </UFormField>
        </div>

        <!-- Editor section -->
        <div v-else-if="activeSection === 'editor'" class="space-y-6">
          <UFormField label="Font Family" description="Font stack used in the code editor.">
            <UInput v-model="fontFamily" class="w-full font-mono" />
          </UFormField>

          <UFormField label="Font Size" description="Editor font size in pixels (8–32).">
            <UInput
              v-model.number="fontSize"
              type="number"
              :min="8"
              :max="32"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField label="Color Theme" description="Monaco editor color theme.">
            <USelect v-model="theme" :items="MONACO_THEMES" value-key="value" class="w-48" />
          </UFormField>
        </div>

        <!-- Appearance section -->
        <div v-else-if="activeSection === 'appearance'" class="space-y-6">
          <div>
            <p class="text-sm font-medium text-default mb-2">Primary Color</p>
            <p class="text-xs text-muted mb-2">
              Accent color for buttons, active states, and links.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in PRIMARY_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  PRIMARY_SWATCH_CLASSES[c],
                  primaryColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="primaryColor = c"
              >
                <UIcon
                  v-if="primaryColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
          </div>

          <div>
            <p class="text-sm font-medium text-default mb-2">Secondary Color</p>
            <p class="text-xs text-muted mb-2">
              Alternative accent for secondary actions and badges.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in PRIMARY_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  PRIMARY_SWATCH_CLASSES[c],
                  secondaryColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="secondaryColor = c"
              >
                <UIcon
                  v-if="secondaryColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
          </div>

          <div>
            <p class="text-sm font-medium text-default mb-2">Neutral Color</p>
            <p class="text-xs text-muted mb-2">Base color for backgrounds, text, and borders.</p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in NEUTRAL_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  NEUTRAL_SWATCH_CLASSES[c],
                  neutralColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="neutralColor = c"
              >
                <UIcon
                  v-if="neutralColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
          </div>

          <UFormField
            label="Match UI"
            description="Auto-derive Monaco editor colors from the active UI palette. When off, uses the Editor color theme."
          >
            <USwitch v-model="editorMatchUI" />
          </UFormField>

          <UFormField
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

          <UFormField label="UI Scale" description="Zoom level for the interface.">
            <USelect v-model="uiScale" :items="UI_SCALE_ITEMS" value-key="value" class="w-48" />
          </UFormField>

          <UFormField label="UI Radius" :description="`Base border radius: ${uiRadius} rem`">
            <USlider v-model="uiRadius" :min="0" :max="1" :step="0.125" tooltip />
          </UFormField>
        </div>

        <!-- Placeholder for other sections -->
        <div v-else class="rounded-lg border border-default p-6 text-sm text-muted text-center">
          <UIcon name="i-lucide-construction" class="size-6 mx-auto mb-2" />
          {{ currentSection?.label }} settings coming in a future update.
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { useRouter } from 'vue-router'
import { useSettingsStore } from '@renderer/stores/settings'
import { MONACO_THEMES } from '@renderer/monaco'
import type { TailwindColor, TailwindNeutral } from '@shared/settings/schema'

const router = useRouter()

// Swatch Tailwind classes (full strings required for Tailwind purge)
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
  rose: 'bg-rose-500'
}

const NEUTRAL_SWATCH_CLASSES: Record<TailwindNeutral, string> = {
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

const UI_SCALE_ITEMS = [
  { label: '80%', value: 0.8 },
  { label: '90%', value: 0.9 },
  { label: '100%', value: 1.0 },
  { label: '110%', value: 1.1 },
  { label: '120%', value: 1.2 }
]

const settingsStore = useSettingsStore()

const reopenLastProject = computed({
  get: () => settingsStore.get('startup.reopenLastProject'),
  set: (v: boolean) => settingsStore.set('startup.reopenLastProject', v)
})

const skipDeleteConfirm = computed({
  get: () => settingsStore.get('general.skipDeleteConfirm'),
  set: (v: boolean) => settingsStore.set('general.skipDeleteConfirm', v)
})

const fontFamily = computed({
  get: () => settingsStore.get('editor.fontFamily'),
  set: (v: string) => settingsStore.set('editor.fontFamily', v)
})

const fontSize = computed({
  get: () => settingsStore.get('editor.fontSize'),
  set: (v: number) => settingsStore.set('editor.fontSize', v)
})

const theme = computed({
  get: () => settingsStore.get('editor.theme'),
  set: (v: string) => settingsStore.set('editor.theme', v)
})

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

const editorMatchUI = computed({
  get: () => settingsStore.get('appearance.editorMatchUI'),
  set: (v: boolean) => settingsStore.set('appearance.editorMatchUI', v)
})

const terminalAnsiPalette = computed({
  get: () => settingsStore.get('appearance.terminalAnsiPalette'),
  set: (v: string) => settingsStore.set('appearance.terminalAnsiPalette', v)
})

const uiScale = computed({
  get: () => settingsStore.get('appearance.uiScale'),
  set: (v: number) => settingsStore.set('appearance.uiScale', v)
})

const uiRadius = computed({
  get: () => settingsStore.get('appearance.uiRadius'),
  set: (v: number) => settingsStore.set('appearance.uiRadius', v)
})

const reopenDescription =
  'When enabled, the last opened project reopens automatically on app launch.'

const sections = [
  {
    id: 'startup',
    label: 'Startup',
    icon: 'i-lucide-rocket',
    description: 'App launch behavior and welcome screen.'
  },
  {
    id: 'general',
    label: 'General',
    icon: 'i-lucide-sliders-horizontal',
    description: 'App-wide preferences and defaults.'
  },
  {
    id: 'editor',
    label: 'Editor',
    icon: 'i-lucide-code-2',
    description: 'Monaco editor font, size, and color theme.'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'i-lucide-palette',
    description: 'Theme colors, font size, and UI density.'
  },
  {
    id: 'agents',
    label: 'Agents',
    icon: 'i-lucide-bot',
    description: 'Configure Claude, Cursor Composer, and other agents.'
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: 'i-lucide-plug',
    description: 'Manage MCP servers and tool access.'
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: 'i-lucide-keyboard',
    description: 'View and customize keyboard bindings.'
  }
]

const activeSection = ref('startup')
const currentSection = computed(() => sections.find((s) => s.id === activeSection.value))

const navItems = computed<NavigationMenuItem[]>(() =>
  sections.map((s) => ({
    label: s.label,
    icon: s.icon,
    value: s.id,
    active: activeSection.value === s.id,
    onSelect: () => {
      activeSection.value = s.id
    }
  }))
)
</script>
