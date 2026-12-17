<template>
  <div class="flex min-h-screen flex-col gap-4 p-4">
    <!-- Top control bar -->
    <header
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-default bg-default px-4 py-3"
    >
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h1 class="type-item-title text-highlighted">
            Spaces Side Rail — Interactive Comparison
          </h1>
          <UBadge
            label="WS60-3"
            color="primary"
            variant="subtle"
            size="sm"
          />
        </div>
        <p class="type-supporting text-muted">
          Comparing 52px baseline (WS60-2 crisp 30px circular badge) vs 64px (44px portrait / 40px
          badge) vs 72px (48px portrait + scaled SpaceTile) next to Dockview's 38px left edge rail.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <!-- Chip state preset (Option 3 inspection) -->
        <div class="flex items-center gap-1 rounded-lg border border-default bg-elevated/60 p-0.5">
          <UButton
            v-for="preset in CHIP_PRESETS"
            :key="preset.id"
            :label="preset.label"
            size="xs"
            :color="chipPreset === preset.id ? 'primary' : 'neutral'"
            :variant="chipPreset === preset.id ? 'soft' : 'ghost'"
            @click="chipPreset = preset.id"
          />
        </div>

        <!-- Logo size comparison inside fixed 35.2px TopMenu height -->
        <div class="flex items-center gap-1 rounded-lg border border-default bg-elevated/60 p-0.5">
          <span class="px-1.5 text-xs text-muted">Logo</span>
          <UButton
            v-for="sz in LOGO_SIZES"
            :key="sz"
            :label="`${sz}px`"
            size="xs"
            :color="logoSize === sz ? 'primary' : 'neutral'"
            :variant="logoSize === sz ? 'soft' : 'ghost'"
            @click="logoSize = sz"
          />
        </div>

        <UButton
          :label="logoDrop ? 'Logo: origin-top scale (32→24px)' : 'Logo: static'"
          icon="i-lucide-arrow-down-to-line"
          size="xs"
          :color="logoDrop ? 'primary' : 'neutral'"
          :variant="logoDrop ? 'soft' : 'outline'"
          @click="logoDrop = !logoDrop"
        />

        <UButton
          :label="logoSlideOnHide ? 'Hide: slide left to x=26' : 'Hide: stay centered'"
          icon="i-lucide-arrow-left-to-line"
          size="xs"
          :color="logoSlideOnHide ? 'primary' : 'neutral'"
          :variant="logoSlideOnHide ? 'soft' : 'outline'"
          @click="logoSlideOnHide = !logoSlideOnHide"
        />

        <UButton
          :label="logoAlignment === 'aligned' ? 'Logo: aligned to rail' : 'Logo: current (x=26px)'"
          icon="i-lucide-align-horizontal-distribute-center"
          size="xs"
          :color="logoAlignment === 'aligned' ? 'primary' : 'neutral'"
          :variant="logoAlignment === 'aligned' ? 'soft' : 'outline'"
          @click="logoAlignment = logoAlignment === 'aligned' ? 'current' : 'aligned'"
        />

        <UButton
          :label="showDockviewRail ? 'Dockview rail: 38px' : 'Dockview rail: off'"
          icon="i-lucide-panel-left"
          size="xs"
          :color="showDockviewRail ? 'primary' : 'neutral'"
          :variant="showDockviewRail ? 'soft' : 'outline'"
          @click="showDockviewRail = !showDockviewRail"
        />

        <UButton
          label="Peek geometry"
          icon="i-lucide-message-square-more"
          size="xs"
          :color="previewPeek ? 'primary' : 'neutral'"
          :variant="previewPeek ? 'soft' : 'outline'"
          @click="previewPeek = !previewPeek"
        />

        <UButton
          label="Guides"
          icon="i-lucide-ruler"
          size="xs"
          :color="showGuides ? 'primary' : 'neutral'"
          :variant="showGuides ? 'soft' : 'outline'"
          @click="showGuides = !showGuides"
        />

        <UButton
          :label="mode === 'dark' ? 'Dark' : 'Light'"
          :icon="mode === 'dark' ? 'i-lucide-moon' : 'i-lucide-sun'"
          size="xs"
          color="neutral"
          variant="outline"
          @click="toggleTheme"
        />
      </div>
    </header>

    <!-- 4-way side-by-side comparison grid -->
    <main class="grid flex-1 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <RailColumn
        v-for="variant in RAIL_VARIANTS"
        :key="variant.id"
        :variant="variant"
        :show-dockview-rail="showDockviewRail"
        :show-guides="showGuides"
        :chip-preset="chipPreset"
        :preview-peek="previewPeek"
        :logo-alignment="logoAlignment"
        :logo-size="logoSize"
        :logo-drop="logoDrop"
        :logo-slide-on-hide="logoSlideOnHide"
      />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { applyTheme } from '@renderer/theme/applyTheme'
import { DEFAULT_THEME_ID, selectTheme } from '@shared/theme'
import RailColumn from './RailColumn.vue'
import { RAIL_VARIANTS } from './fixtures'

const CHIP_PRESETS = [
  { id: 'mixed', label: 'Mixed states' },
  { id: 'working', label: 'All working' },
  { id: 'needs-you', label: 'All needs-you' },
  { id: 'idle', label: 'All idle' }
] as const

const LOGO_SIZES = [24, 28, 30, 32] as const

const mode = ref<'dark' | 'light'>(
  document.documentElement.classList.contains('light') ? 'light' : 'dark'
)
const showDockviewRail = ref(true)
const showGuides = ref(true)
const previewPeek = ref(false)
const chipPreset = ref<'mixed' | 'working' | 'needs-you' | 'idle'>('mixed')
const logoAlignment = ref<'aligned' | 'current'>('aligned')
const logoSize = ref<number>(32)
const logoDrop = ref(true)
const logoSlideOnHide = ref(true)

function toggleTheme(): void {
  const next = mode.value === 'dark' ? 'light' : 'dark'
  document.documentElement.classList.remove(mode.value)
  document.documentElement.classList.add(next)
  applyTheme(selectTheme({ themeId: DEFAULT_THEME_ID, mode: next }))
  mode.value = next
}
</script>
