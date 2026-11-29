<template>
  <div class="space-y-4">
    <div class="flex items-start justify-between gap-4">
      <p class="text-xs text-muted max-w-prose">
        Every language server Kleron knows about — bundled, detected on this machine, or declared in
        your <span class="font-mono">lsp.json</span>. Toggle one off to stop running it. Servers
        that aren't installed sit under Not installed, with how to get them.
      </p>
      <div class="flex shrink-0 items-center gap-2">
        <UButton
          label="Add server"
          icon="i-lucide-plus"
          size="sm"
          @click="openAdd"
        />
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        label="Global lsp.json"
        icon="i-lucide-file-cog"
        size="xs"
        variant="subtle"
        color="neutral"
        @click="openConfig(snapshot?.globalConfigPath)"
      />
      <UButton
        v-if="snapshot?.projectConfigPath"
        label="Project lsp.json"
        icon="i-lucide-folder-cog"
        size="xs"
        variant="subtle"
        color="neutral"
        @click="openConfig(snapshot?.projectConfigPath)"
      />
    </div>

    <!-- Config errors — a broken lsp.json, surfaced with its parse message -->
    <UAlert
      v-for="err in snapshot?.errors ?? []"
      :key="`${err.scope}:${err.message}`"
      color="error"
      variant="subtle"
      icon="i-lucide-file-warning"
      :title="`${err.scope === 'project' ? 'Project' : 'Global'} lsp.json — config error`"
      :description="err.message"
    />

    <template v-if="snapshot">
      <div
        v-if="installed.length"
        class="space-y-2"
      >
        <LanguageServerRow
          v-for="entry in installed"
          :key="entry.id"
          :entry="entry"
          @update:enabled="(v) => setEnabled(entry.id, v)"
        />
      </div>
      <p
        v-else
        class="text-xs text-muted"
      >
        No language servers were found on this machine. Install one below, or add your own.
      </p>

      <!-- Servers Kleron knows about but couldn't find — tucked away so the list
           leads with what can actually run. Each row carries its install hint. -->
      <UCollapsible
        v-if="notInstalled.length"
        v-model:open="notInstalledOpen"
        class="flex flex-col gap-2"
      >
        <UButton
          :label="`Not installed (${notInstalled.length})`"
          color="neutral"
          variant="ghost"
          size="sm"
          trailing-icon="i-lucide-chevron-down"
          class="group self-start"
          :ui="{
            trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
          }"
        />
        <template #content>
          <div class="space-y-2">
            <LanguageServerRow
              v-for="entry in notInstalled"
              :key="entry.id"
              :entry="entry"
              @update:enabled="(v) => setEnabled(entry.id, v)"
            />
          </div>
        </template>
      </UCollapsible>
    </template>

    <!-- Add server dialog -->
    <UModal
      v-model:open="addOpen"
      title="Add a language server"
      description="Written to your global lsp.json. Validated the same way Kleron loads it."
    >
      <template #body>
        <div class="space-y-4">
          <UFormField
            label="Id"
            description="A unique name — overrides a builtin or catalog server sharing it."
            required
          >
            <UInput
              v-model="form.id"
              placeholder="e.g. deno, sqls"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            label="Command"
            description="Executable name (resolved on PATH) or an absolute path."
            required
          >
            <UInput
              v-model="form.command"
              placeholder="e.g. deno"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            label="Arguments"
            description="Comma-separated. e.g. lsp, --stdio"
          >
            <UInput
              v-model="form.args"
              placeholder="lsp"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            label="Extensions"
            description="Comma-separated file extensions this server handles. e.g. .go, .templ"
          >
            <UInput
              v-model="form.extensions"
              placeholder=".ts, .tsx"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            label="Language ids"
            description="Comma-separated. Used instead of extensions when set."
          >
            <UInput
              v-model="form.languageIds"
              placeholder="typescript, javascript"
              class="w-full font-mono"
            />
          </UFormField>

          <UFormField
            label="Root markers"
            description="Comma-separated files/dirs that mark the workspace root. Defaults to .git"
          >
            <UInput
              v-model="form.rootMarkers"
              placeholder="deno.json, .git"
              class="w-full font-mono"
            />
          </UFormField>

          <UAlert
            v-if="addErrors.length"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            title="Couldn't add this server"
          >
            <template #description>
              <ul class="space-y-1">
                <li
                  v-for="msg in addErrors"
                  :key="msg"
                >
                  {{ msg }}
                </li>
              </ul>
            </template>
          </UAlert>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="addOpen = false"
          />
          <UButton
            label="Add server"
            icon="i-lucide-plus"
            :loading="adding"
            @click="submitAdd"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import type { LspRegistrySnapshot, LspUserServerInput } from '@shared/lsp'
