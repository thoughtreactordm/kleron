<template>
  <div class="flex h-full w-full min-h-0 flex-col gap-3 p-4">
    <header class="flex items-baseline gap-3">
      <h1 class="font-mono text-lg font-semibold text-highlighted">CodeMirror Lab</h1>
      <p class="text-xs text-muted">
        WS15-1 scratch harness — settings must apply live without remounting the view.
      </p>
    </header>

    <div class="flex flex-wrap items-end gap-3 rounded-md bg-elevated/50 p-3">
      <UFormField
        label="Sample"
        size="xs"
      >
        <USelect
          v-model="sample"
          :items="sampleItems"
          value-key="value"
          size="xs"
          class="w-36"
        />
      </UFormField>
      <UFormField
        label="Palette"
        size="xs"
      >
        <USelect
          v-model="syntaxPalette"
          :items="PALETTE_ITEMS"
          value-key="value"
          size="xs"
          class="w-32"
        />
      </UFormField>
      <UFormField
        label="Language"
        size="xs"
      >
        <USelect
          :model-value="activeLanguage"
          :items="languageItems"
          value-key="value"
          size="xs"
          class="w-32"
          @update:model-value="overrideLanguage"
        />
      </UFormField>
      <UFormField
        label="Font size"
        size="xs"
      >
        <UInputNumber
          v-model="fontSize"
          :min="8"
          :max="32"
          size="xs"
          class="w-24"
        />
      </UFormField>
      <UFormField
        label="Line height"
        size="xs"
      >
        <UInputNumber
          v-model="lineHeight"
          :min="0"
          :max="40"
          size="xs"
          class="w-24"
        />
      </UFormField>
      <UFormField
        label="Tab size"
        size="xs"
      >
        <UInputNumber
          v-model="tabSize"
          :min="1"
          :max="8"
          size="xs"
          class="w-20"
        />
      </UFormField>
      <UFormField
        label="Word wrap"
        size="xs"
      >
        <USelect
          v-model="wordWrap"
          :items="wrapItems"
          value-key="value"
          size="xs"
          class="w-28"
        />
      </UFormField>
      <UFormField
        label="Line numbers"
        size="xs"
      >
        <USelect
          v-model="lineNumbersMode"
          :items="lineNumberItems"
          value-key="value"
          size="xs"
          class="w-28"
        />
      </UFormField>
      <UFormField
        label="Whitespace"
        size="xs"
      >
        <USelect
          v-model="renderWhitespace"
          :items="whitespaceItems"
          value-key="value"
          size="xs"
          class="w-28"
        />
      </UFormField>
      <USwitch
        v-model="folding"
        label="Folding"
        size="xs"
      />
      <USwitch
        v-model="indentGuides"
        label="Indent guides"
        size="xs"
      />
      <USwitch
        v-model="quickSuggestions"
        label="Quick suggestions"
        size="xs"
      />
      <USwitch
        v-model="dimMode"
        label="Dim"
        size="xs"
      />
      <USwitch
        v-model="oledMode"
        label="OLED"
        size="xs"
      />
      <UButton
        label="Remount"
        icon="i-lucide-rotate-ccw"
        color="neutral"
        variant="subtle"
        size="xs"
        @click="mount"
      />
    </div>

    <div
      ref="host"
      class="min-h-0 flex-1 overflow-hidden rounded-md border border-default"
    />

    <footer class="flex flex-wrap gap-4 font-mono text-xs text-muted">
      <span>mounts: {{ mounts }}</span>
      <span>language: {{ activeLanguage }}</span>
      <span>doc length: {{ docLength }}</span>
      <span>registry length: {{ registryLength }}</span>
      <span>open docs: {{ openDocs.join(', ') || 'none' }}</span>
      <span>themed views: {{ themedViews }}</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
/**
 * Scratch harness for the CodeMirror foundation (WS15-1) — **temporary**.
 *
 * Open it from the `+` panel menu ("CM Lab") or the command palette. It exists
 * to verify the three claims the foundation makes that a unit test cannot:
 * settings changes reconfigure a *live* view; the view is never recreated while
 * they do (the mount counter only ticks when you press Remount); and the
 * `ResizeObserver` keeps the editor measured as the Dockview group is dragged.
 *
 * Delete this panel, its `PanelHost` registration and its `PANEL_METADATA`
 * entry in WS15-10 alongside the Monaco rip-out.
 */
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type WritableComputedRef
} from 'vue'
import type { SettingsSchema } from '@shared/settings/schema'
import { createEditor, type EditorHandle } from '@renderer/codemirror'
import { LANGUAGE_IDS, type LanguageId } from '@renderer/codemirror/languages'
import { getDocForPath, registeredPaths } from '@renderer/codemirror/docRegistry'
import { PALETTE_ITEMS, registeredViewCount } from '@renderer/codemirror/theme'
import { useSettingsStore } from '@renderer/stores/settings'

