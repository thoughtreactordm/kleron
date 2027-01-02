<template>
  <SettingsSection section="terminal">
    <div class="space-y-8">
      <div v-show="fontGroupVisible">
        <p class="type-section-label text-muted mb-4">Font &amp; Colors</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('terminal.fontFamily')"
            setting-key="terminal.fontFamily"
          >
            <UInput
              v-model="termFontFamily"
              class="w-full font-mono"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.fontSize')"
            setting-key="terminal.fontSize"
          >
            <SettingControl setting-key="terminal.fontSize" />
          </SettingsField>

          <SettingsField
            v-show="vis('appearance.terminalAnsiPalette')"
            setting-key="appearance.terminalAnsiPalette"
          >
            <SettingControl
              setting-key="appearance.terminalAnsiPalette"
              :items="ANSI_PALETTE_ITEMS"
            />
          </SettingsField>
        </div>
      </div>

      <div v-show="cursorGroupVisible">
        <p class="type-section-label text-muted mb-4">Cursor</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('terminal.cursorBlink')"
            setting-key="terminal.cursorBlink"
          >
            <USwitch v-model="termCursorBlink" />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.cursorStyle')"
            setting-key="terminal.cursorStyle"
          >
            <SettingControl
              setting-key="terminal.cursorStyle"
              :items="TERMINAL_CURSOR_STYLE_ITEMS"
            />
          </SettingsField>
        </div>
      </div>

      <div v-show="renderingGroupVisible">
        <p class="type-section-label text-muted mb-4">Rendering</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('terminal.gpuAcceleration')"
            setting-key="terminal.gpuAcceleration"
          >
            <USwitch v-model="termGpuAcceleration" />
          </SettingsField>
        </div>
      </div>

      <div v-show="behaviorGroupVisible">
        <p class="type-section-label text-muted mb-4">Behavior</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('terminal.defaultShell')"
            setting-key="terminal.defaultShell"
          >
            <USelect
              v-model="termDefaultShell"
              :items="TERMINAL_SHELL_ITEMS"
              value-key="value"
              class="w-48"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.defaultCwd')"
            setting-key="terminal.defaultCwd"
          >
            <SettingControl
              setting-key="terminal.defaultCwd"
              :items="WORKING_DIR_ITEMS"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.scrollback')"
            setting-key="terminal.scrollback"
          >
            <SettingControl
              setting-key="terminal.scrollback"
              width-class="w-32"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.copyOnSelect')"
            setting-key="terminal.copyOnSelect"
          >
            <USwitch v-model="termCopyOnSelect" />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.rightClickPaste')"
            setting-key="terminal.rightClickPaste"
          >
            <USwitch v-model="termRightClickPaste" />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.shiftEnterNewline')"
            setting-key="terminal.shiftEnterNewline"
          >
            <USwitch v-model="termShiftEnterNewline" />
          </SettingsField>

          <SettingsField
            v-show="vis('terminal.padding')"
            setting-key="terminal.padding"
          >
            <SettingControl setting-key="terminal.padding" />
          </SettingsField>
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
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis } = useSettingsFields(props)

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

const termDefaultShell = computed({
  get: () => settingsStore.get('terminal.defaultShell'),
  set: (v: string) => settingsStore.set('terminal.defaultShell', v as TerminalShellId)
})

const termCursorBlink = settingModel('terminal.cursorBlink')
const termCopyOnSelect = settingModel('terminal.copyOnSelect')
const termRightClickPaste = settingModel('terminal.rightClickPaste')
const termShiftEnterNewline = settingModel('terminal.shiftEnterNewline')
const termGpuAcceleration = settingModel('terminal.gpuAcceleration')
</script>
