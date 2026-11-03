<template>
  <SettingsSection section="terminal">
    <div class="space-y-8">
      <!-- Font -->
      <div v-show="fontGroupVisible">
        <p class="type-section-label text-muted mb-4">Font &amp; Colors</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.fontFamily')"
            :label="label('terminal.fontFamily')"
            description="Font stack used in the terminal (separate from the editor)."
          >
            <UInput
              v-model="termFontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.fontSize')"
            :label="label('terminal.fontSize')"
            description="Terminal font size in pixels (8–24)."
          >
            <UInput
              v-model.number="termFontSize"
              type="number"
              :min="8"
              :max="24"
              :step="1"
              class="w-24"
            />
          </UFormField>

          <UFormField
            v-show="vis('appearance.terminalAnsiPalette')"
            :label="label('appearance.terminalAnsiPalette')"
            description="Curated 16-color palette for terminal output."
          >
            <USelect
              v-model="terminalAnsiPalette"
              :items="ANSI_PALETTE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Cursor -->
      <div v-show="cursorGroupVisible">
        <p class="type-section-label text-muted mb-4">Cursor</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.cursorBlink')"
            :label="label('terminal.cursorBlink')"
            description="Blink the terminal cursor."
          >
            <USwitch v-model="termCursorBlink" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.cursorStyle')"
            :label="label('terminal.cursorStyle')"
            description="Terminal cursor shape."
          >
            <USelect
              v-model="termCursorStyle"
              :items="TERMINAL_CURSOR_STYLE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Rendering -->
      <div v-show="renderingGroupVisible">
        <p class="type-section-label text-muted mb-4">Rendering</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.gpuAcceleration')"
            :label="label('terminal.gpuAcceleration')"
            description="Draw the terminal with WebGL. Scrolling and redraws stay on the GPU. If WebGL is unavailable, or the graphics context is lost, that terminal falls back to the standard renderer."
          >
            <USwitch v-model="termGpuAcceleration" />
          </UFormField>
        </div>
      </div>

      <!-- Behavior -->
      <div v-show="behaviorGroupVisible">
        <p class="type-section-label text-muted mb-4">Behavior</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.defaultShell')"
            :label="label('terminal.defaultShell')"
            description="Shell used when opening new terminals. Auto detects the platform default."
          >
            <USelect
              v-model="termDefaultShell"
              :items="TERMINAL_SHELL_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.defaultCwd')"
            :label="label('terminal.defaultCwd')"
            description="Where a new terminal opens. Active repo follows the Picker; PM root is the opened project folder. A tab's cwd is pinned once its shell starts."
          >
            <USelect
              v-model="termDefaultCwd"
              :items="WORKING_DIR_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.scrollback')"
            :label="label('terminal.scrollback')"
            description="Maximum number of lines retained in the terminal scrollback buffer (100–100000)."
          >
            <UInput
              v-model.number="termScrollback"
              type="number"
              :min="100"
              :max="100000"
              :step="100"
              class="w-32"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.copyOnSelect')"
            :label="label('terminal.copyOnSelect')"
            description="Automatically copy selected text to the clipboard."
          >
            <USwitch v-model="termCopyOnSelect" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.rightClickPaste')"
            :label="label('terminal.rightClickPaste')"
            description="Paste from the clipboard on right-click instead of opening the terminal menu. Shift+right-click still opens the menu."
          >
            <USwitch v-model="termRightClickPaste" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.shiftEnterNewline')"
            :label="label('terminal.shiftEnterNewline')"
            description="Send Shift+Enter as a newline escape sequence (for Claude Code and similar CLI apps)."
          >
            <USwitch v-model="termShiftEnterNewline" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.padding')"
            :label="label('terminal.padding')"
            description="Padding in pixels around the terminal content (0–32)."
          >
            <UInput
              v-model.number="termPadding"
              type="number"
              :min="0"
              :max="32"
              :step="4"
              class="w-24"
            />
          </UFormField>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import type { SettingsSchema } from '@shared/settings/schema'
