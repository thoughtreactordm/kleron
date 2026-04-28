<template>
  <SettingsSection
    label="Editor"
    description="Monaco editor display, cursor, and behavior settings."
  >
    <div class="space-y-8">
      <!-- Font -->
      <div v-show="fontGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Font</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.fontFamily')"
            label="Font Family"
            description="Font stack used in the code editor."
          >
            <UInput
              v-model="fontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.fontSize')"
            label="Font Size"
            description="Editor font size in pixels (8–32)."
          >
            <UInput
              v-model.number="fontSize"
              type="number"
              :min="8"
              :max="32"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.fontLigatures')"
            label="Font Ligatures"
            description="Enable ligatures for fonts that support them (e.g. Fira Code, JetBrains Mono)."
          >
            <USwitch v-model="fontLigatures" />
          </UFormField>

          <UFormField
            v-show="vis('editor.theme')"
            label="Color Theme"
            description="Monaco editor color theme."
          >
            <USelect
              v-model="theme"
              :items="MONACO_THEMES"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Display -->
      <div v-show="displayGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Display</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.minimap')"
            label="Minimap"
            description="Show the code minimap on the right side."
          >
            <USwitch v-model="minimap" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordWrap')"
            label="Word Wrap"
            description="How long lines wrap in the editor."
          >
            <USelect
              v-model="wordWrap"
              :items="WORD_WRAP_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.lineNumbers')"
            label="Line Numbers"
            description="Line number display mode."
          >
            <USelect
              v-model="lineNumbers"
              :items="LINE_NUMBERS_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.renderWhitespace')"
            label="Render Whitespace"
            description="When to render whitespace characters."
          >
            <USelect
              v-model="renderWhitespace"
              :items="RENDER_WHITESPACE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.smoothScrolling')"
            label="Smooth Scrolling"
            description="Animate scrolling in the editor."
          >
            <USwitch v-model="smoothScrolling" />
          </UFormField>

          <UFormField
            v-show="vis('editor.stickyScroll')"
            label="Sticky Scroll"
            description="Show sticky class/function scope headers while scrolling."
          >
            <USwitch v-model="stickyScroll" />
          </UFormField>
        </div>
      </div>

      <!-- Cursor -->
      <div v-show="cursorGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Cursor</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.cursorBlinking')"
            label="Cursor Blinking"
            description="Cursor animation style."
          >
            <USelect
              v-model="cursorBlinking"
              :items="CURSOR_BLINKING_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.cursorStyle')"
            label="Cursor Style"
            description="Cursor shape."
          >
            <USelect
              v-model="cursorStyle"
              :items="CURSOR_STYLE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Behavior -->
      <div v-show="behaviorGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Behavior</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.tabSize')"
            label="Tab Size"
            description="Number of spaces per tab stop (1–8)."
          >
            <UInput
              v-model.number="tabSize"
              type="number"
              :min="1"
              :max="8"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.insertSpaces')"
            label="Insert Spaces"
            description="Insert spaces instead of a tab character when pressing Tab."
          >
            <USwitch v-model="insertSpaces" />
          </UFormField>

          <UFormField
            v-show="vis('editor.bracketPairColorization')"
            label="Bracket Pair Colorization"
            description="Colorize matching bracket pairs."
          >
            <USwitch v-model="bracketPairColorization" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.indentation')"
            label="Indentation Guides"
            description="Show indentation guide lines."
          >
            <USwitch v-model="guidesIndentation" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.bracketPairs')"
            label="Bracket Pair Guides"
            description="Show bracket pair guide lines."
          >
            <USwitch v-model="guidesBracketPairs" />
          </UFormField>

          <UFormField
            v-show="vis('editor.folding')"
            label="Code Folding"
            description="Enable code folding in the gutter."
          >
            <USwitch v-model="folding" />
          </UFormField>

          <UFormField
            v-show="vis('editor.linkedEditing')"
            label="Linked Editing"
            description="Edit matching HTML/XML tags simultaneously."
          >
            <USwitch v-model="linkedEditing" />
          </UFormField>
        </div>
      </div>

      <!-- Formatting -->
      <div v-show="vis('editor.formatter')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Formatting</p>
        <div class="space-y-4">
          <UFormField
            label="Formatter"
            description="Code formatter engine. Prettier is stable and widely used. Biome is faster with better Vue SFC support (experimental)."
          >
            <USelect
              v-model="formatter"
              :items="FORMATTER_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Auto-save -->
      <div v-show="autoSaveGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Auto-save</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.formatOnSave')"
            label="Format on Save"
            description="Auto-format the file on save (requires a language formatter)."
          >
            <USwitch v-model="formatOnSave" />
          </UFormField>

          <UFormField
            v-show="vis('editor.formatOnPaste')"
            label="Format on Paste"
            description="Auto-format content when pasting into the editor."
          >
            <USwitch v-model="formatOnPaste" />
          </UFormField>

          <UFormField
            v-show="vis('editor.autoSave')"
            label="Auto Save"
            description="When to automatically save dirty files."
          >
            <USelect
              v-model="autoSave"
              :items="AUTO_SAVE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-if="autoSave === 'afterDelay'"
            v-show="vis('editor.autoSaveDelay')"
            label="Auto Save Delay"
            description="Delay in milliseconds before auto-save triggers (100–60000)."
          >
            <UInput
              v-model.number="autoSaveDelay"
              type="number"
              :min="100"
              :max="60000"
              :step="100"
              class="w-32"
            />
          </UFormField>
        </div>
      </div>

      <!-- External Editor -->
      <div v-show="externalGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
          External Editor
        </p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.externalCommand')"
            label="Editor Command"
            description="Command used to open files (e.g. code, cursor, subl, zed). Leave blank to use the system default."
          >
            <UInput
              v-model="externalCommand"
              placeholder="e.g. code, cursor, subl, zed"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.externalArgs')"
            label="Editor Arguments"
            description="Argument template for opening at a specific line. Use {file} for the path and {line} for the line number."
          >
            <UInput
              v-model="externalArgs"
              placeholder="-g {file}:{line}"
              class="w-full font-mono"
            />
          </UFormField>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { MONACO_THEMES } from '@renderer/monaco'
