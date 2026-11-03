<template>
  <SettingsSection section="editor">
    <div class="space-y-8">
      <!-- Font -->
      <div v-show="fontGroupVisible">
        <p class="type-section-label text-muted mb-4">Font</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.fontFamily')"
            :label="label('editor.fontFamily')"
            description="Font stack used in the code editor."
          >
            <UInput
              v-model="fontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.fontSize')"
            :label="label('editor.fontSize')"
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
            :label="label('editor.fontLigatures')"
            description="Enable ligatures for fonts that support them (e.g. Fira Code, JetBrains Mono)."
          >
            <USwitch v-model="fontLigatures" />
          </UFormField>

          <UFormField
            v-show="vis('editor.syntaxPalette')"
            :label="label('editor.syntaxPalette')"
            :description="syntaxPaletteDescription"
          >
            <USelect
              v-model="syntaxPalette"
              :items="PALETTE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Display -->
      <div v-show="displayGroupVisible">
        <p class="type-section-label text-muted mb-4">Display</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.diffLayout')"
            :label="label('editor.diffLayout')"
            description="How new diff tabs open. Each tab can still be toggled on its own."
          >
            <USelect
              v-model="diffLayout"
              :items="DIFF_LAYOUT_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.reviewExternalChanges')"
            :label="label('editor.reviewExternalChanges')"
            description="When an agent or another program changes a file you have open, show the changes as a diff you can keep or revert."
          >
            <USwitch v-model="reviewExternalChanges" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordWrap')"
            :label="label('editor.wordWrap')"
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
            :label="label('editor.lineNumbers')"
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
            :label="label('editor.renderWhitespace')"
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
            v-show="vis('editor.renderLineHighlight')"
            :label="label('editor.renderLineHighlight')"
            description="How the line containing the cursor is highlighted."
          >
            <USelect
              v-model="renderLineHighlight"
              :items="RENDER_LINE_HIGHLIGHT_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.lineHeight')"
            :label="label('editor.lineHeight')"
            description="Line height in pixels (0 = derive from font size)."
          >
            <UInput
              v-model.number="lineHeight"
              type="number"
              :min="0"
              :max="80"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.scrollBeyondLastLine')"
            :label="label('editor.scrollBeyondLastLine')"
            description="Allow scrolling past the final line of the file."
          >
            <USwitch v-model="scrollBeyondLastLine" />
          </UFormField>

          <UFormField
            v-show="vis('editor.padding.top')"
            :label="label('editor.padding.top')"
            description="Padding above the first line, in pixels (0–100)."
          >
            <UInput
              v-model.number="paddingTop"
              type="number"
              :min="0"
              :max="100"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.padding.bottom')"
            :label="label('editor.padding.bottom')"
            description="Padding below the last line, in pixels (0–100)."
          >
            <UInput
              v-model.number="paddingBottom"
              type="number"
              :min="0"
              :max="100"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.cursorBlinking')"
            :label="label('editor.cursorBlinking')"
            description="Whether the cursor blinks or stays solid."
          >
            <USelect
              v-model="cursorBlinking"
              :items="CURSOR_BLINKING_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Behavior -->
      <div v-show="behaviorGroupVisible">
        <p class="type-section-label text-muted mb-4">Behavior</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.tabSize')"
            :label="label('editor.tabSize')"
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
            :label="label('editor.insertSpaces')"
            description="Insert spaces instead of a tab character when pressing Tab."
          >
            <USwitch v-model="insertSpaces" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.indentation')"
            :label="label('editor.guides.indentation')"
            description="Show indentation guide lines."
          >
            <USwitch v-model="guidesIndentation" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.indentationColors')"
            :label="label('editor.guides.indentationColors')"
            description="Give each nesting level its own guide colour."
          >
            <USwitch
              v-model="guidesIndentationColors"
              :disabled="!guidesIndentation"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.folding')"
            :label="label('editor.folding')"
            description="Enable code folding in the gutter."
          >
            <USwitch v-model="folding" />
          </UFormField>

          <UFormField
            v-show="vis('editor.autoClosingPairs')"
            :label="label('editor.autoClosingPairs')"
            description="Automatically insert the closing bracket or quote as you type."
          >
            <USwitch v-model="autoClosingPairs" />
          </UFormField>

          <UFormField
            v-show="vis('editor.matchBrackets')"
            :label="label('editor.matchBrackets')"
            description="Highlight the bracket matching the one at the cursor."
          >
            <USwitch v-model="matchBrackets" />
          </UFormField>
        </div>
      </div>

      <!-- Formatting -->
      <div v-show="formattingGroupVisible">
        <p class="type-section-label text-muted mb-4">Formatting</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.formatter')"
            :label="label('editor.formatter')"
            description="Code formatter engine. Prettier is stable and widely used. Biome is faster with better Vue SFC support (experimental)."
          >
            <USelect
              v-model="formatter"
              :items="FORMATTER_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.formatOnSave')"
            :label="label('editor.formatOnSave')"
            description="Auto-format the file on save (requires a language formatter)."
          >
            <USwitch v-model="formatOnSave" />
          </UFormField>

          <UFormField
            v-show="vis('editor.formatOnPaste')"
            :label="label('editor.formatOnPaste')"
            description="Auto-format content when pasting into the editor."
          >
            <USwitch v-model="formatOnPaste" />
          </UFormField>
        </div>
      </div>

      <!-- Auto-save -->
      <div v-show="autoSaveGroupVisible">
        <p class="type-section-label text-muted mb-4">Auto Save</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.autoSave')"
            :label="label('editor.autoSave')"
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
            :label="label('editor.autoSaveDelay')"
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
        <p class="type-section-label text-muted mb-4">External Editor</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.externalCommand')"
            :label="label('editor.externalCommand')"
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
            :label="label('editor.externalArgs')"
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
import { PALETTE_ITEMS, getPalette } from '@renderer/codemirror/theme'
import type { SettingsSchema } from '@shared/settings/schema'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const fontGroupVisible = computed(() =>
  ['editor.fontFamily', 'editor.fontSize', 'editor.fontLigatures', 'editor.syntaxPalette'].some(vis)
)
const displayGroupVisible = computed(() =>
  [
    'editor.diffLayout',
    'editor.reviewExternalChanges',
    'editor.wordWrap',
    'editor.lineNumbers',
    'editor.renderWhitespace',
    'editor.renderLineHighlight',
    'editor.scrollBeyondLastLine',
    'editor.lineHeight',
    'editor.padding.top',
    'editor.padding.bottom',
    'editor.cursorBlinking'
  ].some(vis)
)
const behaviorGroupVisible = computed(() =>
  [
    'editor.tabSize',
    'editor.insertSpaces',
    'editor.guides.indentation',
    'editor.guides.indentationColors',
    'editor.folding',
    'editor.autoClosingPairs',
    'editor.matchBrackets'
  ].some(vis)
)
const formattingGroupVisible = computed(() =>
  ['editor.formatter', 'editor.formatOnSave', 'editor.formatOnPaste'].some(vis)
)
const autoSaveGroupVisible = computed(() => ['editor.autoSave', 'editor.autoSaveDelay'].some(vis))
const externalGroupVisible = computed(() =>
  ['editor.externalCommand', 'editor.externalArgs'].some(vis)
)