import type { TerminalShellId } from '@shared/terminalShell'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const fontGroupVisible = computed(() =>
  ['terminal.fontFamily', 'terminal.fontSize', 'appearance.terminalAnsiPalette'].some(vis)
)
const cursorGroupVisible = computed(() =>
  ['terminal.cursorBlink', 'terminal.cursorStyle'].some(vis)
)
const renderingGroupVisible = computed(() => vis('terminal.gpuAcceleration'))
const behaviorGroupVisible = computed(() =>
  [
    'terminal.defaultShell',
    'terminal.defaultCwd',
    'terminal.scrollback',
    'terminal.copyOnSelect',
    'terminal.rightClickPaste',
    'terminal.shiftEnterNewline',
    'terminal.padding'
  ].some(vis)
)

const settingsStore = useSettingsStore()
const terminalStore = useTerminalStore()

const ANSI_PALETTE_ITEMS = [
  { label: 'Default', value: 'default' },
  { label: 'Solarized', value: 'solarized' },
  { label: 'One Dark', value: 'oneDark' },
  { label: 'Dracula', value: 'dracula' }
]

const terminalAnsiPalette = computed({
  get: () => settingsStore.get('appearance.terminalAnsiPalette'),
  set: (v: string) => settingsStore.set('appearance.terminalAnsiPalette', v)
})

const TERMINAL_CURSOR_STYLE_ITEMS = [
  { label: 'Block', value: 'block' },
  { label: 'Underline', value: 'underline' },
  { label: 'Bar', value: 'bar' }
]

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const TERMINAL_SHELL_ITEMS = computed(() => {
  const discovered = terminalStore.shells.map((shell) => ({
    label: shell.default ? `${shell.label} (default)` : shell.label,
    value: shell.id
  }))
  return [{ label: 'Auto', value: 'auto' }, ...discovered]
})

onMounted(() => {
  void terminalStore.loadShells()
})

const termFontFamily = computed({
  get: () => settingsStore.get('terminal.fontFamily'),
  set: (v: string) => settingsStore.set('terminal.fontFamily', v)
})

const termFontSize = computed({
  get: () => settingsStore.get('terminal.fontSize'),
  set: (v: number) => settingsStore.set('terminal.fontSize', v)
})

const termDefaultShell = computed({
  get: () => settingsStore.get('terminal.defaultShell'),
  set: (v: string) => settingsStore.set('terminal.defaultShell', v as TerminalShellId)
})

const termDefaultCwd = computed({
  get: () => settingsStore.get('terminal.defaultCwd'),
  set: (v: string) =>
    settingsStore.set('terminal.defaultCwd', v as SettingsSchema['terminal.defaultCwd'])
})

const termCursorBlink = computed({
  get: () => settingsStore.get('terminal.cursorBlink'),
  set: (v: boolean) => settingsStore.set('terminal.cursorBlink', v)
})

const termCursorStyle = computed({
  get: () => settingsStore.get('terminal.cursorStyle'),
  set: (v: string) =>
    settingsStore.set('terminal.cursorStyle', v as SettingsSchema['terminal.cursorStyle'])
})

const termScrollback = computed({
  get: () => settingsStore.get('terminal.scrollback'),
  set: (v: number) => settingsStore.set('terminal.scrollback', v)
})

const termCopyOnSelect = computed({
  get: () => settingsStore.get('terminal.copyOnSelect'),
  set: (v: boolean) => settingsStore.set('terminal.copyOnSelect', v)
})

const termRightClickPaste = computed({
  get: () => settingsStore.get('terminal.rightClickPaste'),
  set: (v: boolean) => settingsStore.set('terminal.rightClickPaste', v)
})

const termShiftEnterNewline = computed({
  get: () => settingsStore.get('terminal.shiftEnterNewline'),
  set: (v: boolean) => settingsStore.set('terminal.shiftEnterNewline', v)
})

const termPadding = computed({
  get: () => settingsStore.get('terminal.padding'),
  set: (v: number) => settingsStore.set('terminal.padding', v)
})

const termGpuAcceleration = computed({
  get: () => settingsStore.get('terminal.gpuAcceleration'),
  set: (v: boolean) => settingsStore.set('terminal.gpuAcceleration', v)
})
</script>
