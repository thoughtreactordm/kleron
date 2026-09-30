<template>
  <SettingsSection section="languageServers">
    <div class="space-y-8">
      <!-- Autocomplete & hover -->
      <div v-show="intelliSenseGroupVisible">
        <p class="type-section-label text-muted mb-4">Autocomplete &amp; Hover</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.quickSuggestions')"
            :label="label('editor.quickSuggestions')"
            description="Show autocomplete suggestions automatically while typing."
          >
            <USwitch v-model="quickSuggestions" />
          </UFormField>

          <UFormField
            v-show="vis('editor.suggestOnTriggerCharacters')"
            :label="label('editor.suggestOnTriggerCharacters')"
            description='Show suggestions when typing trigger characters such as ".".'
          >
            <USwitch v-model="suggestOnTriggerCharacters" />
          </UFormField>

          <UFormField
            v-show="vis('editor.acceptSuggestionOnEnter')"
            :label="label('editor.acceptSuggestionOnEnter')"
            description="Whether Enter accepts the selected suggestion instead of inserting a newline."
          >
            <USwitch v-model="acceptSuggestionOnEnter" />
          </UFormField>

          <UFormField
            v-show="vis('editor.tabCompletion')"
            :label="label('editor.tabCompletion')"
            description="Whether Tab accepts the selected suggestion instead of indenting."
          >
            <USwitch v-model="tabCompletion" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordBasedSuggestions')"
            :label="label('editor.wordBasedSuggestions')"
            description="Offer completions drawn from words already in the document."
          >
            <USwitch v-model="wordBasedSuggestions" />
          </UFormField>

          <UFormField
            v-show="vis('editor.hover.enabled')"
            :label="label('editor.hover.enabled')"
            description="Show hover tooltips with type information and documentation."
          >
            <USwitch v-model="hoverEnabled" />
          </UFormField>

          <UFormField
            v-if="hoverEnabled"
            v-show="vis('editor.hover.delay')"
            :label="label('editor.hover.delay')"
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
      <div v-show="languageServerGroupVisible">
        <p class="type-section-label text-muted mb-4">Language Servers</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('editor.lsp.enabled')"
            :label="label('editor.lsp.enabled')"
            description="Run real language servers for supported files — completions, problems, hover documentation and go-to-definition."
          >
            <USwitch v-model="lspEnabled" />
          </UFormField>

          <template v-if="lspEnabled">
            <UFormField
              v-show="vis('editor.lsp.completions')"
              :label="label('editor.lsp.completions')"
              description="Include language-server suggestions in the completion popup."
            >
              <USwitch v-model="lspCompletions" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.diagnostics')"
              :label="label('editor.lsp.diagnostics')"
              description="Underline errors and warnings the language server reports."
            >
              <USwitch v-model="lspDiagnostics" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.hover')"
              :label="label('editor.lsp.hover')"
              description="Ask the language server for type information when hovering a symbol. Requires Hover Tooltips above."
            >
              <USwitch v-model="lspHover" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.clickToDefinition')"
              :label="label('editor.lsp.clickToDefinition')"
              description="Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition. Holding the modifier underlines symbols the server can resolve."
            >
              <USwitch v-model="lspClickToDefinition" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.syncDelay')"
              :label="label('editor.lsp.syncDelay')"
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
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import LanguageServerList from './LanguageServerList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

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

const settingsStore = useSettingsStore()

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

const hoverDelay = computed({
  get: () => settingsStore.get('editor.hover.delay'),
  set: (v: number) => settingsStore.set('editor.hover.delay', v)
})
</script>
