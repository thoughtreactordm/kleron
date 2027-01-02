<template>
  <!-- One of your own lsp.json servers, edited in place. lsp.json is validated as a whole,
       so this is the one settings surface with Save/Cancel instead of instant save. -->
  <div class="space-y-1 pt-1">
    <SettingsField
      label="Id"
      help="Unique identifier. Reusing a built-in or catalog id replaces that server."
      required
    >
      <UInput
        v-model="form.id"
        placeholder="deno"
        class="w-64 font-mono"
        autofocus
      />
    </SettingsField>
    <SettingsField
      label="Command"
      help="Executable found on PATH, or an absolute path."
      :required="!tcp"
    >
      <UInput
        v-model="form.command"
        :placeholder="tcp ? 'Connected over tcp' : 'deno'"
        class="w-64 font-mono"
      />
    </SettingsField>
    <SettingsField
      label="Arguments"
      inline-hint="Press Enter after each argument."
    >
      <UInputTags
        v-model="form.args"
        placeholder="lsp"
        add-on-blur
        add-on-paste
        class="w-full font-mono"
      />
    </SettingsField>
    <SettingsField
      label="Extensions"
      help="File extensions handled by this server, such as .go."
    >
      <UInputTags
        v-model="form.extensions"
        placeholder=".ts"
        add-on-blur
        add-on-paste
        class="w-full font-mono"
      />
    </SettingsField>
    <SettingsField
      label="Language ids"
      help="Used instead of file extensions when set."
    >
      <UInputTags
        v-model="form.languageIds"
        placeholder="typescript"
        add-on-blur
        add-on-paste
        class="w-full font-mono"
      />
    </SettingsField>
    <SettingsField
      label="Root markers"
      help="Files that mark a project root. Defaults to .git when empty."
    >
      <UInputTags
        v-model="form.rootMarkers"
        placeholder="deno.json"
        add-on-blur
        add-on-paste
        class="w-full font-mono"
      />
    </SettingsField>
    <SettingsField
      v-if="draft && canUseProject"
      label="Save in"
      help="Project servers apply to this project only."
    >
      <USelect
        v-model="scope"
        :items="SCOPE_ITEMS"
        value-key="value"
        class="w-64"
      />
    </SettingsField>

    <SettingsBanner
      :show="errors.length > 0"
      tone="error"
      placement="inline"
      :title="draft ? `Couldn't add server` : `Couldn't save server`"
    >
      <template #description>
        <ul class="space-y-1">
          <li
            v-for="msg in errors"
            :key="msg"
          >
            {{ msg }}
          </li>
        </ul>
      </template>
    </SettingsBanner>

    <div class="flex justify-end gap-2 pt-2">
      <UButton
        label="Cancel"
        variant="ghost"
        color="neutral"
        size="sm"
        @click="emit('done')"
      />
      <UButton
        :label="draft ? 'Add server' : 'Save'"
        size="sm"
        :disabled="!dirty"
        :loading="saving"
        @click="save"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { LspUserServerInput, LspUserServerScope } from '@shared/lsp'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsBanner from './SettingsBanner.vue'
import SettingsField from './SettingsField.vue'

const props = defineProps<{
  /** The server as written; absent for a new one. */
  spec?: LspUserServerInput
  /** Which lsp.json it lives in (or, for a new one, the default choice). */
  scope: LspUserServerScope
  /** A new server not yet in any file. */
  draft?: boolean
  /** A project is open, so a new server can go in its lsp.json. */
  canUseProject?: boolean
  /** A tcp server: connected to, so the command is optional. */
  tcp?: boolean
}>()
const emit = defineEmits<{ done: [] }>()

const SCOPE_ITEMS = [
  { label: 'Your lsp.json', value: 'global' },
  { label: 'Project lsp.json', value: 'project' }
]

interface Form {
  id: string
  command: string
  args: string[]
  extensions: string[]
  languageIds: string[]
  rootMarkers: string[]
}

const toForm = (s?: LspUserServerInput): Form => ({
  id: s?.id ?? '',
  command: s?.command ?? '',
  args: [...(s?.args ?? [])],
  extensions: [...(s?.extensions ?? [])],
  languageIds: [...(s?.languageIds ?? [])],
  rootMarkers: [...(s?.rootMarkers ?? [])]
})

const initial = JSON.stringify(toForm(props.spec))
const form = reactive(toForm(props.spec))
const scope = ref<LspUserServerScope>(props.scope)
const dirty = computed(() => JSON.stringify(form) !== initial)

const errors = ref<string[]>([])
const saving = ref(false)

function input(): LspUserServerInput {
  const trimmed = (xs: string[]): string[] => xs.map((x) => x.trim()).filter(Boolean)
  return {
    id: form.id.trim(),
    command: form.command.trim(),
    args: trimmed(form.args),
    extensions: trimmed(form.extensions),
    languageIds: trimmed(form.languageIds),
    rootMarkers: trimmed(form.rootMarkers)
  }
}

async function save(): Promise<void> {
  saving.value = true
  errors.value = []
  try {
    const result = props.draft
      ? await window.api.lspAddUserServer(withoutEmpty(input()), { scope: scope.value })
      : await window.api.lspUpdateUserServer(props.scope, props.spec?.id ?? '', input())
    if (result.ok) emit('done')
    else errors.value = result.errors
  } catch (error) {
    notifyError({ title: `Couldn't save ${form.id.trim() || 'the language server'}`, error })
  } finally {
    saving.value = false
  }
}

/** A new entry leaves out empty lists rather than writing `"args": []`. */
function withoutEmpty(i: LspUserServerInput): LspUserServerInput {
  const out: LspUserServerInput = { id: i.id, command: i.command }
  for (const key of ['args', 'extensions', 'languageIds', 'rootMarkers'] as const) {
    if (i[key]?.length) out[key] = i[key]
  }
  return out
}
</script>