import type { SettingsSchema } from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const fontGroupVisible = computed(() =>
  ['editor.fontFamily', 'editor.fontSize', 'editor.fontLigatures', 'editor.theme'].some(vis)
)
const displayGroupVisible = computed(() =>
  [
    'editor.minimap',
    'editor.wordWrap',
    'editor.lineNumbers',
    'editor.renderWhitespace',
    'editor.smoothScrolling',
    'editor.stickyScroll'
  ].some(vis)
)
const cursorGroupVisible = computed(() => ['editor.cursorBlinking', 'editor.cursorStyle'].some(vis))
const behaviorGroupVisible = computed(() =>
  [
    'editor.tabSize',
    'editor.insertSpaces',
    'editor.bracketPairColorization',
    'editor.guides.indentation',
    'editor.guides.bracketPairs',
    'editor.folding',
    'editor.linkedEditing'
  ].some(vis)
)
const autoSaveGroupVisible = computed(() =>
  ['editor.formatOnSave', 'editor.formatOnPaste', 'editor.autoSave', 'editor.autoSaveDelay'].some(
    vis
  )
)
const externalGroupVisible = computed(() =>
  ['editor.externalCommand', 'editor.externalArgs'].some(vis)
)

const settingsStore = useSettingsStore()

const WORD_WRAP_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
  { label: 'Bounded', value: 'bounded' }
]

const LINE_NUMBERS_ITEMS = [
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' },
  { label: 'Relative', value: 'relative' }
]

const RENDER_WHITESPACE_ITEMS = [
  { label: 'None', value: 'none' },
  { label: 'Boundary', value: 'boundary' },
  { label: 'All', value: 'all' }
]

const CURSOR_BLINKING_ITEMS = [
  { label: 'Blink', value: 'blink' },
  { label: 'Smooth', value: 'smooth' },
  { label: 'Phase', value: 'phase' },
  { label: 'Expand', value: 'expand' },
  { label: 'Solid', value: 'solid' }
]

const CURSOR_STYLE_ITEMS = [
  { label: 'Line', value: 'line' },
  { label: 'Block', value: 'block' },
  { label: 'Underline', value: 'underline' }
]

const AUTO_SAVE_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'After Delay', value: 'afterDelay' },
  { label: 'On Focus Change', value: 'onFocusChange' }
]

const FORMATTER_ITEMS = [
  { label: 'Prettier', value: 'prettier' },
  { label: 'Biome', value: 'biome' }
]

const fontFamily = computed({
  get: () => settingsStore.get('editor.fontFamily'),
  set: (v: string) => settingsStore.set('editor.fontFamily', v)
})

const fontSize = computed({
  get: () => settingsStore.get('editor.fontSize'),
  set: (v: number) => settingsStore.set('editor.fontSize', v)
})

