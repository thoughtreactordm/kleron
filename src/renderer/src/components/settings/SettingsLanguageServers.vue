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
            :description="desc('editor.quickSuggestions')"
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
            :description="desc('editor.acceptSuggestionOnEnter')"
          >
            <USwitch v-model="acceptSuggestionOnEnter" />
          </UFormField>

          <UFormField
            v-show="vis('editor.tabCompletion')"
            :label="label('editor.tabCompletion')"
            :description="desc('editor.tabCompletion')"
          >
            <USwitch v-model="tabCompletion" />
          </UFormField>

          <UFormField
            v-show="vis('editor.wordBasedSuggestions')"
            :label="label('editor.wordBasedSuggestions')"
            :description="desc('editor.wordBasedSuggestions')"
          >
            <USwitch v-model="wordBasedSuggestions" />
          </UFormField>

          <UFormField
            v-show="vis('editor.hover.enabled')"
            :label="label('editor.hover.enabled')"
            :description="desc('editor.hover.enabled')"
          >
            <USwitch v-model="hoverEnabled" />
          </UFormField>

          <UFormField
            v-if="hoverEnabled"
            v-show="vis('editor.hover.delay')"
            :label="label('editor.hover.delay')"
            :description="desc('editor.hover.delay')"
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
            :description="desc('editor.lsp.enabled')"
          >
            <USwitch v-model="lspEnabled" />
          </UFormField>

          <template v-if="lspEnabled">
            <UFormField
              v-show="vis('editor.lsp.completions')"
              :label="label('editor.lsp.completions')"
              :description="desc('editor.lsp.completions')"
            >
              <USwitch v-model="lspCompletions" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.diagnostics')"
              :label="label('editor.lsp.diagnostics')"
              :description="desc('editor.lsp.diagnostics')"
            >
              <USwitch v-model="lspDiagnostics" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.hover')"
              :label="label('editor.lsp.hover')"
              :description="desc('editor.lsp.hover')"
            >
              <USwitch v-model="lspHover" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.clickToDefinition')"
              :label="label('editor.lsp.clickToDefinition')"
              :description="desc('editor.lsp.clickToDefinition')"
            >
              <USwitch v-model="lspClickToDefinition" />
            </UFormField>

            <UFormField
              v-show="vis('editor.lsp.syncDelay')"
              :label="label('editor.lsp.syncDelay')"
              :description="desc('editor.lsp.syncDelay')"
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

const { vis, anyVis, label, desc } = useSettingsFields(props)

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
