<template>
  <div
    class="space-y-4"
    data-theme-gallery
  >
    <UAlert
      v-if="store.hasLegacyTweaks"
      color="primary"
      variant="subtle"
      icon="i-tabler-sparkles"
      title="Unsaved theme tweaks"
      description="Your token overrides are active. Save them as a portable theme file you can switch between or share."
      :actions="[
        {
          label: 'Save current tweaks as theme',
          icon: 'i-tabler-device-floppy',
          color: 'primary',
          variant: 'solid',
          onClick: () => emit('saveLegacy')
        }
      ]"
    />

    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 space-y-0.5">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="type-section-label text-highlighted">Themes</h3>
          <UBadge
            v-if="store.activeTheme && store.isDirty"
            label="Modified"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-tabler-circle-dot"
            data-theme-dirty
          />
          <UBadge
            v-else-if="store.hasLegacyTweaks"
            label="Unsaved tweaks"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-tabler-circle-dot"
            data-theme-dirty
          />
        </div>
        <p class="type-micro text-muted">
          {{ activeDescription }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          icon="i-tabler-upload"
          label="Import…"
          @click="onImport"
        />
        <UButton
          color="primary"
          variant="soft"
          size="xs"
          icon="i-tabler-adjustments-horizontal"
          trailing-icon="i-tabler-chevron-right"
          :label="customizeLabel"
          data-open-theme-editor
          @click="emit('customize')"
        />
      </div>
    </div>

    <div
      v-for="section in cardSections"
      :key="section.id"
      class="space-y-2"
    >
      <p
        v-if="section.heading"
        class="type-micro font-medium text-muted"
      >
        {{ section.heading }}
      </p>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        <button
          v-for="theme in section.cards"
          :key="theme.key"
          type="button"
          class="group overflow-hidden rounded-lg border text-left transition-all focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
          :class="
            theme.active
              ? 'border-primary bg-elevated/40 ring-2 ring-primary/30'
              : 'border-default bg-default hover:border-accented'
          "
          :aria-pressed="theme.active"
          :data-theme-card="theme.key"
          @click="theme.select()"
        >
          <!-- Mini 2-pane window preview -->
          <div
            class="flex h-16 flex-col overflow-hidden border-b p-1.5"
            :style="{
              backgroundColor: theme.preview.canvas,
              borderColor: theme.preview.border
            }"
            aria-hidden="true"
          >
            <!-- Titlebar -->
            <div class="mb-1 flex items-center justify-between gap-1 px-0.5">
              <div class="flex items-center gap-1">
                <span
                  class="size-1.5 rounded-full"
                  :style="{ backgroundColor: theme.preview.accentPrimary }"
                />
                <span
                  class="size-1.5 rounded-full"
                  :style="{ backgroundColor: theme.preview.textDimmed }"
                />
                <span
                  class="size-1.5 rounded-full"
                  :style="{ backgroundColor: theme.preview.textDimmed }"
                />
              </div>
              <span
                class="h-1.5 w-8 rounded-full"
                :style="{ backgroundColor: theme.preview.elevated }"
              />
            </div>

            <!-- 2-pane body -->
            <div class="flex min-h-0 flex-1 gap-1">
              <!-- Sidebar -->
              <div
                class="flex w-1/4 flex-col gap-1 rounded-sm p-1"
                :style="{ backgroundColor: theme.preview.muted }"
              >
                <span
                  class="h-1.5 w-full rounded-full"
                  :style="{ backgroundColor: theme.preview.accentPrimary }"
                />
                <span
                  class="h-1 w-4/5 rounded-full"
                  :style="{ backgroundColor: theme.preview.textDimmed }"
                />
                <span
                  class="h-1 w-3/5 rounded-full"
                  :style="{ backgroundColor: theme.preview.textDimmed }"
                />
              </div>

              <!-- Main panel -->
              <div
                class="flex flex-1 flex-col justify-between rounded-sm border p-1.5"
                :style="{
                  backgroundColor: theme.preview.surface,
                  borderColor: theme.preview.border
                }"
              >
                <div class="space-y-1">
                  <span
                    class="block h-1.5 w-3/5 rounded-full"
                    :style="{ backgroundColor: theme.preview.textHighlighted }"
                  />
                  <span
                    class="block h-1 w-4/5 rounded-full"
                    :style="{ backgroundColor: theme.preview.textMuted }"
                  />
                </div>
                <div class="flex items-center justify-between gap-1">
                  <span
                    class="h-2 w-6 rounded-sm"
                    :style="{ backgroundColor: theme.preview.accentPrimary }"
                  />
                  <div class="flex items-center gap-1">
                    <span
                      class="size-1.5 rounded-full"
                      :style="{ backgroundColor: theme.preview.accentSecondary }"
                    />
                    <span
                      class="size-1.5 rounded-full"
                      :style="{ backgroundColor: theme.preview.accentSuccess }"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Card footer -->
          <div class="flex items-center justify-between gap-1.5 px-2.5 py-1.5">
            <span class="truncate text-xs font-medium text-highlighted">{{ theme.label }}</span>
            <UIcon
              v-if="theme.active && theme.dirty"
              name="i-tabler-circle-dot"
              class="size-3.5 shrink-0 text-warning"
            />
            <UIcon
              v-else-if="theme.active"
              name="i-tabler-check"
              class="size-3.5 shrink-0 text-primary"
            />
          </div>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import {
  BUILT_IN_THEMES,
  DEFAULT_THEME_ID,
  findTheme,
  selectTheme,
  type DarkSurface,
  type ThemeOverrides
} from '@shared/theme'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'

