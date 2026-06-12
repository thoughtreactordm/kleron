<template>
  <div class="wiki-edit-view h-full overflow-hidden relative">
    <div
      v-if="loadError"
      class="absolute inset-0 flex items-center justify-center p-6"
    >
      <p class="type-supporting text-error">{{ loadError }}</p>
    </div>
    <div
      v-show="!loadError"
      ref="containerRef"
      class="h-full w-full"
    />
  </div>
</template>

<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { useWikiStore } from '@renderer/stores/wiki'
import { useSettingsStore } from '@renderer/stores/settings'
import { acquireModel, releaseModel } from '@renderer/monaco/modelRegistry'
import { registerWikiCompletion } from '@renderer/monaco/wikiCompletion'

// ---------------------------------------------------------------------------
// WikiEditView (B3) — embedded Monaco editor for `.kleron/` markdown.
// ---------------------------------------------------------------------------
// Owns dirty/save for its tab and talks to the wiki store directly:
//   - registers a save handler on mount / clears it on unmount (the WikiPanel
//     dirty-navigation guard invokes it via `runSave(tab.id)`),
//   - derives dirty by comparing the Monaco model to the on-disk baseline and
//     pushes it through `setDirty(tab.id, …)` (surfaces as the tab dot),
//   - assigns a real path to an unsaved new doc on first save.
//
// The Monaco MODEL is the single source of truth and is shared with EditorPanel
// through the model registry, so it always holds the FULL file (frontmatter +
// body). Existing files therefore save losslessly via `fsWriteFile(path, full)`
// — both wiki docs and board cards — which preserves frontmatter / foreign keys
// without a fragile renderer-side split. A brand-new unsaved doc (empty path)
// is created via `wikiCreate({ title, body })`, then its path is assigned back
// to the tab.
// ---------------------------------------------------------------------------

const props = defineProps<{ tab: WikiTab }>()

const wikiStore = useWikiStore()
const settingsStore = useSettingsStore()

const currentPath = computed(() => props.tab.history[props.tab.historyIndex] ?? '')
const isNewDoc = computed(() => currentPath.value === '')

const containerRef = ref<HTMLElement | null>(null)
const editorRef = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null)
const loadError = ref<string | null>(null)

// The on-disk baseline the model is diffed against to compute dirty. For an
// existing file it is the file's content at load; for a new doc it starts as
// the empty seed and is reset to the saved content after first save.
let baseline = ''
// The acquired model's path (so unmount releases the right key even if the tab
// path changed mid-life via assignPath).
let acquiredPath: string | null = null
let saveInFlight: Promise<void> | null = null

const SEED_NEW_DOC = '# Untitled\n\n'

const BUILTIN = new Set(['vs', 'vs-dark', 'hc-black'])
const initialEditorTheme = settingsStore.get('editor.theme')
const initialTheme = settingsStore.get('appearance.editorMatchUI')
  ? 'match-ui'
  : BUILTIN.has(initialEditorTheme)
    ? initialEditorTheme
    : 'vs-dark'

const monacoOptions = computed<monaco.editor.IStandaloneEditorConstructionOptions>(() => ({
  automaticLayout: true,
  fontSize: settingsStore.get('editor.fontSize'),
  fontFamily: settingsStore.get('editor.fontFamily'),
  fontLigatures: settingsStore.get('editor.fontLigatures'),
  lineHeight: settingsStore.get('editor.lineHeight'),
  minimap: { enabled: false },
  wordWrap: 'on',
  lineNumbers: settingsStore.get('editor.lineNumbers'),
  renderWhitespace: settingsStore.get('editor.renderWhitespace'),
  renderLineHighlight: settingsStore.get('editor.renderLineHighlight'),
  smoothScrolling: settingsStore.get('editor.smoothScrolling'),
  scrollBeyondLastLine: settingsStore.get('editor.scrollBeyondLastLine'),
  padding: {
    top: settingsStore.get('editor.padding.top'),
    bottom: settingsStore.get('editor.padding.bottom')
  },
  cursorBlinking: settingsStore.get('editor.cursorBlinking'),
  cursorStyle: settingsStore.get('editor.cursorStyle'),
  tabSize: settingsStore.get('editor.tabSize'),
  insertSpaces: settingsStore.get('editor.insertSpaces'),
  // `[[` completion needs trigger-character suggestions on.
  quickSuggestions: settingsStore.get('editor.quickSuggestions'),
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: settingsStore.get('editor.acceptSuggestionOnEnter'),
  hover: { enabled: settingsStore.get('editor.hover.enabled') }
}))

