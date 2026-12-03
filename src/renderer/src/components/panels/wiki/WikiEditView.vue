<template>
  <div class="wiki-edit-view flex h-full flex-col overflow-hidden">
    <div class="relative min-h-0 flex-1 overflow-hidden">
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
        :extensions="chipExtension"
        @save="wikiStore.runSave(tab.id)"
        @update:dirty="onDirtyChange"
      />
    </div>
    <WikiMissingAnchors
      v-if="!loadError && specChipGroups.missing.length > 0"
      :groups="specChipGroups.missing"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, h, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiStore } from '@renderer/stores/wiki'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import { setSpecChips, specChips, type SpecChipSpot } from '@renderer/codemirror/specChips'
import { useSpecChips } from '@renderer/composables/useSpecChips'
import { useDetachedMounts } from '@renderer/composables/useDetachedMounts'
import { splitFrontmatter } from '@renderer/utils/frontmatter'
import WikiSectionChip from './WikiSectionChip.vue'
import WikiMissingAnchors from './WikiMissingAnchors.vue'

const props = defineProps<{ tab: WikiTab }>()

const wikiStore = useWikiStore()

const currentPath = computed(() => props.tab.history[props.tab.historyIndex] ?? '')
const isNewDoc = computed(() => currentPath.value === '')

const editorRef = ref<InstanceType<typeof MarkdownEditor> | null>(null)
const content = ref('')
const loadError = ref<string | null>(null)

// The text this doc was loaded with (on-disk content, or the new-doc seed).
// Edits are persisted to the store only while they diverge from this, so the
// dirty dot and draft stash both reflect genuine unsaved changes.
const originalSeed = ref('')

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
    originalSeed.value = value
    editorRef.value?.resetBaseline(value)
    wikiStore.clearDraft(props.tab.id)
    wikiStore.setDirty(props.tab.id, false)
    return
  }

  await window.api.fsWriteFile(currentPath.value, value)
  originalSeed.value = value
  editorRef.value?.resetBaseline(value)
  wikiStore.clearDraft(props.tab.id)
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
  for (const inst of wikiStore.instances) {
    for (const t of inst.tabs) {
      const p = t.history[t.historyIndex] ?? ''
      const idx = p.replace(/\\/g, '/').indexOf('/.kleron/')
      if (idx !== -1) return p.slice(0, idx)
    }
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
  originalSeed.value = seed
  // Restore an unsaved draft stashed before this view was unmounted on a tab
  // switch; otherwise start from the on-disk (or new-doc) seed.
  const draft = wikiStore.getDraft(props.tab.id)
  content.value = draft ?? seed
  // Baseline tracks the loaded text, so a restored draft shows as dirty while a
  // freshly loaded doc shows as clean.
  await nextTick()
  editorRef.value?.resetBaseline(seed)
  wikiStore.registerSaveHandler(props.tab.id, save)
})

// Mirror in-flight edits into the store so a tab switch (which unmounts this
// view) can't discard them. Cleared once the content matches the loaded seed.
watch(content, (value) => {
  if (value === originalSeed.value) wikiStore.clearDraft(props.tab.id)
  else wikiStore.setDraft(props.tab.id, value)
})

onUnmounted(() => {
  wikiStore.clearSaveHandler(props.tab.id)
})

// ── Section chips (K32) ─────────────────────────────────────────────────────
// Anchors resolve against the live text (so a chip follows its heading as the
// doc is edited); body lines are offset by the frontmatter the editor shows.
const split = computed(() => splitFrontmatter(content.value))
const specChipGroups = useSpecChips(
  () => currentPath.value,
  () => split.value.body
)
const chipMounts = useDetachedMounts()

const chipExtension = specChips({
  mount(host, key) {
    const group = specChipGroups.value.found.find((g) => g.label === key)
    if (group) chipMounts.mount(host, h(WikiSectionChip, { group }))
  },
  unmount: (host) => chipMounts.unmount(host)
})

// Post-flush: the editor takes `content` in its own prop watcher, so on a
// fresh load it only holds the text these lines index once this render is done.
watch(
  specChipGroups,
  (groups) => {
    const view = editorRef.value?.getEditor()
    if (!view) return
    const offset = split.value.frontmatter.split('\n').length - 1
    const spots: SpecChipSpot[] = groups.found.map((g) => ({
      line: g.line! + offset,
      key: g.label,
      sig: g.cards.map((c) => `${c.taskId}:${c.status}:${c.title}`).join('|')
    }))
    view.dispatch({ effects: setSpecChips.of(spots) })
  },
  { flush: 'post' }
)
</script>
