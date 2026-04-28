<template>
  <SettingsSection
    label="Terminal"
    description="Terminal font, cursor, shell, and behavior settings."
  >
    <div class="space-y-8">
      <!-- Layout -->
      <div v-show="vis('terminal.panelLayout')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Layout</p>
        <div class="space-y-4">
          <UFormField
            label="Panel Layout"
            description="How the terminal panel is positioned relative to the Explorer and Timeline side panels."
          >
            <USelect
              v-model="termPanelLayout"
              :items="TERMINAL_PANEL_LAYOUT_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>
        </div>
      </div>

      <!-- Font -->
      <div v-show="fontGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Font</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.fontFamily')"
            label="Font Family"
            description="Font stack used in the terminal (separate from the editor)."
          >
            <UInput
              v-model="termFontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.fontSize')"
            label="Font Size"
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
        </div>
      </div>

      <!-- Cursor -->
      <div v-show="cursorGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Cursor</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.cursorBlink')"
            label="Cursor Blink"
            description="Blink the terminal cursor."
          >
            <USwitch v-model="termCursorBlink" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.cursorStyle')"
            label="Cursor Style"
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

      <!-- Behavior -->
      <div v-show="behaviorGroupVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Behavior</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('terminal.defaultShell')"
            label="Default Shell"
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
            v-show="vis('terminal.scrollback')"
            label="Scrollback"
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
            label="Copy on Select"
            description="Automatically copy selected text to the clipboard."
          >
            <USwitch v-model="termCopyOnSelect" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.rightClickPaste')"
            label="Right-click Paste"
            description="Paste from clipboard on right-click in the terminal."
          >
            <USwitch v-model="termRightClickPaste" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.shiftEnterNewline')"
            label="Shift+Enter Newline"
            description="Send Shift+Enter as a newline escape sequence (for Claude Code and similar CLI apps)."
          >
            <USwitch v-model="termShiftEnterNewline" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.padding')"
            label="Terminal Padding"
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
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const fontGroupVisible = computed(() => ['terminal.fontFamily', 'terminal.fontSize'].some(vis))
const cursorGroupVisible = computed(() =>
  ['terminal.cursorBlink', 'terminal.cursorStyle'].some(vis)
)
const behaviorGroupVisible = computed(() =>
  [
    'terminal.defaultShell',
    'terminal.scrollback',
    'terminal.copyOnSelect',
    'terminal.rightClickPaste',
    'terminal.shiftEnterNewline',
    'terminal.padding'
  ].some(vis)
)

const settingsStore = useSettingsStore()
const terminalStore = useTerminalStore()

const TERMINAL_CURSOR_STYLE_ITEMS = [
  { label: 'Block', value: 'block' },
  { label: 'Underline', value: 'underline' },
  { label: 'Bar', value: 'bar' }
]

const TERMINAL_PANEL_LAYOUT_ITEMS = [
  { label: 'Full Bottom', value: 'full-bottom' },
  { label: 'Contain', value: 'contain' },
  { label: 'Push Explorer', value: 'push-explorer' },
  { label: 'Push Timeline', value: 'push-timeline' }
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

const termPanelLayout = computed({
  get: () => settingsStore.get('terminal.panelLayout'),
  set: (v: string) =>
    settingsStore.set('terminal.panelLayout', v as SettingsSchema['terminal.panelLayout'])
})
</script>