// ── Dirty derivation ────────────────────────────────────────────────────────

function refreshDirty(): void {
  const model = editorRef.value?.getModel()
  if (!model) return
  wikiStore.setDirty(props.tab.id, model.getValue() !== baseline)
}

// ── Save ────────────────────────────────────────────────────────────────────

function save(): Promise<void> {
  if (saveInFlight) return saveInFlight
  saveInFlight = doSave().finally(() => {
    saveInFlight = null
  })
  return saveInFlight
}

async function doSave(): Promise<void> {
  const model = editorRef.value?.getModel()
  if (!model) return
  const content = model.getValue()

  if (isNewDoc.value) {
    // First save of an unsaved doc → create it in the vault, then bind the tab
    // to its real path. The first markdown heading (if any) seeds the title.
    const title = deriveTitle(content)
    const doc = await window.api.wikiCreate({ title, body: content })
    const appPath = wikiVaultPath(doc.name)
    if (appPath) {
      wikiStore.assignPath(props.tab.id, appPath, doc.title)
      acquiredPath = appPath
    }
    baseline = content
    wikiStore.setDirty(props.tab.id, false)
    return
  }

  // Existing file (wiki doc OR board card): the model holds the full file, so a
  // raw write is lossless (frontmatter + foreign keys preserved).
  await window.api.fsWriteFile(currentPath.value, content)
  baseline = content
  wikiStore.setDirty(props.tab.id, false)
}

/** Pull a title from the first `# heading`, falling back to "Untitled". */
function deriveTitle(content: string): string {
  const m = content.match(/^\s*#\s+(.+?)\s*$/m)
  return m ? m[1].trim() : 'Untitled'
}

/**
 * Build the absolute on-disk path for a freshly-created doc from its vault name.
 * Derived from the project root of the wiki dir already in use, so a new doc
 * lands next to the rest of the vault.
 */
function wikiVaultPath(name: string): string | null {
  // Reuse the project root from an existing wiki path if available; otherwise
  // fall back to the app store's current project.
  const root = projectRoot()
  if (!root) return null
  return `${root}/.kleron/wiki/${name}.md`
}

function projectRoot(): string | null {
  // currentPath is empty for a new doc, so derive the root from any open tab's
  // `.kleron/` path, else null (caller leaves the tab path empty — still saved).
  for (const t of wikiStore.tabs) {
    const p = t.history[t.historyIndex] ?? ''
    const idx = p.replace(/\\/g, '/').indexOf('/.kleron/')
    if (idx !== -1) return p.slice(0, idx)
  }
  return null
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

onMounted(async () => {
  registerWikiCompletion()

  const container = containerRef.value
  if (!container) return

  // Seed content: read the existing file, or start a new doc from a stub.
  let seed = SEED_NEW_DOC
  const path = currentPath.value
  if (!isNewDoc.value) {
    try {
      seed = await window.api.fsReadFile(path)
    } catch (err) {
      loadError.value = `Could not open ${path}: ${err instanceof Error ? err.message : String(err)}`
      return
    }
  }

  // A new doc has no file-backed path yet, so it gets an anonymous in-memory
  // model; an existing file shares its registry model with EditorPanel.
  let model: monaco.editor.ITextModel
  if (isNewDoc.value) {
    model = monaco.editor.createModel(seed, 'markdown')
  } else {
    model = acquireModel(path, seed, 'markdown')
    acquiredPath = path
    // The registry may hand back an already-open (possibly edited) buffer; the
    // baseline must reflect the file on disk, so use the freshly-read seed.
  }
  baseline = isNewDoc.value ? '' : seed

  const editor = monaco.editor.create(container, {
    ...monacoOptions.value,
    model,
    theme: initialTheme
  })
  editorRef.value = editor

  model.onDidChangeContent(() => refreshDirty())

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    void save()
  })

  // Initial dirty (a new doc seeded with a stub is dirty so the user can save).
  refreshDirty()

  // The WikiPanel guard saves through the store's registered handler.
  wikiStore.registerSaveHandler(props.tab.id, save)
})

watch(monacoOptions, (opts) => editorRef.value?.updateOptions(opts), { deep: true })

onUnmounted(() => {
  wikiStore.clearSaveHandler(props.tab.id)
  const editor = editorRef.value
  editorRef.value = null
  // A new-doc model is anonymous (owned here); a file-backed model belongs to
  // the registry. Dispose the editor view either way, then release/dispose the
  // model appropriately.
  const model = editor?.getModel()
  editor?.dispose()
  if (acquiredPath) {
    releaseModel(acquiredPath)
  } else {
    model?.dispose()
  }
})
</script>
