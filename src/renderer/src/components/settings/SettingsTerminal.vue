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
            :description="desc('terminal.fontFamily')"
          >
            <UInput
              v-model="termFontFamily"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            v-show="vis('terminal.fontSize')"
            :label="label('terminal.fontSize')"
            :description="desc('terminal.fontSize')"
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
            :description="desc('appearance.terminalAnsiPalette')"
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
            :description="desc('terminal.cursorBlink')"
          >
            <USwitch v-model="termCursorBlink" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.cursorStyle')"
            :label="label('terminal.cursorStyle')"
            :description="desc('terminal.cursorStyle')"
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
            :description="desc('terminal.gpuAcceleration')"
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
            :description="desc('terminal.defaultShell')"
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
            :description="desc('terminal.defaultCwd')"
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
            :description="desc('terminal.scrollback')"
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
            :description="desc('terminal.copyOnSelect')"
          >
            <USwitch v-model="termCopyOnSelect" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.rightClickPaste')"
            :label="label('terminal.rightClickPaste')"
            :description="desc('terminal.rightClickPaste')"
          >
            <USwitch v-model="termRightClickPaste" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.shiftEnterNewline')"
            :label="label('terminal.shiftEnterNewline')"
            :description="desc('terminal.shiftEnterNewline')"
          >
            <USwitch v-model="termShiftEnterNewline" />
          </UFormField>

          <UFormField
            v-show="vis('terminal.padding')"
            :label="label('terminal.padding')"
            :description="desc('terminal.padding')"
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
import type { TerminalShellId } from '@shared/terminalShell'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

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

const terminalAnsiPalette = settingModel('appearance.terminalAnsiPalette')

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

const termFontFamily = settingModel('terminal.fontFamily')
const termFontSize = settingModel('terminal.fontSize')

const termDefaultShell = computed({
  get: () => settingsStore.get('terminal.defaultShell'),
  set: (v: string) => settingsStore.set('terminal.defaultShell', v as TerminalShellId)
})

const termDefaultCwd = settingModel('terminal.defaultCwd')
const termCursorBlink = settingModel('terminal.cursorBlink')
const termCursorStyle = settingModel('terminal.cursorStyle')
const termScrollback = settingModel('terminal.scrollback')
const termCopyOnSelect = settingModel('terminal.copyOnSelect')
const termRightClickPaste = settingModel('terminal.rightClickPaste')
const termShiftEnterNewline = settingModel('terminal.shiftEnterNewline')
const termPadding = settingModel('terminal.padding')
const termGpuAcceleration = settingModel('terminal.gpuAcceleration')
</script>
