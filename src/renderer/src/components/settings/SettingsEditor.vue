<template>
  <SettingsSection
    label="Editor"
    description="Code editor display, cursor, and behavior settings."
  >
    <div class="space-y-8">
      <!-- Font -->
      <div v-show="fontGroupVisible">
        <p class="type-section-label text-muted mb-4">Font</p>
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
            v-show="vis('editor.syntaxPalette')"
            label="Syntax Palette"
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
            label="Diff Layout"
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
            v-show="vis('editor.renderLineHighlight')"
            label="Current Line Highlight"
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
            label="Line Height"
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
            label="Scroll Beyond Last Line"
            description="Allow scrolling past the final line of the file."
          >
            <USwitch v-model="scrollBeyondLastLine" />
          </UFormField>

          <UFormField
            v-show="vis('editor.padding.top')"
            label="Padding Top"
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
            label="Padding Bottom"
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
        </div>
      </div>

      <!-- Cursor -->
      <div v-show="cursorGroupVisible">
        <p class="type-section-label text-muted mb-4">Cursor</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.cursorBlinking')"
            label="Cursor Blinking"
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
            v-show="vis('editor.guides.indentation')"
            label="Indentation Guides"
            description="Show indentation guide lines."
          >
            <USwitch v-model="guidesIndentation" />
          </UFormField>

          <UFormField
            v-show="vis('editor.folding')"
            label="Code Folding"
            description="Enable code folding in the gutter."
          >
            <USwitch v-model="folding" />
          </UFormField>

          <UFormField
            v-show="vis('editor.autoClosingPairs')"
            label="Auto Closing Pairs"
            description="Automatically insert the closing bracket or quote as you type."
          >
            <USwitch v-model="autoClosingPairs" />
          </UFormField>

          <UFormField
            v-show="vis('editor.matchBrackets')"
            label="Match Brackets"
            description="Highlight the bracket matching the one at the cursor."
          >
            <USwitch v-model="matchBrackets" />
          </UFormField>
        </div>
      </div>

      <!-- IntelliSense -->
      <div v-show="intelliSenseGroupVisible">
        <p class="type-section-label text-muted mb-4">IntelliSense</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.quickSuggestions')"
            label="Quick Suggestions"
            description="Show autocomplete suggestions automatically while typing."
          >
            <USwitch v-model="quickSuggestions" />
          </UFormField>

          <UFormField
            v-show="vis('editor.suggestOnTriggerCharacters')"
            label="Suggest on Trigger Characters"
            description='Show suggestions when typing trigger characters such as ".".'
          >
            <USwitch v-model="suggestOnTriggerCharacters" />
          </UFormField>

          <UFormField
            v-show="vis('editor.acceptSuggestionOnEnter')"
            label="Accept Suggestion on Enter"
            description="Whether Enter accepts the selected suggestion instead of inserting a newline."
          >
            <USwitch v-model="acceptSuggestionOnEnter" />
          </UFormField>

          <UFormField
            v-show="vis('editor.tabCompletion')"
            label="Tab Completion"
            description="Whether Tab accepts the selected suggestion instead of indenting."
          >
            <USwitch v-model="tabCompletion" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordBasedSuggestions')"
            label="Word Based Suggestions"
            description="Offer completions drawn from words already in the document."
          >
            <USwitch v-model="wordBasedSuggestions" />
          </UFormField>

          <UFormField
            v-show="vis('editor.hover.enabled')"
            label="Hover Tooltips"
            description="Show hover tooltips with type information and documentation."
          >
            <USwitch v-model="hoverEnabled" />
          </UFormField>

          <UFormField
            v-if="hoverEnabled"
            v-show="vis('editor.hover.delay')"
            label="Hover Delay"
            description="Delay in milliseconds before the hover tooltip appears (0–2000)."
          >
            <UInput
              v-model.number="hoverDelay"
              type="number"
              :min="0"
              :max="2000"
              :step="50"
              class="w-32"
            />
          </UFormField>
        </div>
      </div>

      <!-- Language servers -->
      <div v-if="languageServerGroupVisible">
        <p class="type-section-label text-muted mb-4">Language Servers</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.lsp.enabled')"
            label="Language Servers"
            description="Run real language servers for supported files — completions, problems, hover documentation and go-to-definition."
          >
            <USwitch v-model="lspEnabled" />
          </UFormField>

          <template v-if="lspEnabled">
            <UFormField
              v-show="vis('editor.lsp.completions')"
              label="Server Completions"
              description="Include language-server suggestions in the completion popup."
            >
              <USwitch v-model="lspCompletions" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.diagnostics')"
              label="Problems"
              description="Underline errors and warnings the language server reports."
            >
              <USwitch v-model="lspDiagnostics" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.hover')"
              label="Server Hover Documentation"
              description="Ask the language server for type information when hovering a symbol. Requires Hover Tooltips above."
            >
              <USwitch v-model="lspHover" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.clickToDefinition')"
              label="Click to Definition"
              description="Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition. Holding the modifier underlines symbols the server can resolve."
            >
              <USwitch v-model="lspClickToDefinition" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.syncDelay')"
              label="Sync Delay"
              description="Quiet period in milliseconds before an edit is sent to the language server (0–2000). Requests you make yourself always carry the current text."
            >
              <UInput
                v-model.number="lspSyncDelay"
                type="number"
                :min="0"
                :max="2000"
                :step="50"
                class="w-32"
              />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.typescript')"
              label="TypeScript & JavaScript"
              description="Run a language server for .ts, .tsx, .js and .jsx files."
            >
              <USwitch v-model="lspTypescript" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.vue')"
              label="Vue"
              description="Run a language server for Vue single-file components."
            >
              <USwitch v-model="lspVue" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.rust')"
              label="Rust"
              description="Run rust-analyzer for Rust files."
            >
              <USwitch v-model="lspRust" />
            </UFormField>
          </template>
        </div>
      </div>

      <!-- Formatting -->
      <div v-show="vis('editor.formatter')">
        <p class="type-section-label text-muted mb-4">Formatting</p>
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
        <p class="type-section-label text-muted mb-4">Auto-save</p>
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
        <p class="type-section-label text-muted mb-4">External Editor</p>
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
import { PALETTE_ITEMS, getPalette } from '@renderer/codemirror/theme'
import type { SettingsSchema } from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const fontGroupVisible = computed(() =>
  ['editor.fontFamily', 'editor.fontSize', 'editor.fontLigatures', 'editor.syntaxPalette'].some(vis)
)
const displayGroupVisible = computed(() =>
  [
    'editor.diffLayout',
    'editor.wordWrap',
    'editor.lineNumbers',
    'editor.renderWhitespace',
    'editor.renderLineHighlight',
    'editor.scrollBeyondLastLine',
    'editor.lineHeight',
    'editor.padding.top',
    'editor.padding.bottom'
  ].some(vis)
)
const cursorGroupVisible = computed(() => vis('editor.cursorBlinking'))
const behaviorGroupVisible = computed(() =>
  [
    'editor.tabSize',
    'editor.insertSpaces',
    'editor.guides.indentation',
    'editor.folding',
    'editor.autoClosingPairs',
    'editor.matchBrackets'
  ].some(vis)
)
const intelliSenseGroupVisible = computed(() =>
  [
    'editor.quickSuggestions',
    'editor.suggestOnTriggerCharacters',
    'editor.acceptSuggestionOnEnter',
    'editor.tabCompletion',
    'editor.wordBasedSuggestions',
    'editor.hover.enabled',
    'editor.hover.delay'
  ].some(vis)
)
const languageServerGroupVisible = computed(() =>
  [
    'editor.lsp.enabled',
    'editor.lsp.completions',
    'editor.lsp.diagnostics',
    'editor.lsp.hover',
    'editor.lsp.clickToDefinition',
    'editor.lsp.syncDelay',
    'editor.lsp.typescript',
    'editor.lsp.vue',
    'editor.lsp.rust'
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

const quickSuggestions = computed({
  get: () => settingsStore.get('editor.quickSuggestions'),
  set: (v: boolean) => settingsStore.set('editor.quickSuggestions', v)
})

const suggestOnTriggerCharacters = computed({
  get: () => settingsStore.get('editor.suggestOnTriggerCharacters'),
  set: (v: boolean) => settingsStore.set('editor.suggestOnTriggerCharacters', v)
})

const acceptSuggestionOnEnter = computed({
  get: () => settingsStore.get('editor.acceptSuggestionOnEnter'),
  set: (v: boolean) => settingsStore.set('editor.acceptSuggestionOnEnter', v)
})

const tabCompletion = computed({
  get: () => settingsStore.get('editor.tabCompletion'),
  set: (v: boolean) => settingsStore.set('editor.tabCompletion', v)
})

const wordBasedSuggestions = computed({
  get: () => settingsStore.get('editor.wordBasedSuggestions'),
  set: (v: boolean) => settingsStore.set('editor.wordBasedSuggestions', v)
})

const hoverEnabled = computed({
  get: () => settingsStore.get('editor.hover.enabled'),
  set: (v: boolean) => settingsStore.set('editor.hover.enabled', v)
})

const lspEnabled = computed({
  get: () => settingsStore.get('editor.lsp.enabled'),
  set: (v: boolean) => settingsStore.set('editor.lsp.enabled', v)
})

const lspCompletions = computed({
  get: () => settingsStore.get('editor.lsp.completions'),
  set: (v: boolean) => settingsStore.set('editor.lsp.completions', v)
})

const lspDiagnostics = computed({
  get: () => settingsStore.get('editor.lsp.diagnostics'),
  set: (v: boolean) => settingsStore.set('editor.lsp.diagnostics', v)
})

const lspHover = computed({
  get: () => settingsStore.get('editor.lsp.hover'),
  set: (v: boolean) => settingsStore.set('editor.lsp.hover', v)
})

const lspClickToDefinition = computed({
  get: () => settingsStore.get('editor.lsp.clickToDefinition'),
  set: (v: boolean) => settingsStore.set('editor.lsp.clickToDefinition', v)
})

const lspSyncDelay = computed({
  get: () => settingsStore.get('editor.lsp.syncDelay'),
  set: (v: number) => settingsStore.set('editor.lsp.syncDelay', v)
})

const lspTypescript = computed({
  get: () => settingsStore.get('editor.lsp.typescript'),
  set: (v: boolean) => settingsStore.set('editor.lsp.typescript', v)
})

const lspVue = computed({
  get: () => settingsStore.get('editor.lsp.vue'),
  set: (v: boolean) => settingsStore.set('editor.lsp.vue', v)
})

const lspRust = computed({
  get: () => settingsStore.get('editor.lsp.rust'),
  set: (v: boolean) => settingsStore.set('editor.lsp.rust', v)
})

const hoverDelay = computed({
  get: () => settingsStore.get('editor.hover.delay'),
  set: (v: number) => settingsStore.set('editor.hover.delay', v)
})
</script>
