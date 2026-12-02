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
            :description="desc('editor.fontFamily')"
          >
            <UInput
              v-model="fontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.fontSize')"
            :label="label('editor.fontSize')"
            :description="desc('editor.fontSize')"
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
            :description="desc('editor.fontLigatures')"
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
            :description="desc('editor.diffLayout')"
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
            :description="desc('editor.reviewExternalChanges')"
          >
            <USwitch v-model="reviewExternalChanges" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordWrap')"
            :label="label('editor.wordWrap')"
            :description="desc('editor.wordWrap')"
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
            :description="desc('editor.lineNumbers')"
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
            :description="desc('editor.renderWhitespace')"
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
            :description="desc('editor.renderLineHighlight')"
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
            :description="desc('editor.lineHeight')"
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
            :description="desc('editor.scrollBeyondLastLine')"
          >
            <USwitch v-model="scrollBeyondLastLine" />
          </UFormField>

          <UFormField
            v-show="vis('editor.padding.top')"
            :label="label('editor.padding.top')"
            :description="desc('editor.padding.top')"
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
            :description="desc('editor.padding.bottom')"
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
            :description="desc('editor.cursorBlinking')"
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
            :description="desc('editor.tabSize')"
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
            :description="desc('editor.insertSpaces')"
          >
            <USwitch v-model="insertSpaces" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.indentation')"
            :label="label('editor.guides.indentation')"
            :description="desc('editor.guides.indentation')"
          >
            <USwitch v-model="guidesIndentation" />
          </UFormField>

          <UFormField
            v-show="vis('editor.guides.indentationColors')"
            :label="label('editor.guides.indentationColors')"
            :description="desc('editor.guides.indentationColors')"
          >
            <USwitch
              v-model="guidesIndentationColors"
              :disabled="!guidesIndentation"
            />
          </UFormField>

          <UFormField
            v-show="vis('editor.folding')"
            :label="label('editor.folding')"
            :description="desc('editor.folding')"
          >
            <USwitch v-model="folding" />
          </UFormField>

          <UFormField
            v-show="vis('editor.autoClosingPairs')"
            :label="label('editor.autoClosingPairs')"
            :description="desc('editor.autoClosingPairs')"
          >
            <USwitch v-model="autoClosingPairs" />
          </UFormField>

          <UFormField
            v-show="vis('editor.matchBrackets')"
            :label="label('editor.matchBrackets')"
            :description="desc('editor.matchBrackets')"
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
            :description="desc('editor.formatter')"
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
            :description="desc('editor.formatOnSave')"
          >
            <USwitch v-model="formatOnSave" />
          </UFormField>

          <UFormField
            v-show="vis('editor.formatOnPaste')"
            :label="label('editor.formatOnPaste')"
            :description="desc('editor.formatOnPaste')"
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
            :description="desc('editor.autoSave')"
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
            :description="desc('editor.autoSaveDelay')"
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
            :description="desc('editor.externalCommand')"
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
            :description="desc('editor.externalArgs')"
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
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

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

const fontFamily = settingModel('editor.fontFamily')
const fontSize = settingModel('editor.fontSize')
const fontLigatures = settingModel('editor.fontLigatures')
const syntaxPalette = settingModel('editor.syntaxPalette')

// Each palette explains itself — surface the selected one rather than a generic
// blurb, so the trade-off (Signal relies least on colour vision, Kiln drops cool
// hues entirely) is visible at the moment of choosing.
const syntaxPaletteDescription = computed(() => getPalette(syntaxPalette.value).description)

const diffLayout = settingModel('editor.diffLayout')
const reviewExternalChanges = settingModel('editor.reviewExternalChanges')
const wordWrap = settingModel('editor.wordWrap')
const lineNumbers = settingModel('editor.lineNumbers')
const renderWhitespace = settingModel('editor.renderWhitespace')
const cursorBlinking = settingModel('editor.cursorBlinking')
const tabSize = settingModel('editor.tabSize')
const insertSpaces = settingModel('editor.insertSpaces')
const guidesIndentation = settingModel('editor.guides.indentation')
const guidesIndentationColors = settingModel('editor.guides.indentationColors')
const folding = settingModel('editor.folding')
const formatOnSave = settingModel('editor.formatOnSave')
const formatOnPaste = settingModel('editor.formatOnPaste')

const formatter = computed({
  get: () => settingsStore.get('editor.formatter'),
  set: (v: string) => settingsStore.set('editor.formatter', v as 'prettier' | 'biome')
})

const autoSave = settingModel('editor.autoSave')
const autoSaveDelay = settingModel('editor.autoSaveDelay')
const externalCommand = settingModel('editor.externalCommand')
const externalArgs = settingModel('editor.externalArgs')
const renderLineHighlight = settingModel('editor.renderLineHighlight')
const lineHeight = settingModel('editor.lineHeight')
const scrollBeyondLastLine = settingModel('editor.scrollBeyondLastLine')
const paddingTop = settingModel('editor.padding.top')
const paddingBottom = settingModel('editor.padding.bottom')
const autoClosingPairs = settingModel('editor.autoClosingPairs')
const matchBrackets = settingModel('editor.matchBrackets')
</script>
