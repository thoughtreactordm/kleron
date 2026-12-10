<template>
  <UModal
    title="Install Widget"
    description="Install an external widget into ~/.kleron/widgets/ from a local folder, a .zip archive, or a git repository URL."
    :dismissible="!busy"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs
          v-model="source"
          :items="SOURCE_TABS"
          :content="false"
          size="sm"
          class="w-full"
          @update:model-value="clearFeedback"
        />

        <UFormField
          v-if="source === 'folder'"
          label="Widget folder"
          description="Directory containing manifest.json and the widget's built files."
          required
        >
          <div class="flex items-center gap-2">
            <UInput
              v-model="folderPath"
              autofocus
              class="flex-1"
              placeholder="/path/to/my-widget"
              @update:model-value="clearFeedback"
              @keydown.enter.prevent="submit(false)"
            />
            <UButton
              icon="i-lucide-folder-open"
              label="Browse…"
              color="neutral"
              variant="outline"
              :disabled="busy"
              @click="pickFolder"
            />
          </div>
        </UFormField>

        <UFormField
          v-else-if="source === 'zip'"
          label="Widget archive (.zip)"
          description="A .zip file with manifest.json at the root or inside a single top-level folder."
          required
        >
          <div class="flex items-center gap-2">
            <UInput
              v-model="zipPath"
              autofocus
              class="flex-1"
              placeholder="/path/to/my-widget.zip"
              @update:model-value="clearFeedback"
              @keydown.enter.prevent="submit(false)"
            />
            <UButton
              icon="i-lucide-file-archive"
              label="Browse…"
              color="neutral"
              variant="outline"
              :disabled="busy"
              @click="pickZip"
            />
          </div>
        </UFormField>

        <UFormField
          v-else
          label="Git repository URL"
          description="Supports https://, ssh://, or git@host:owner/repo (shallow clone, .git stripped)."
          required
        >
          <UInput
            v-model="gitUrl"
            autofocus
            class="w-full"
            placeholder="https://github.com/owner/my-widget.git"
            @update:model-value="clearFeedback"
            @keydown.enter.prevent="submit(false)"
          />
        </UFormField>

        <UAlert
          v-if="conflict"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="`“${conflict.existingName ?? conflict.name}” (${conflict.id}) is already installed`"
          description="Overwriting replaces the widget's files while preserving its saved data/ folder. You will review its permissions before it runs."
        />

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="error"
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          :disabled="busy"
          @click="emit('close', null)"
        />
        <UButton
          v-if="conflict"
          icon="i-lucide-replace"
          label="Overwrite widget"
          color="warning"
          :loading="busy"
          :disabled="!canSubmit"
          @click="submit(true)"
        />
        <UButton
          v-else
          icon="i-lucide-download"
          label="Install widget"
          :loading="busy"
          :disabled="!canSubmit"
          @click="submit(false)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type {
  WidgetInstallConflict,
  WidgetInstallSource,
  WidgetInstallSuccess
} from '@shared/widgets'
import { errorMessage } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { useWidgetStore } from '@renderer/stores/widgets'

const emit = defineEmits<{
  close: [result: WidgetInstallSuccess | null]
}>()

const SOURCE_TABS: TabsItem[] = [
  { label: 'Local Folder', value: 'folder', icon: 'i-lucide-folder' },
  { label: 'Zip Archive', value: 'zip', icon: 'i-lucide-file-archive' },
  { label: 'Git URL', value: 'git', icon: 'i-lucide-git-branch' }
]

const widgetStore = useWidgetStore()
const source = ref<WidgetInstallSource>('folder')
const folderPath = ref('')
const zipPath = ref('')
const gitUrl = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const conflict = ref<WidgetInstallConflict | null>(null)

const currentPathOrUrl = computed(() => {
  if (source.value === 'folder') return folderPath.value.trim()
  if (source.value === 'zip') return zipPath.value.trim()
  return gitUrl.value.trim()
})

const canSubmit = computed(() => !busy.value && currentPathOrUrl.value.length > 0)

function clearFeedback(): void {
  error.value = null
  conflict.value = null
}

async function pickFolder(): Promise<void> {
  try {
    const picked = await window.api.openFolder({ title: 'Select Widget Folder' })
    if (!picked) return
    clearFeedback()
    folderPath.value = picked
  } catch (err) {
    notifyError({ title: 'Could not open folder picker', error: err })
  }
}

async function pickZip(): Promise<void> {
  try {
    const picked = await window.api.widgetsPickZip()
    if (!picked) return
    clearFeedback()
    zipPath.value = picked
  } catch (err) {
    notifyError({ title: 'Could not open archive picker', error: err })
  }
}

async function submit(overwrite: boolean): Promise<void> {
  if (!canSubmit.value) return
  error.value = null
  if (!overwrite) conflict.value = null

  busy.value = true
  try {
    const result = await window.api.widgetsInstall({
      source: source.value,
      pathOrUrl: currentPathOrUrl.value,
      overwrite
    })
    if (result.ok) {
      await widgetStore.syncExternalWidgets()
      emit('close', result)
      return
    }
    if (result.conflict) {
      conflict.value = result
      return
    }
    error.value = result.error
    notifyError({ title: 'Could not install widget', description: result.error })
  } catch (err) {
    const message = errorMessage(err)
    error.value = message
    notifyError({ title: 'Could not install widget', error: err })
  } finally {
    busy.value = false
  }
}
</script>
