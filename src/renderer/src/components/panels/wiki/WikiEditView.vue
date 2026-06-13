<template>
  <div class="wiki-edit-view h-full overflow-hidden relative">
    <div
      v-if="loadError"
      class="absolute inset-0 flex items-center justify-center p-6"
    >
      <p class="type-supporting text-error">{{ loadError }}</p>
    </div>
    <MarkdownEditor
      v-show="!loadError"
      ref="editorRef"
      v-model="content"
      :file-path="currentPath"
      :enable-wiki-completion="true"
      @save="save"
      @update:dirty="onDirtyChange"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiStore } from '@renderer/stores/wiki'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'

const props = defineProps<{ tab: WikiTab }>()

const wikiStore = useWikiStore()

const currentPath = computed(() => props.tab.history[props.tab.historyIndex] ?? '')
const isNewDoc = computed(() => currentPath.value === '')

const editorRef = ref<InstanceType<typeof MarkdownEditor> | null>(null)
const content = ref('')
const loadError = ref<string | null>(null)

let saveInFlight: Promise<void> | null = null

const SEED_NEW_DOC = '# Untitled\n\n'

function onDirtyChange(dirty: boolean): void {
  wikiStore.setDirty(props.tab.id, dirty)
}

function save(): Promise<void> {
  if (saveInFlight) return saveInFlight
  saveInFlight = doSave().finally(() => {
    saveInFlight = null
  })
  return saveInFlight
}

async function doSave(): Promise<void> {
  const value = editorRef.value?.getContent() ?? content.value

  if (isNewDoc.value) {
    const title = deriveTitle(value)
    const doc = await window.api.wikiCreate({ title, body: value })
    const appPath = wikiVaultPath(doc.name)
    if (appPath) {
      wikiStore.assignPath(props.tab.id, appPath, doc.title)
    }
    editorRef.value?.resetBaseline(value)
    wikiStore.setDirty(props.tab.id, false)
    return
  }

  await window.api.fsWriteFile(currentPath.value, value)
  editorRef.value?.resetBaseline(value)
  wikiStore.setDirty(props.tab.id, false)
}

function deriveTitle(text: string): string {
  const m = text.match(/^\s*#\s+(.+?)\s*$/m)
  return m ? m[1].trim() : 'Untitled'
}

function wikiVaultPath(name: string): string | null {
  const root = projectRoot()
  if (!root) return null
  return `${root}/.kleron/wiki/${name}.md`
}

function projectRoot(): string | null {
  for (const t of wikiStore.tabs) {
    const p = t.history[t.historyIndex] ?? ''
    const idx = p.replace(/\\/g, '/').indexOf('/.kleron/')
    if (idx !== -1) return p.slice(0, idx)
  }
  return null
}

onMounted(async () => {
  let seed = SEED_NEW_DOC
  if (!isNewDoc.value) {
    try {
      seed = await window.api.fsReadFile(currentPath.value)
    } catch (err) {
      loadError.value = `Could not open ${currentPath.value}: ${err instanceof Error ? err.message : String(err)}`
      return
    }
  }
  content.value = seed
  wikiStore.registerSaveHandler(props.tab.id, save)
})

onUnmounted(() => {
  wikiStore.clearSaveHandler(props.tab.id)
})
</script>
