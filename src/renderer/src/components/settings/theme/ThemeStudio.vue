<template>
  <div class="space-y-4">
    <!-- Compact borderless Theme Action Bar -->
    <div
      class="flex flex-wrap items-center justify-between gap-2"
      data-theme-bar
    >
      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <p class="truncate type-micro text-muted">
          {{ themeCaption }}
        </p>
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
        <UBadge
          v-else-if="store.activeTheme"
          label="Saved"
          color="neutral"
          variant="soft"
          size="sm"
        />
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-1.5">
        <UButton
          v-if="store.activeTheme && store.isDirty"
          color="primary"
          variant="solid"
          size="xs"
          icon="i-tabler-device-floppy"
          label="Save"
          @click="onSave"
        />
        <UButton
          v-if="(store.activeTheme && store.isDirty) || store.hasLegacyTweaks"
          color="neutral"
          variant="soft"
          size="xs"
          icon="i-tabler-rotate"
          label="Revert"
          @click="onRevert"
        />
        <UButton
          :color="store.hasLegacyTweaks ? 'primary' : 'neutral'"
          :variant="store.hasLegacyTweaks ? 'solid' : 'soft'"
          size="xs"
          icon="i-tabler-file-plus"
          label="Save As…"
          @click="emit('saveAs')"
        />
        <UButton
          color="neutral"
          variant="soft"
          size="xs"
          icon="i-tabler-upload"
          label="Import…"
          @click="onImport"
        />
        <UButton
          color="neutral"
          variant="soft"
          size="xs"
          icon="i-tabler-download"
          label="Export"
          @click="onExport"
        />

        <UDropdownMenu
          v-if="store.activeTheme"
          :items="activeMenuItems"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-tabler-dots"
            aria-label="Theme actions"
          />
        </UDropdownMenu>
      </div>
    </div>

    <ThemePreviewStrip />

    <ThemeTokenEditor
      :model-value="modelValue"
      :desktop-synced="desktopSynced"
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, onMounted } from 'vue'
import { findTheme, type ThemeOverrides } from '@shared/theme'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'
import ThemePreviewStrip from './ThemePreviewStrip.vue'
import ThemeTokenEditor from './ThemeTokenEditor.vue'

const props = defineProps<{
  modelValue: ThemeOverrides
  desktopSynced?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [ThemeOverrides]
  saveAs: []
  rename: []
  delete: []
}>()

const store = useCustomThemesStore()
const settingsStore = useSettingsStore()
const toast = useToast()

onMounted(() => {
  if (!store.loaded) {
    void store.hydrate()
  }
})

const themeCaption = computed(() => {
  if (props.desktopSynced) {
    return 'Your desktop supplies colors; other overrides still apply.'
  }
  if (store.activeTheme) {
    const baseLabel = findTheme(store.activeTheme.baseTheme)?.label ?? store.activeTheme.baseTheme
    const parts = [`Based on ${baseLabel}`]
    if (store.activeTheme.author) parts.push(`by ${store.activeTheme.author}`)
    if (store.activeTheme.description) parts.push(store.activeTheme.description)
    return parts.join(' · ')
  }
  const builtIn = findTheme(settingsStore.get('theme.name'))
  return builtIn?.description ?? 'Customize tokens over the active theme.'
})

const activeMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Rename…',
      icon: 'i-tabler-pencil',
      onSelect: () => emit('rename')
    },
    {
      label: 'Duplicate',
      icon: 'i-tabler-copy',
      onSelect: () => {
        if (store.activeTheme) void store.duplicateTheme(store.activeTheme.id)
      }
    },
    {
      label: 'Edit CSS in CodeMirror',
      icon: 'i-tabler-file-code-2',
      onSelect: () => {
        if (store.activeTheme) void store.openCssInEditor(store.activeTheme.id)
      }
    }
  ],
  [
    {
      label: 'Delete…',
      icon: 'i-tabler-trash',
      color: 'error',
      onSelect: () => emit('delete')
    }
  ]
])

function onSave(): void {
  void store.saveActiveTheme()
}

function onRevert(): void {
  if (store.activeTheme) {
    void store.revertActiveTheme()
    return
  }
  void revertBuiltInTweaks()
}

async function revertBuiltInTweaks(): Promise<void> {
  await settingsStore.set('theme.overrides', {})
  if (settingsStore.get('theme.customCss').length > 0) {
    await settingsStore.set('theme.customCss', '')
  }
  toast.add({
    title: 'Reverted unsaved tweaks',
    icon: 'i-tabler-rotate',
    color: 'neutral'
  })
}

function onImport(): void {
  void store.importTheme()
}

function onExport(): void {
  void store.exportTheme()
}
</script>
