<template>
  <SettingsSection section="languageServers">
    <div class="space-y-8">
      <div v-show="intelliSenseGroupVisible">
        <p class="type-section-label text-muted mb-4">Autocomplete &amp; Hover</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('editor.quickSuggestions')"
            setting-key="editor.quickSuggestions"
          >
            <USwitch v-model="quickSuggestions" />
          </SettingsField>

          <SettingsField
            v-show="vis('editor.suggestOnTriggerCharacters')"
            setting-key="editor.suggestOnTriggerCharacters"
          >
            <USwitch v-model="suggestOnTriggerCharacters" />
          </SettingsField>

          <SettingsField
            v-show="vis('editor.acceptSuggestionOnEnter')"
            setting-key="editor.acceptSuggestionOnEnter"
          >
            <USwitch v-model="acceptSuggestionOnEnter" />
          </SettingsField>

          <SettingsField
            v-show="vis('editor.tabCompletion')"
            setting-key="editor.tabCompletion"
          >
            <USwitch v-model="tabCompletion" />
          </SettingsField>

          <SettingsField
            v-show="vis('editor.wordBasedSuggestions')"
            setting-key="editor.wordBasedSuggestions"
          >
            <USwitch v-model="wordBasedSuggestions" />
          </SettingsField>

          <SettingsField
            v-show="vis('editor.hover.enabled')"
            setting-key="editor.hover.enabled"
          >
            <USwitch v-model="hoverEnabled" />
          </SettingsField>

          <SettingsField
            v-if="hoverEnabled"
            v-show="vis('editor.hover.delay')"
            setting-key="editor.hover.delay"
          >
            <SettingControl setting-key="editor.hover.delay" />
          </SettingsField>
        </div>
      </div>

      <div v-show="languageServerGroupVisible">
        <p class="type-section-label text-muted mb-4">Language Servers</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('editor.lsp.enabled')"
            setting-key="editor.lsp.enabled"
          >
            <USwitch v-model="lspEnabled" />
          </SettingsField>

          <template v-if="lspEnabled">
            <SettingsField
              v-show="vis('editor.lsp.completions')"
              setting-key="editor.lsp.completions"
            >
              <USwitch v-model="lspCompletions" />
            </SettingsField>

            <SettingsField
              v-show="vis('editor.lsp.diagnostics')"
              setting-key="editor.lsp.diagnostics"
            >
              <USwitch v-model="lspDiagnostics" />
            </SettingsField>

            <SettingsField
              v-show="vis('editor.lsp.hover')"
              setting-key="editor.lsp.hover"
            >
              <USwitch v-model="lspHover" />
            </SettingsField>

            <SettingsField
              v-show="vis('editor.lsp.clickToDefinition')"
              setting-key="editor.lsp.clickToDefinition"
            >
              <USwitch v-model="lspClickToDefinition" />
            </SettingsField>

            <SettingsField
              v-show="vis('editor.lsp.syncDelay')"
              setting-key="editor.lsp.syncDelay"
            >
              <SettingControl setting-key="editor.lsp.syncDelay" />
            </SettingsField>

            <div
              v-show="vis('editor.lsp.disabled')"
              class="pt-2"
            >
              <p class="type-section-label text-muted mb-3">Servers</p>
              <LanguageServerList />
            </div>
          </template>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'
import LanguageServerList from './LanguageServerList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)

const intelliSenseGroupVisible = computed(() =>
  anyVis(
    'editor.quickSuggestions',
    'editor.suggestOnTriggerCharacters',
    'editor.acceptSuggestionOnEnter',
    'editor.tabCompletion',
    'editor.wordBasedSuggestions',
    'editor.hover.enabled',
    'editor.hover.delay'
  )
)
const languageServerGroupVisible = computed(() =>
  anyVis(
    'editor.lsp.enabled',
    'editor.lsp.completions',
    'editor.lsp.diagnostics',
    'editor.lsp.hover',
    'editor.lsp.clickToDefinition',
    'editor.lsp.syncDelay',
    'editor.lsp.disabled'
  )
)

const quickSuggestions = settingModel('editor.quickSuggestions')
const suggestOnTriggerCharacters = settingModel('editor.suggestOnTriggerCharacters')
const acceptSuggestionOnEnter = settingModel('editor.acceptSuggestionOnEnter')
const tabCompletion = settingModel('editor.tabCompletion')
const wordBasedSuggestions = settingModel('editor.wordBasedSuggestions')
const hoverEnabled = settingModel('editor.hover.enabled')
const lspEnabled = settingModel('editor.lsp.enabled')
const lspCompletions = settingModel('editor.lsp.completions')
const lspDiagnostics = settingModel('editor.lsp.diagnostics')
const lspHover = settingModel('editor.lsp.hover')
const lspClickToDefinition = settingModel('editor.lsp.clickToDefinition')
</script>
