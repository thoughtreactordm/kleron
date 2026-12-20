<template>
  <UModal
    title="Link Dev Widget"
    description="Load a local widget build folder (auto-reloaded on rebuild) or Vite dev server (HMR) without copying it into ~/.kleron/widgets/."
    :dismissible="!busy"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs
          v-model="mode"
          :items="MODE_TABS"
          :content="false"
          size="sm"
          class="w-full"
        />

        <div
          v-if="mode === 'folder'"
          class="space-y-3"
        >
          <UFormField
            label="Build folder"
            description="Directory containing manifest.json and your built entry (e.g. my-widget/dist)."
            required
          >
            <div class="flex items-center gap-2">
              <UInput
                v-model="folderDir"
                autofocus
                class="flex-1"
                placeholder="/path/to/my-widget/dist"
                @keydown.enter.prevent="submit"
              />
              <UButton
                icon="i-tabler-folder-open"
                label="Browse…"
                color="neutral"
                variant="outline"
                :disabled="busy"
                @click="pickFolder('folder')"
              />
            </div>
          </UFormField>
        </div>

        <div
          v-else
          class="space-y-3"
        >
          <UFormField
            label="Widget folder or manifest.json"
            description="Directory containing manifest.json (or the manifest.json file itself)."
            required
          >
            <div class="flex items-center gap-2">
              <UInput
                v-model="viteManifestPath"
                autofocus
                class="flex-1"
                placeholder="/path/to/my-widget"
                @keydown.enter.prevent="submit"
              />
              <UButton
                icon="i-tabler-folder-open"
                label="Browse…"
                color="neutral"
                variant="outline"
                :disabled="busy"
                @click="pickFolder('vite')"
              />
            </div>
          </UFormField>

          <UFormField
            label="Vite dev server URL"
            description="Loopback only: http://localhost:<port> or http://127.0.0.1:<port>."
            required
          >
            <UInput
              v-model="viteServerUrl"
              class="w-full"
              placeholder="http://localhost:5173"
              @keydown.enter.prevent="submit"
            />
          </UFormField>
        </div>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-tabler-alert-circle"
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
          icon="i-tabler-link"
          label="Link widget"
          :loading="busy"
          :disabled="!canSubmit"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import {
  parseLoopbackDevServerUrl,
  type WidgetDevLink,
  type WidgetDevLinkMode,
  type WidgetDevLinkRequest
} from '@shared/widgets'
import { errorMessage } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { useWidgetStore } from '@renderer/stores/widgets'

const emit = defineEmits<{
  close: [result: WidgetDevLink | null]
}>()

const MODE_TABS: TabsItem[] = [
  { label: 'Watched Folder', value: 'folder', icon: 'i-tabler-folder-bolt' },
  { label: 'Vite Server (HMR)', value: 'vite', icon: 'i-tabler-bolt' }
]

const widgetStore = useWidgetStore()
const mode = ref<WidgetDevLinkMode>('folder')
const folderDir = ref('')
const viteManifestPath = ref('')
const viteServerUrl = ref('http://localhost:5173')
const busy = ref(false)
const error = ref<string | null>(null)

const canSubmit = computed(() => {
  if (busy.value) return false
  if (mode.value === 'folder') return !!folderDir.value.trim()
  return !!viteManifestPath.value.trim() && !!viteServerUrl.value.trim()
})

async function pickFolder(target: WidgetDevLinkMode): Promise<void> {
  try {
    const picked = await window.api.openFolder({
      title:
        target === 'folder'
          ? 'Select Widget Build Folder (dist/)'
          : 'Select Widget Folder Containing manifest.json'
    })
    if (!picked) return
    error.value = null
    if (target === 'folder') folderDir.value = picked
    else viteManifestPath.value = picked
  } catch (err) {
    notifyError({ title: 'Could not open folder picker', error: err })
  }
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  error.value = null

  let req: WidgetDevLinkRequest
  if (mode.value === 'folder') {
    req = { mode: 'folder', dir: folderDir.value.trim() }
  } else {
    const urlCheck = parseLoopbackDevServerUrl(viteServerUrl.value)
    if (!urlCheck.ok) {
      error.value = urlCheck.error
      return
    }
    req = {
      mode: 'vite',
      manifestPath: viteManifestPath.value.trim(),
      devServerUrl: urlCheck.origin
    }
  }

  busy.value = true
  try {
    const link = await window.api.widgetsLinkDev(req)
    await widgetStore.syncExternalWidgets()
    widgetStore.toggleWidget(link.id, true)
    emit('close', link)
  } catch (err) {
    const message = errorMessage(err)
    error.value = message
    notifyError({ title: 'Could not link dev widget', error: err })
  } finally {
    busy.value = false
  }
}
</script>