const fontLigatures = computed({
  get: () => settingsStore.get('editor.fontLigatures'),
  set: (v: boolean) => settingsStore.set('editor.fontLigatures', v)
})

const theme = computed({
  get: () => settingsStore.get('editor.theme'),
  set: (v: string) => settingsStore.set('editor.theme', v)
})

const minimap = computed({
  get: () => settingsStore.get('editor.minimap'),
  set: (v: boolean) => settingsStore.set('editor.minimap', v)
})

const wordWrap = computed({
  get: () => settingsStore.get('editor.wordWrap'),
  set: (v: string) => settingsStore.set('editor.wordWrap', v as SettingsSchema['editor.wordWrap'])
})

const lineNumbers = computed({
  get: () => settingsStore.get('editor.lineNumbers'),
  set: (v: string) =>
    settingsStore.set('editor.lineNumbers', v as SettingsSchema['editor.lineNumbers'])
})

const renderWhitespace = computed({
  get: () => settingsStore.get('editor.renderWhitespace'),
  set: (v: string) =>
    settingsStore.set('editor.renderWhitespace', v as SettingsSchema['editor.renderWhitespace'])
})

const smoothScrolling = computed({
  get: () => settingsStore.get('editor.smoothScrolling'),
  set: (v: boolean) => settingsStore.set('editor.smoothScrolling', v)
})

const stickyScroll = computed({
  get: () => settingsStore.get('editor.stickyScroll'),
  set: (v: boolean) => settingsStore.set('editor.stickyScroll', v)
})

const cursorBlinking = computed({
  get: () => settingsStore.get('editor.cursorBlinking'),
  set: (v: string) =>
    settingsStore.set('editor.cursorBlinking', v as SettingsSchema['editor.cursorBlinking'])
})

const cursorStyle = computed({
  get: () => settingsStore.get('editor.cursorStyle'),
  set: (v: string) =>
    settingsStore.set('editor.cursorStyle', v as SettingsSchema['editor.cursorStyle'])
})

const tabSize = computed({
  get: () => settingsStore.get('editor.tabSize'),
  set: (v: number) => settingsStore.set('editor.tabSize', v)
})

const insertSpaces = computed({
  get: () => settingsStore.get('editor.insertSpaces'),
  set: (v: boolean) => settingsStore.set('editor.insertSpaces', v)
})

const bracketPairColorization = computed({
  get: () => settingsStore.get('editor.bracketPairColorization'),
  set: (v: boolean) => settingsStore.set('editor.bracketPairColorization', v)
})

const guidesIndentation = computed({
  get: () => settingsStore.get('editor.guides.indentation'),
  set: (v: boolean) => settingsStore.set('editor.guides.indentation', v)
})

const guidesBracketPairs = computed({
  get: () => settingsStore.get('editor.guides.bracketPairs'),
  set: (v: boolean) => settingsStore.set('editor.guides.bracketPairs', v)
})

const folding = computed({
  get: () => settingsStore.get('editor.folding'),
  set: (v: boolean) => settingsStore.set('editor.folding', v)
})

const linkedEditing = computed({
  get: () => settingsStore.get('editor.linkedEditing'),
  set: (v: boolean) => settingsStore.set('editor.linkedEditing', v)
})

const formatOnSave = computed({
  get: () => settingsStore.get('editor.formatOnSave'),
  set: (v: boolean) => settingsStore.set('editor.formatOnSave', v)
})

const formatOnPaste = computed({
  get: () => settingsStore.get('editor.formatOnPaste'),
  set: (v: boolean) => settingsStore.set('editor.formatOnPaste', v)
})

const formatter = computed({
  get: () => settingsStore.get('editor.formatter'),
  set: (v: string) => settingsStore.set('editor.formatter', v as 'prettier' | 'biome')
})

const autoSave = computed({
  get: () => settingsStore.get('editor.autoSave'),
  set: (v: string) => settingsStore.set('editor.autoSave', v as SettingsSchema['editor.autoSave'])
})

const autoSaveDelay = computed({
  get: () => settingsStore.get('editor.autoSaveDelay'),
  set: (v: number) => settingsStore.set('editor.autoSaveDelay', v)
})

const externalCommand = computed({
  get: () => settingsStore.get('editor.externalCommand') as string,
  set: (v: string) => settingsStore.set('editor.externalCommand', v)
})

const externalArgs = computed({
  get: () => settingsStore.get('editor.externalArgs') as string,
  set: (v: string) => settingsStore.set('editor.externalArgs', v)
})
</script>