const settingsStore = useSettingsStore()

const WORD_WRAP_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' }
]

const DIFF_LAYOUT_ITEMS = [
  { label: 'Inline', value: 'inline' },
  { label: 'Side by Side', value: 'sideBySide' }
]

const LINE_NUMBERS_ITEMS = [
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' },
  { label: 'Relative', value: 'relative' }
]

const RENDER_WHITESPACE_ITEMS = [
  { label: 'None', value: 'none' },
  { label: 'Trailing', value: 'trailing' },
  { label: 'All', value: 'all' }
]

const CURSOR_BLINKING_ITEMS = [
  { label: 'Blink', value: 'blink' },
  { label: 'Solid', value: 'solid' }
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

const RENDER_LINE_HIGHLIGHT_ITEMS = [
  { label: 'None', value: 'none' },
  { label: 'Gutter', value: 'gutter' },
  { label: 'Line', value: 'line' },
  { label: 'All', value: 'all' }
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

const syntaxPalette = computed({
  get: () => settingsStore.get('editor.syntaxPalette'),
  set: (v: string) => settingsStore.set('editor.syntaxPalette', v)
})

// Each palette explains itself — surface the selected one rather than a generic
// blurb, so the trade-off (Signal relies least on colour vision, Kiln drops cool
// hues entirely) is visible at the moment of choosing.
const syntaxPaletteDescription = computed(() => getPalette(syntaxPalette.value).description)

const diffLayout = computed({
  get: () => settingsStore.get('editor.diffLayout'),
  set: (v: string) =>
    settingsStore.set('editor.diffLayout', v as SettingsSchema['editor.diffLayout'])
})

const reviewExternalChanges = computed({
  get: () => settingsStore.get('editor.reviewExternalChanges'),
  set: (v: boolean) => settingsStore.set('editor.reviewExternalChanges', v)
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

const cursorBlinking = computed({
  get: () => settingsStore.get('editor.cursorBlinking'),
  set: (v: string) =>
    settingsStore.set('editor.cursorBlinking', v as SettingsSchema['editor.cursorBlinking'])
})

const tabSize = computed({
  get: () => settingsStore.get('editor.tabSize'),
  set: (v: number) => settingsStore.set('editor.tabSize', v)
})

const insertSpaces = computed({
  get: () => settingsStore.get('editor.insertSpaces'),
  set: (v: boolean) => settingsStore.set('editor.insertSpaces', v)
})

const guidesIndentation = computed({
  get: () => settingsStore.get('editor.guides.indentation'),
  set: (v: boolean) => settingsStore.set('editor.guides.indentation', v)
})

const guidesIndentationColors = computed({
  get: () => settingsStore.get('editor.guides.indentationColors'),
  set: (v: boolean) => settingsStore.set('editor.guides.indentationColors', v)
})

const folding = computed({
  get: () => settingsStore.get('editor.folding'),
  set: (v: boolean) => settingsStore.set('editor.folding', v)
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

const renderLineHighlight = computed({
  get: () => settingsStore.get('editor.renderLineHighlight'),
  set: (v: string) =>
    settingsStore.set(
      'editor.renderLineHighlight',
      v as SettingsSchema['editor.renderLineHighlight']
    )
})

const lineHeight = computed({
  get: () => settingsStore.get('editor.lineHeight'),
  set: (v: number) => settingsStore.set('editor.lineHeight', v)
})

const scrollBeyondLastLine = computed({
  get: () => settingsStore.get('editor.scrollBeyondLastLine'),
  set: (v: boolean) => settingsStore.set('editor.scrollBeyondLastLine', v)
})

const paddingTop = computed({
  get: () => settingsStore.get('editor.padding.top'),
  set: (v: number) => settingsStore.set('editor.padding.top', v)
})

const paddingBottom = computed({
  get: () => settingsStore.get('editor.padding.bottom'),
  set: (v: number) => settingsStore.set('editor.padding.bottom', v)
})

const autoClosingPairs = computed({
  get: () => settingsStore.get('editor.autoClosingPairs'),
  set: (v: boolean) => settingsStore.set('editor.autoClosingPairs', v)
})

const matchBrackets = computed({
  get: () => settingsStore.get('editor.matchBrackets'),
  set: (v: boolean) => settingsStore.set('editor.matchBrackets', v)
})
</script>
