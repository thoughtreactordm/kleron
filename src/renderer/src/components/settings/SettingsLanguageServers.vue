<template>
  <div class="space-y-4">
    <div class="flex items-start justify-between gap-4">
      <p class="type-caption text-muted max-w-prose">
        Every language server Kleron knows about — bundled, detected on this machine, or declared in
        your <span class="font-mono">lsp.json</span>. Toggle one off to stop running it;
        not-installed servers show how to get them.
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

    <div
      v-if="snapshot"
      class="space-y-2"
    >
      <div
        v-for="entry in snapshot.entries"
        :key="entry.id"
        class="flex items-start justify-between gap-4 rounded-md border border-default p-3"
      >
        <div class="min-w-0 space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">{{ entry.id }}</span>
            <UBadge
              :color="SOURCE_COLOR[entry.source]"
              variant="subtle"
              size="sm"
            >
              {{ SOURCE_LABEL[entry.source] }}
            </UBadge>
            <UBadge
              :color="STATUS_COLOR[entry.status]"
              variant="subtle"
              size="sm"
            >
              {{ STATUS_LABEL[entry.status] }}
            </UBadge>
          </div>

          <!-- A tcp server has no command to show — its address is the
               equivalent line, and without it the row renders blank. -->
          <p
            class="type-caption truncate font-mono"
            :class="entry.resolved ? 'text-muted' : 'text-warning'"
          >
            {{ entry.resolved ? (entry.address ?? entry.command) : entry.unavailableReason }}
          </p>

          <p class="type-caption text-dimmed">{{ entry.languageIds.join(', ') }}</p>

          <p
            v-if="entry.notes"
            class="type-caption text-dimmed"
          >
            {{ entry.notes }}
          </p>

          <div
            v-if="!entry.resolved && entry.installHint"
            class="flex items-center gap-2 pt-0.5"
          >
            <code class="rounded bg-elevated px-1.5 py-0.5 font-mono text-xs text-toned">{{
              entry.installHint
            }}</code>
            <UButton
              :icon="copiedHint === entry.id ? 'i-lucide-check' : 'i-lucide-copy'"
              size="xs"
              variant="ghost"
              color="neutral"
              :aria-label="`Copy install command for ${entry.id}`"
              @click="copyHint(entry.id, entry.installHint)"
            />
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-2 pt-0.5">
          <USwitch
            :model-value="!entry.disabled"
            :aria-label="`Enable ${entry.id}`"
            @update:model-value="(v: boolean) => setEnabled(entry.id, v)"
          />
        </div>
      </div>
    </div>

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

          <div
            v-if="addErrors.length"
            class="space-y-1 rounded-md border border-error/40 bg-error/5 p-2"
          >
            <p
              v-for="msg in addErrors"
              :key="msg"
              class="text-sm text-error"
            >
              {{ msg }}
            </p>
          </div>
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
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import type {
  LspRegistryEntrySource,
  LspRegistryEntryStatus,
  LspRegistrySnapshot,
  LspUserServerInput
} from '@shared/lsp'
import { useSettingsStore } from '@renderer/stores/settings'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { copyToClipboard } from '@renderer/utils/clipboard'

const settingsStore = useSettingsStore()
const editorPanel = useEditorPanel()

const SOURCE_LABEL: Record<LspRegistryEntrySource, string> = {
  builtin: 'Builtin',
  catalog: 'Catalog',
  global: 'Global config',
  project: 'Project config'
}

const SOURCE_COLOR: Record<LspRegistryEntrySource, string> = {
  builtin: 'primary',
  catalog: 'info',
  global: 'neutral',
  project: 'warning'
}

const STATUS_LABEL: Record<LspRegistryEntryStatus, string> = {
  running: 'Running',
  starting: 'Starting',
  idle: 'Idle',
  'not-installed': 'Not installed',
  disabled: 'Disabled'
}

const STATUS_COLOR: Record<LspRegistryEntryStatus, string> = {
  running: 'success',
  starting: 'info',
  idle: 'neutral',
  'not-installed': 'warning',
  disabled: 'neutral'
}

const snapshot = ref<LspRegistrySnapshot | null>(null)

async function refresh(): Promise<void> {
  snapshot.value = await window.api.lspRegistry()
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

const copiedHint = ref<string | null>(null)
async function copyHint(id: string, hint: string): Promise<void> {
  if (!(await copyToClipboard(hint))) return
  copiedHint.value = id
  window.setTimeout(() => {
    if (copiedHint.value === id) copiedHint.value = null
  }, 1500)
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
  } finally {
    adding.value = false
  }
}
</script>