const settings = useSettingsStore()

const host = ref<HTMLElement | null>(null)
const handle = shallowRef<EditorHandle | null>(null)
const mounts = ref(0)
const docLength = ref(0)

const SAMPLES: Record<string, { path: string; content: string }> = {
  typescript: {
    path: '/cm-lab/sample.ts',
    content: [
      "import { EditorView } from '@codemirror/view'",
      '',
      'interface Panel {',
      '  id: string',
      '  view: EditorView',
      '}',
      '',
      'export function focus(panel: Panel): void {',
      '  // Try: change the font size, toggle wrap, change tab size —',
      '  // the mount count below must not move.',
      '  panel.view.focus()',
      '}',
      ''
    ].join('\n')
  },
  vue: {
    path: '/cm-lab/sample.vue',
    content: ['<template>', '  <div class="p-4">{{ msg }}</div>', '</template>', ''].join('\n')
  },
  rust: {
    path: '/cm-lab/sample.rs',
    content: ['fn main() {', '    println!("hello from rust");', '}', ''].join('\n')
  },
  markdown: {
    path: '/cm-lab/sample.md',
    content: ['# Heading', '', 'Some *markdown* with a [[wikilink]].', ''].join('\n')
  },
  shell: {
    path: '/cm-lab/sample.sh',
    content: ['#!/usr/bin/env bash', 'set -euo pipefail', 'echo "hello"', ''].join('\n')
  }
}

const sample = ref<keyof typeof SAMPLES>('typescript')
const sampleItems = Object.keys(SAMPLES).map((value) => ({ label: value, value }))
const languageItems = LANGUAGE_IDS.map((value) => ({ label: value, value }))
/** Mirrors the handle's language — the handle itself is not reactive. */
const activeLanguage = ref<LanguageId>('typescript')

function mount(): void {
  if (!host.value) return

  const { path, content } = SAMPLES[sample.value]
  // Read before destroying: the last release drops the registry entry, so a
  // remount would otherwise reseed from the pristine sample. Carrying the edits
  // across is the point — it is what the store relies on when a tab reopens.
  const carried = getDocForPath(path)?.doc.toString()
  handle.value?.destroy()

  handle.value = createEditor({
    parent: host.value,
    path,
    doc: carried ?? content,
    onChange: (doc) => {
      docLength.value = doc.length
    }
  })
  mounts.value += 1
  activeLanguage.value = handle.value.languageId
  docLength.value = handle.value.view.state.doc.length
}

/** Force a grammar to exercise lazy loading + `setLanguage` on a live view. */
async function overrideLanguage(id: LanguageId): Promise<void> {
  activeLanguage.value = id
  await handle.value?.setLanguage(id)
}

onMounted(mount)
watch(sample, () => mount())

onBeforeUnmount(() => handle.value?.destroy())

// ── Settings controls ──────────────────────────────────────────────────────
type SettingsKey = Parameters<typeof settings.get>[0]

function setting<K extends SettingsKey>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settings.get(key),
    set: (value) => void settings.set(key, value)
  })
}

const syntaxPalette = setting('editor.syntaxPalette')
const fontSize = setting('editor.fontSize')
const tabSize = setting('editor.tabSize')
const lineHeight = setting('editor.lineHeight')
const wordWrap = setting('editor.wordWrap')
const lineNumbersMode = setting('editor.lineNumbers')
const renderWhitespace = setting('editor.renderWhitespace')
const folding = setting('editor.folding')
const indentGuides = setting('editor.guides.indentation')
const quickSuggestions = setting('editor.quickSuggestions')

const wrapItems = [
  { label: 'off', value: 'off' },
  { label: 'on', value: 'on' },
  { label: 'bounded', value: 'bounded' }
]
const lineNumberItems = [
  { label: 'on', value: 'on' },
  { label: 'off', value: 'off' },
  { label: 'relative', value: 'relative' }
]
const whitespaceItems = [
  { label: 'none', value: 'none' },
  { label: 'boundary', value: 'boundary' },
  { label: 'all', value: 'all' }
]

// Appearance toggles live in the Appearance tab, but the whole point of this
// harness is checking that a palette change reaches a *live* view — so mirror
// the two that drive the theme variant here.
const oledMode = setting('appearance.oledMode')
const dimMode = setting('appearance.dimMode')

/** Registry leaks show up here: destroying a view must decrement this. */
const themedViews = computed(() => {
  void mounts.value
  return registeredViewCount()
})

const openDocs = computed(() => {
  void docLength.value
  void mounts.value
  return registeredPaths()
})
const registryLength = computed(() => {
  const path = SAMPLES[sample.value].path
  void docLength.value
  return getDocForPath(path)?.doc.length ?? 0
})
</script>