import { useSettingsStore } from '@renderer/stores/settings'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import LanguageServerRow from './LanguageServerRow.vue'
import { notifyError } from '@renderer/utils/notifyError'
import { swallowTransient } from '@shared/errorStrategy'

const settingsStore = useSettingsStore()
const editorPanel = useEditorPanel()

const snapshot = ref<LspRegistrySnapshot | null>(null)

// Servers found on this machine lead the list; the rest wait behind a
// collapsed "Not installed" section until someone goes looking.
const installed = computed(() => snapshot.value?.entries.filter((e) => e.resolved) ?? [])
const notInstalled = computed(() => snapshot.value?.entries.filter((e) => !e.resolved) ?? [])
const notInstalledOpen = ref(false)

/** Re-read the table. Quiet on failure: it re-runs on every registry or status change. */
async function refresh(): Promise<void> {
  snapshot.value = await window.api
    .lspRegistry()
    .catch(swallowTransient(snapshot.value, 'lsp registry'))
}

// A rebuild (watcher-triggered or after an add) and any session state change
// both move the table — re-read on either rather than reopening settings.
let disposers: Array<() => void> = []
onMounted(() => {
  void refresh()
  disposers = [window.api.onLspRegistryChanged(() => void refresh())]
  disposers.push(window.api.onLspServerStatus(() => void refresh()))
})
onUnmounted(() => {
  for (const dispose of disposers) dispose()
  disposers = []
})

async function setEnabled(id: string, enabled: boolean): Promise<void> {
  const current = settingsStore.get('editor.lsp.disabled')
  const next = enabled ? current.filter((x) => x !== id) : [...new Set([...current, id])]
  await settingsStore.set('editor.lsp.disabled', next)
  await refresh()
}

async function openConfig(path: string | null | undefined): Promise<void> {
  if (!path) return
  // The file may not exist yet — open a fresh empty array rather than erroring,
  // so the reveal button doubles as "create it".
  let content: string
  try {
    content = await window.api.fsReadFile(path)
  } catch {
    content = '[]\n'
  }
  await editorPanel.openFile(path, { content, pin: true })
}

// ── Add server dialog ──────────────────────────────────────────────────────
const addOpen = ref(false)
const adding = ref(false)
const addErrors = ref<string[]>([])
const form = reactive({
  id: '',
  command: '',
  args: '',
  extensions: '',
  languageIds: '',
  rootMarkers: ''
})

function openAdd(): void {
  form.id = ''
  form.command = ''
  form.args = ''
  form.extensions = ''
  form.languageIds = ''
  form.rootMarkers = ''
  addErrors.value = []
  addOpen.value = true
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

async function submitAdd(): Promise<void> {
  const input: LspUserServerInput = {
    id: form.id.trim(),
    command: form.command.trim()
  }
  const args = splitList(form.args)
  const extensions = splitList(form.extensions)
  const languageIds = splitList(form.languageIds)
  const rootMarkers = splitList(form.rootMarkers)
  if (args.length) input.args = args
  if (extensions.length) input.extensions = extensions
  if (languageIds.length) input.languageIds = languageIds
  if (rootMarkers.length) input.rootMarkers = rootMarkers

  adding.value = true
  addErrors.value = []
  try {
    const result = await window.api.lspAddUserServer(input)
    if (result.ok) {
      addOpen.value = false
      await refresh()
    } else {
      addErrors.value = result.errors
    }
  } catch (error) {
    notifyError({ title: "Couldn't add the language server", error })
  } finally {
    adding.value = false
  }
}
</script>
