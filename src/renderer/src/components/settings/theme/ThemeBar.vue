<template>
  <div class="space-y-3">
    <UAlert
      v-if="store.hasLegacyTweaks"
      color="primary"
      variant="subtle"
      icon="i-lucide-sparkles"
      title="Unsaved theme tweaks"
      description="Your token overrides are active. Save them as a portable theme file you can switch between or share."
      :actions="[
        {
          label: 'Save current tweaks as theme',
          icon: 'i-lucide-save',
          color: 'primary',
          variant: 'solid',
          onClick: openSaveLegacyModal
        }
      ]"
    />

    <div
      class="space-y-2.5 rounded-lg border border-default bg-elevated/30 p-3"
      data-theme-bar
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <USelectMenu
            :model-value="selectedThemeKey"
            value-key="value"
            :items="themeItems"
            :filter-fields="['label', 'description']"
            :search-input="{ placeholder: 'Search themes…' }"
            :ui="{ content: 'min-w-72', viewport: 'max-h-72' }"
            :disabled="desktopSynced"
            size="sm"
            class="w-64 max-w-full"
            aria-label="Active theme"
            @update:model-value="onSelectTheme"
          >
            <template
              v-if="activeSwatch"
              #leading
            >
              <span
                class="flex size-5 shrink-0 items-center justify-center gap-0.5 rounded ring ring-default"
                :style="{ backgroundColor: activeSwatch.surface }"
              >
                <span
                  v-for="(color, index) in activeSwatch.accents"
                  :key="index"
                  class="size-1.5 rounded-full"
                  :style="{ backgroundColor: color }"
                />
              </span>
            </template>

            <template #item-leading="{ item }">
              <span
                v-if="item.swatch"
                class="flex size-5 shrink-0 items-center justify-center gap-0.5 rounded ring ring-default"
                :style="{ backgroundColor: item.swatch.surface }"
              >
                <span
                  v-for="(color, index) in item.swatch.accents"
                  :key="index"
                  class="size-1.5 rounded-full"
                  :style="{ backgroundColor: color }"
                />
              </span>
            </template>
          </USelectMenu>

          <UBadge
            v-if="store.activeTheme && store.isDirty"
            label="Modified"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-circle-dot"
            data-theme-dirty
          />
          <UBadge
            v-else-if="store.hasLegacyTweaks"
            label="Unsaved tweaks"
            color="warning"
            variant="subtle"
            size="sm"
            icon="i-lucide-circle-dot"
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

        <div class="flex flex-wrap items-center gap-1.5">
          <UButton
            v-if="store.activeTheme && store.isDirty"
            color="primary"
            variant="solid"
            size="xs"
            icon="i-lucide-save"
            label="Save"
            @click="onSave"
          />
          <UButton
            v-if="(store.activeTheme && store.isDirty) || store.hasLegacyTweaks"
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-rotate-ccw"
            label="Revert"
            @click="onRevert"
          />

          <UButton
            :color="store.hasLegacyTweaks ? 'primary' : 'neutral'"
            :variant="store.hasLegacyTweaks ? 'solid' : 'soft'"
            size="xs"
            icon="i-lucide-file-plus-2"
            label="Save As…"
            @click="openSaveAsModal"
          />
          <UButton
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-upload"
            label="Import…"
            @click="onImport"
          />
          <UButton
            color="neutral"
            variant="soft"
            size="xs"
            icon="i-lucide-download"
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
              icon="i-lucide-ellipsis"
              aria-label="Theme actions"
            />
          </UDropdownMenu>
        </div>
      </div>

      <p class="type-micro text-muted">
        {{ themeCaption }}
      </p>
    </div>

    <UModal
      v-model:open="formOpen"
      :title="formTitle"
      :description="formDescription"
    >
      <template #body>
        <form
          id="custom-theme-form"
          class="space-y-4"
          @submit.prevent="submitForm"
        >
          <UFormField
            label="Name"
            required
          >
            <UInput
              v-model="formName"
              placeholder="e.g. Midnight Amber"
              :maxlength="MAX_THEME_NAME_LENGTH"
              autofocus
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-if="formMode === 'save-as'"
            label="Author"
            description="Optional creator name saved inside the theme file."
          >
            <UInput
              v-model="formAuthor"
              placeholder="Your name"
              :maxlength="MAX_THEME_AUTHOR_LENGTH"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Description"
            description="Optional summary shown alongside the theme."
          >
            <UTextarea
              v-model="formDescriptionText"
              placeholder="Describe the palette or tweaks."
              :maxlength="MAX_THEME_DESCRIPTION_LENGTH"
              :rows="2"
              class="w-full"
            />
          </UFormField>
        </form>
      </template>

      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="formOpen = false"
          />
          <UButton
            type="submit"
            form="custom-theme-form"
            color="primary"
            :label="formMode === 'rename' ? 'Rename' : 'Save theme'"
            :disabled="!formName.trim()"
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      title="Delete custom theme"
      :description="deleteDescription"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="deleteOpen = false"
          />
          <UButton
            color="error"
            label="Delete"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { computed, onMounted, ref } from 'vue'
