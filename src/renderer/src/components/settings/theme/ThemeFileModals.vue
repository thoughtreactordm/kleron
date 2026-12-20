<template>
  <div>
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
import { computed, ref } from 'vue'
import {
  MAX_THEME_AUTHOR_LENGTH,
  MAX_THEME_DESCRIPTION_LENGTH,
  MAX_THEME_NAME_LENGTH,
  findTheme
} from '@shared/theme'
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

function openSaveLegacy(): void {
  const builtIn = findTheme(settingsStore.get('theme.name'))
  formMode.value = 'save-as'
  formName.value = `My ${builtIn?.label ?? 'Theme'}`
  formAuthor.value = ''
  formDescriptionText.value = ''
  formOpen.value = true
}

function openSaveAs(): void {
  formMode.value = 'save-as'
  formName.value = store.activeTheme ? `${store.activeTheme.name} Copy` : ''
  formAuthor.value = store.activeTheme?.author ?? ''
  formDescriptionText.value = store.activeTheme?.description ?? ''
  formOpen.value = true
}

function openRename(): void {
  if (!store.activeTheme) return
  formMode.value = 'rename'
  formName.value = store.activeTheme.name
  formAuthor.value = store.activeTheme.author ?? ''
  formDescriptionText.value = store.activeTheme.description ?? ''
  formOpen.value = true
}

function openDelete(): void {
  if (!store.activeTheme) return
  deleteOpen.value = true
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

defineExpose({
  openSaveLegacy,
  openSaveAs,
  openRename,
  openDelete
})
</script>
