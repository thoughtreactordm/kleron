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
      v-if="store.themes.length > 0"
      class="flex flex-wrap gap-2"
    >
      <UButton
        v-for="theme in store.themes"
        :key="theme.id"
        :color="theme.id === store.activeCustomId ? 'primary' : 'neutral'"
        :variant="theme.id === store.activeCustomId ? 'subtle' : 'outline'"
        size="sm"
        class="max-w-full"
        @click="onActivate(theme.id)"
      >
        <span
          class="flex size-5 shrink-0 items-center justify-center gap-0.5 rounded ring ring-default"
          :style="{ backgroundColor: swatchFor(theme).surface }"
        >
          <span
            v-for="(color, index) in swatchFor(theme).accents"
            :key="index"
            class="size-1.5 rounded-full"
            :style="{ backgroundColor: color }"
          />
        </span>
        <span class="truncate">{{ theme.name }}</span>
        <UBadge
          v-if="theme.id === store.activeCustomId && store.isDirty"
          label="Modified"
          color="warning"
          variant="subtle"
          size="xs"
        />
      </UButton>
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      <template v-if="store.activeTheme && store.isDirty">
        <UButton
          color="primary"
          variant="solid"
          size="xs"
          icon="i-lucide-save"
          label="Save"
          @click="onSave"
        />
        <UButton
          color="neutral"
          variant="soft"
          size="xs"
          icon="i-lucide-rotate-ccw"
          label="Revert"
          @click="onRevert"
        />
      </template>

      <UButton
        color="neutral"
        variant="soft"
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

const store = useCustomThemesStore()
const settingsStore = useSettingsStore()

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

const formTitle = computed(() => (formMode.value === 'rename' ? 'Rename theme' : 'Save theme'))
const formDescription = computed(() =>
  formMode.value === 'rename'
    ? 'Update the display name and description of the selected theme file.'
    : 'Save the current base theme, surface, and token overrides as a portable .kleron-theme.json file.'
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

function swatchFor(theme: KleronThemeFile): {
  surface: string | undefined
  accents: (string | undefined)[]
} {
  const safeBase = findTheme(theme.baseTheme) ? theme.baseTheme : DEFAULT_THEME_ID
  const { tokens } = selectTheme({
    themeId: safeBase,
    mode: resolvedColorMode.value,
    darkSurface: theme.darkSurface ?? settingsStore.get('theme.darkSurface'),
    overrides: theme.tokens
  }).resolved
  return {
    surface: tokens.get('surface.base'),
    accents: [tokens.get('accent.primary'), tokens.get('accent.secondary')]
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

function onActivate(id: string): void {
  if (id === store.activeCustomId) return
  void store.activateTheme(id)
}

function onSave(): void {
  void store.saveActiveTheme()
}

function onRevert(): void {
  void store.revertActiveTheme()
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