interface ThemeMiniPreview {
  canvas: string | undefined
  surface: string | undefined
  muted: string | undefined
  elevated: string | undefined
  border: string | undefined
  textHighlighted: string | undefined
  textMuted: string | undefined
  textDimmed: string | undefined
  accentPrimary: string | undefined
  accentSecondary: string | undefined
  accentSuccess: string | undefined
}

const props = defineProps<{
  overrideCount: number
}>()

const emit = defineEmits<{
  customize: []
  saveLegacy: []
}>()

const store = useCustomThemesStore()
const settingsStore = useSettingsStore()

onMounted(() => {
  if (!store.loaded) {
    void store.hydrate()
  }
})

const customizeLabel = computed(() =>
  props.overrideCount > 0 ? `Customize (${props.overrideCount})` : 'Customize'
)

const activeDescription = computed(() => {
  if (store.activeTheme) {
    const baseLabel = findTheme(store.activeTheme.baseTheme)?.label ?? store.activeTheme.baseTheme
    const parts = [store.activeTheme.name, `Based on ${baseLabel}`]
    if (store.activeTheme.description) parts.push(store.activeTheme.description)
    return parts.join(' · ')
  }
  const builtIn = findTheme(settingsStore.get('theme.name'))
  return builtIn ? `${builtIn.label} · ${builtIn.description}` : 'Pick a visual theme below.'
})

function previewForTheme(
  themeId: string,
  darkSurface: DarkSurface,
  overrides?: ThemeOverrides
): ThemeMiniPreview {
  const { tokens } = selectTheme({
    themeId,
    mode: resolvedColorMode.value,
    darkSurface,
    overrides
  }).resolved
  return {
    canvas: tokens.get('surface.canvas'),
    surface: tokens.get('surface.base'),
    muted: tokens.get('surface.muted'),
    elevated: tokens.get('surface.elevated'),
    border: tokens.get('border.base'),
    textHighlighted: tokens.get('text.highlighted'),
    textMuted: tokens.get('text.muted'),
    textDimmed: tokens.get('text.dimmed'),
    accentPrimary: tokens.get('accent.primary'),
    accentSecondary: tokens.get('accent.secondary'),
    accentSuccess: tokens.get('accent.success')
  }
}

const cardSections = computed(() => {
  const darkSurface = settingsStore.get('theme.darkSurface')
  const activeName = settingsStore.get('theme.name')
  const hasCustom = store.activeCustomId !== null
  const builtIn = BUILT_IN_THEMES.map((theme) => ({
    key: `builtin:${theme.id}`,
    label: theme.label,
    active: !hasCustom && activeName === theme.id,
    dirty: store.hasLegacyTweaks,
    preview: previewForTheme(theme.id, darkSurface),
    select: () => selectBuiltIn(theme.id)
  }))
  const sections: Array<{
    id: string
    heading: string | null
    cards: typeof builtIn
  }> = [{ id: 'builtin', heading: null, cards: builtIn }]

  if (store.themes.length > 0) {
    sections.push({
      id: 'custom',
      heading: 'Your themes',
      cards: store.themes.map((theme) => {
        const safeBase = findTheme(theme.baseTheme) ? theme.baseTheme : DEFAULT_THEME_ID
        return {
          key: `custom:${theme.id}`,
          label: theme.name,
          active: store.activeCustomId === theme.id,
          dirty: store.isDirty,
          preview: previewForTheme(safeBase, theme.darkSurface ?? fallbackSurface(), theme.tokens),
          select: () => selectCustom(theme.id)
        }
      })
    })
  }
  return sections
})

function fallbackSurface(): DarkSurface {
  return settingsStore.get('theme.darkSurface')
}

function selectBuiltIn(id: string): void {
  if (!store.activeCustomId && settingsStore.get('theme.name') === id) return
  void store.selectBuiltInTheme(id)
}

function selectCustom(id: string): void {
  if (store.activeCustomId === id) return
  void store.activateTheme(id)
}

function onImport(): void {
  void store.importTheme()
}
</script>