import {
  BUILT_IN_THEMES,
  DEFAULT_THEME_ID,
  MAX_THEME_AUTHOR_LENGTH,
  MAX_THEME_DESCRIPTION_LENGTH,
  MAX_THEME_NAME_LENGTH,
  findTheme,
  selectTheme,
  type KleronThemeFile
} from '@shared/theme'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'

interface ThemeSwatch {
  surface: string | undefined
  accents: (string | undefined)[]
}

interface ThemeMenuItem {
  type?: 'label'
  label: string
  description?: string
  value?: string
  swatch?: ThemeSwatch
}

defineProps<{
  desktopSynced?: boolean
}>()

const CUSTOM_PREFIX = 'custom:'
const BUILTIN_PREFIX = 'builtin:'

const store = useCustomThemesStore()
const settingsStore = useSettingsStore()
const toast = useToast()

const formOpen = ref(false)
const formMode = ref<'save-as' | 'rename'>('save-as')
const formName = ref('')
const formAuthor = ref('')
const formDescriptionText = ref('')
const deleteOpen = ref(false)

onMounted(() => {
  if (!store.loaded) {
    void store.hydrate()
  }
})

const selectedThemeKey = computed(() =>
  store.activeTheme
    ? `${CUSTOM_PREFIX}${store.activeTheme.id}`
    : `${BUILTIN_PREFIX}${settingsStore.get('theme.name')}`
)

const swatchByKey = computed<Record<string, ThemeSwatch>>(() => {
  const mode = resolvedColorMode.value
  const currentDarkSurface = settingsStore.get('theme.darkSurface')
  const map: Record<string, ThemeSwatch> = {}
  for (const theme of store.themes) {
    map[`${CUSTOM_PREFIX}${theme.id}`] = swatchForCustom(theme, mode, currentDarkSurface)
  }
  for (const theme of BUILT_IN_THEMES) {
    map[`${BUILTIN_PREFIX}${theme.id}`] = swatchForBuiltIn(theme.id, mode, currentDarkSurface)
  }
  return map
})

const activeSwatch = computed(() => swatchByKey.value[selectedThemeKey.value] ?? null)

const themeItems = computed<ThemeMenuItem[]>(() => {
  const items: ThemeMenuItem[] = []
  if (store.themes.length > 0) {
    items.push({ type: 'label', label: 'Saved themes' })
    for (const theme of store.themes) {
      items.push({
        label: theme.name,
        description: customSubtitle(theme),
        value: `${CUSTOM_PREFIX}${theme.id}`,
        swatch: swatchByKey.value[`${CUSTOM_PREFIX}${theme.id}`]
      })
    }
  }
  items.push({ type: 'label', label: 'Built-in themes' })
  for (const theme of BUILT_IN_THEMES) {
    items.push({
      label: theme.label,
      description: theme.description,
      value: `${BUILTIN_PREFIX}${theme.id}`,
      swatch: swatchByKey.value[`${BUILTIN_PREFIX}${theme.id}`]
    })
  }
  return items
})

const themeCaption = computed(() => {
  if (store.activeTheme) {
    const baseLabel = findTheme(store.activeTheme.baseTheme)?.label ?? store.activeTheme.baseTheme
    const parts = [`Based on ${baseLabel}`]
    if (store.activeTheme.author) parts.push(`by ${store.activeTheme.author}`)
    if (store.activeTheme.description) parts.push(store.activeTheme.description)
    return parts.join(' · ')
  }
  const builtIn = findTheme(settingsStore.get('theme.name'))
  return builtIn?.description ?? 'Select a built-in or saved theme.'
})

const formTitle = computed(() => (formMode.value === 'rename' ? 'Rename theme' : 'Save theme'))
const formDescription = computed(() =>
  formMode.value === 'rename'
    ? 'Update the display name and description of the selected theme file.'
    : 'Save the current base theme, surface, polish settings, and token overrides as a portable .kleron-theme.json file.'
)
const deleteDescription = computed(() => {
  const name = store.activeTheme?.name ?? 'this theme'
  return `Remove "${name}" from your themes folder. If it is active, Kleron switches back to its built-in base theme.`
})

const activeMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Rename…',
      icon: 'i-lucide-pencil',
      onSelect: openRenameModal
    },
    {
      label: 'Duplicate',
      icon: 'i-lucide-copy',
      onSelect: () => {
        if (store.activeTheme) void store.duplicateTheme(store.activeTheme.id)
      }
    },
    {
      label: 'Edit Custom CSS…',
      icon: 'i-lucide-file-code-2',
      onSelect: () => {
        if (store.activeTheme) void store.openCssInEditor(store.activeTheme.id)
      }
    }
  ],
  [
    {
      label: 'Delete…',
      icon: 'i-lucide-trash-2',
      color: 'error',
      onSelect: () => {
        deleteOpen.value = true
      }
    }
  ]
])

function customSubtitle(theme: KleronThemeFile): string {
  if (theme.description) return theme.description
  const baseLabel = findTheme(theme.baseTheme)?.label ?? theme.baseTheme
  return `Based on ${baseLabel}`
}

function swatchForBuiltIn(
  themeId: string,
  mode: 'light' | 'dark',
  darkSurface: KleronThemeFile['darkSurface']
): ThemeSwatch {
  const { tokens } = selectTheme({
    themeId,
    mode,
    darkSurface
  }).resolved
  return {
    surface: tokens.get('surface.base'),
    accents: [tokens.get('accent.primary'), tokens.get('accent.secondary')]
  }
}

function swatchForCustom(
  theme: KleronThemeFile,
  mode: 'light' | 'dark',
  fallbackDarkSurface: KleronThemeFile['darkSurface']
): ThemeSwatch {
  const safeBase = findTheme(theme.baseTheme) ? theme.baseTheme : DEFAULT_THEME_ID
  const { tokens } = selectTheme({
    themeId: safeBase,
    mode,
    darkSurface: theme.darkSurface ?? fallbackDarkSurface,
    overrides: theme.tokens
  }).resolved
  return {
    surface: tokens.get('surface.base'),
    accents: [tokens.get('accent.primary'), tokens.get('accent.secondary')]
  }
}

function onSelectTheme(key: string | undefined): void {
  if (!key || key === selectedThemeKey.value) return
  if (key.startsWith(CUSTOM_PREFIX)) {
    void store.activateTheme(key.slice(CUSTOM_PREFIX.length))
    return
  }
  if (key.startsWith(BUILTIN_PREFIX)) {
    void store.selectBuiltInTheme(key.slice(BUILTIN_PREFIX.length))
  }
}

function openSaveLegacyModal(): void {
  const builtIn = findTheme(settingsStore.get('theme.name'))
  formMode.value = 'save-as'
  formName.value = `My ${builtIn?.label ?? 'Theme'}`
  formAuthor.value = ''
  formDescriptionText.value = ''
  formOpen.value = true
}

function openSaveAsModal(): void {
  formMode.value = 'save-as'
  formName.value = store.activeTheme ? `${store.activeTheme.name} Copy` : ''
  formAuthor.value = store.activeTheme?.author ?? ''
  formDescriptionText.value = store.activeTheme?.description ?? ''
  formOpen.value = true
}

function openRenameModal(): void {
  if (!store.activeTheme) return
  formMode.value = 'rename'
  formName.value = store.activeTheme.name
  formAuthor.value = store.activeTheme.author ?? ''
  formDescriptionText.value = store.activeTheme.description ?? ''
  formOpen.value = true
}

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
  toast.add({
    title: 'Reverted unsaved tweaks',
    icon: 'i-lucide-rotate-ccw',
    color: 'neutral'
  })
}

function onImport(): void {
  void store.importTheme()
}

function onExport(): void {
  void store.exportTheme()
}

async function submitForm(): Promise<void> {
  const trimmedName = formName.value.trim()
  if (!trimmedName) return
  if (formMode.value === 'rename' && store.activeTheme) {
    const updated = await store.renameTheme(
      store.activeTheme.id,
      trimmedName,
      formDescriptionText.value
    )
    if (updated) formOpen.value = false
    return
  }
  const saved = await store.saveAsTheme({
    name: trimmedName,
    author: formAuthor.value,
    description: formDescriptionText.value,
    activate: true
  })
  if (saved) formOpen.value = false
}

async function confirmDelete(): Promise<void> {
  if (!store.activeTheme) {
    deleteOpen.value = false
    return
  }
  const ok = await store.deleteTheme(store.activeTheme.id)
  if (ok) deleteOpen.value = false
}
</script>
