<template>
  <SettingsSection
    label="MCP Marketplace"
    description="Discover public Model Context Protocol servers from the official MCP Registry."
  >
    <div class="space-y-4">
      <div class="flex items-center gap-1 rounded-lg border border-default bg-elevated/40 p-1">
        <UButton
          label="Marketplace"
          icon="i-lucide-store"
          size="sm"
          :variant="activeView === 'marketplace' ? 'soft' : 'ghost'"
          :color="activeView === 'marketplace' ? 'primary' : 'neutral'"
          class="flex-1 justify-center"
          @click="activeView = 'marketplace'"
        />
        <UButton
          label="Library"
          icon="i-lucide-library"
          size="sm"
          :variant="activeView === 'library' ? 'soft' : 'ghost'"
          :color="activeView === 'library' ? 'primary' : 'neutral'"
          class="flex-1 justify-center"
          @click="activeView = 'library'"
        />
      </div>

      <template v-if="activeView === 'marketplace'">
        <UCard>
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p class="text-sm font-medium">Official MCP Registry</p>
                <p class="text-xs text-muted">
                  Public metadata is fetched directly from registry.modelcontextprotocol.io.
                </p>
              </div>
              <UBadge
                color="neutral"
                variant="soft"
                size="sm"
              >
                Preview API
              </UBadge>
            </div>

            <UInput
              v-model="query"
              icon="i-lucide-search"
              placeholder="Search servers by name..."
              size="sm"
              :ui="{ root: 'w-full', trailing: 'pointer-events-auto' }"
              @keydown.escape="query = ''"
            >
              <template
                v-if="query"
                #trailing
              >
                <UButton
                  icon="i-lucide-x"
                  size="2xs"
                  variant="ghost"
                  color="neutral"
                  @click="query = ''"
                />
              </template>
            </UInput>
          </div>
        </UCard>

        <div
          v-if="loading && entries.length === 0"
          class="grid gap-3"
        >
          <USkeleton
            v-for="index in 4"
            :key="index"
            class="h-36 w-full"
          />
        </div>

        <UCard
          v-else-if="error"
          class="border-error/30"
        >
          <div class="flex items-start gap-3">
            <UIcon
              name="i-lucide-circle-alert"
              class="mt-0.5 size-5 shrink-0 text-error"
            />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium">Could not reach the MCP Registry</p>
              <p class="mt-1 text-xs text-muted">{{ error }}</p>
            </div>
            <UButton
              label="Retry"
              icon="i-lucide-refresh-cw"
              size="xs"
              variant="soft"
              color="neutral"
              @click="searchRegistry()"
            />
          </div>
        </UCard>

        <div
          v-else-if="entries.length === 0"
          class="rounded-lg border border-dashed border-default p-8 text-center"
        >
          <UIcon
            name="i-lucide-package-search"
            class="mx-auto mb-2 size-6 text-muted"
          />
          <p class="text-sm font-medium">No MCP servers found</p>
          <p class="mt-1 text-xs text-muted">Try a shorter or more general server name.</p>
        </div>

        <div
          v-else
          class="space-y-3"
        >
          <UCard
            v-for="entry in entries"
            :key="`${entry.server.name}:${entry.server.version}`"
          >
            <div class="flex items-start gap-4">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm font-semibold">
                    {{ entry.server.title || displayName(entry.server.name) }}
                  </p>
                  <UBadge
                    color="neutral"
                    variant="outline"
                    size="sm"
                  >
                    v{{ entry.server.version }}
                  </UBadge>
                  <UBadge
                    v-for="transport in transportLabels(entry)"
                    :key="transport"
                    color="primary"
                    variant="soft"
                    size="sm"
                  >
                    {{ transport }}
                  </UBadge>
                </div>

                <p class="mt-1 font-mono text-[11px] text-muted">{{ entry.server.name }}</p>
                <p class="mt-3 text-sm text-muted">{{ entry.server.description }}</p>

                <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
                  <span v-if="entry.server.packages?.length">
                    {{ packageSummary(entry) }}
                  </span>
                  <span v-if="requiredInputCount(entry) > 0">
                    {{ requiredInputCount(entry) }} required
                    {{ requiredInputCount(entry) === 1 ? 'input' : 'inputs' }}
                  </span>
                  <span>Published {{ formatDate(entry) }}</span>
                  <button
                    v-if="entry.server.repository?.url"
                    type="button"
                    class="text-primary hover:underline"
                    @click="openExternal(entry.server.repository.url)"
                  >
                    Source
                  </button>
                  <button
                    v-if="entry.server.websiteUrl"
                    type="button"
                    class="text-primary hover:underline"
                    @click="openExternal(entry.server.websiteUrl)"
                  >
                    Website
                  </button>
                </div>
              </div>

              <UTooltip
                :text="
                  installSources(entry).length === 0
                    ? 'This server does not expose a supported unauthenticated HTTP, npm, or PyPI source'
                    : 'Configure and install this MCP server'
                "
              >
                <span class="inline-flex">
                  <UButton
                    label="Install"
                    icon="i-lucide-download"
                    size="xs"
                    variant="soft"
                    :disabled="installSources(entry).length === 0"
                    :title="
                      installSources(entry).length === 0
                        ? 'This server does not expose a supported unauthenticated HTTP, npm, or PyPI source'
                        : 'Configure and install this MCP server'
                    "
                    @click="openInstall(entry)"
                  />
                </span>
              </UTooltip>
            </div>
          </UCard>

          <div class="flex items-center justify-between pt-1">
            <p class="text-xs text-muted">Showing {{ entries.length }} latest server versions</p>
            <UButton
              v-if="nextCursor"
              label="Load more"
              icon="i-lucide-chevron-down"
              size="xs"
              variant="ghost"
              color="neutral"
              :loading="loadingMore"
              @click="loadMore"
            />
          </div>
        </div>
      </template>

      <SettingsMcpLibrary v-else />
    </div>

    <UModal
      v-model:open="installOpen"
      :title="installEntry ? `Install ${installTitle}` : 'Install MCP server'"
    >
      <template #body>
        <div
          v-if="installEntry"
          class="space-y-5"
        >
          <UFormField
            label="Server name"
            description="Name written into each client's MCP configuration."
          >
            <UInput
              v-model="installName"
              class="w-full font-mono"
              placeholder="server-name"
            />
          </UFormField>

          <UFormField
            label="Source"
            description="Choose one of the installable transports published by this server."
          >
            <USelect
              v-model="selectedSourceKey"
              :items="sourceItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Scope"
            description="Project scope writes configuration for the open project. User scope is available everywhere."
          >
            <USelect
              v-model="installScope"
              :items="scopeItems"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <div class="space-y-2">
            <p class="text-sm font-medium">Clients</p>
            <div class="grid gap-2 sm:grid-cols-2">
              <div class="rounded-lg border border-default p-3">
                <UCheckbox
                  v-model="installClaude"
                  label="Claude Code"
                />
                <p class="mt-1 pl-6 text-xs text-muted">stdio, HTTP and SSE; project or user.</p>
              </div>
              <div
                class="rounded-lg border border-default p-3"
                :class="{ 'opacity-50': !codexCompatible }"
              >
                <UCheckbox
                  v-model="installCodex"
                  label="Codex"
                  :disabled="!codexCompatible"
                />
                <p class="mt-1 pl-6 text-xs text-muted">stdio and streamable HTTP at user scope.</p>
              </div>
            </div>
          </div>

          <div
            v-if="environmentInputs.length > 0"
            class="space-y-3"
          >
            <div>
              <p class="text-sm font-medium">Environment</p>
              <p class="text-xs text-muted">
                Kleron does not retain these values after closing this dialog. Selected clients may
                store them in their MCP configuration.
              </p>
            </div>
            <UFormField
              v-for="input in environmentInputs"
              :key="input.name"
              :label="input.name"
              :description="input.description"
              :required="input.isRequired"
            >
              <UInput
                v-model="environmentValues[input.name]"
                :type="input.isSecret ? 'password' : 'text'"
                :placeholder="input.placeholder || input.default || ''"
                class="w-full font-mono"
              />
            </UFormField>
          </div>

          <div class="rounded-lg border border-default bg-elevated/50 p-3">
            <p class="text-xs font-medium uppercase tracking-widest text-muted">Command preview</p>
            <code class="mt-2 block break-all font-mono text-xs text-default">
              {{ commandPreview }}
            </code>
          </div>

          <div
            v-if="installError"
            class="rounded-lg border border-error/30 bg-error/5 p-3 text-sm text-error"
          >
            {{ installError }}
          </div>

          <div
            v-if="installResults.length > 0"
            class="space-y-2"
          >
            <div
              v-for="result in installResults"
              :key="result.client"
              class="flex items-start gap-2 rounded-lg border border-default p-3"
            >
              <UIcon
                :name="result.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
                :class="result.ok ? 'text-success' : 'text-error'"
                class="mt-0.5 size-4 shrink-0"
              />
              <div>
                <p class="text-sm font-medium capitalize">{{ result.client }}</p>
                <p class="text-xs text-muted">{{ result.message }}</p>
              </div>
            </div>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Close"
            variant="ghost"
            color="neutral"
            @click="installOpen = false"
          />
          <UButton
            label="Install"
            icon="i-lucide-download"
            :loading="installing"
            :disabled="!canInstall"
            @click="installSelected"
          />
        </div>
      </template>
    </UModal>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type {
  McpClientInstallResult,
  McpInstallScope,
  McpInstallSource,
  McpRegistryEntry,
  McpRegistryInput
} from '@shared/mcpRegistry'
import SettingsSection from './SettingsSection.vue'
import SettingsMcpLibrary from './SettingsMcpLibrary.vue'

const query = ref('')
const entries = ref<McpRegistryEntry[]>([])
const nextCursor = ref<string | undefined>()
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const activeView = ref<'marketplace' | 'library'>('marketplace')
const installOpen = ref(false)
const installEntry = ref<McpRegistryEntry | null>(null)
const installName = ref('')
const installScope = ref<McpInstallScope>('user')
const installClaude = ref(true)
const installCodex = ref(false)
const selectedSourceKey = ref('')
const environmentValues = reactive<Record<string, string>>({})
const installing = ref(false)
const installError = ref('')
const installResults = ref<McpClientInstallResult[]>([])

let debounceTimer: ReturnType<typeof setTimeout> | undefined
let requestId = 0

interface InstallSourceOption {
  key: string
  label: string
  source: McpInstallSource
  environmentInputs: Array<McpRegistryInput & { name: string }>
}

const currentSources = computed(() =>
  installEntry.value ? installSources(installEntry.value) : []
)
const selectedSource = computed(() =>
  currentSources.value.find((source) => source.key === selectedSourceKey.value)
)
const sourceItems = computed(() =>
  currentSources.value.map((source) => ({ label: source.label, value: source.key }))
)
const environmentInputs = computed(() => selectedSource.value?.environmentInputs ?? [])
const installTitle = computed(() =>
  installEntry.value
    ? installEntry.value.server.title || displayName(installEntry.value.server.name)
    : ''
)
const codexCompatible = computed(
  () =>
    installScope.value === 'user' &&
    selectedSource.value?.source.kind !== undefined &&
    !(
      selectedSource.value.source.kind === 'remote' &&
      selectedSource.value.source.transport === 'sse'
    )
)
const scopeItems = computed(() => [
  { label: 'User', value: 'user' },
  { label: 'Current project (Claude only)', value: 'project' }
])
const missingRequiredInput = computed(() =>
  environmentInputs.value.some(
    (input) => input.isRequired && !(environmentValues[input.name] || input.default)?.trim()
  )
)
const canInstall = computed(
  () =>
    !!selectedSource.value &&
    /^[a-zA-Z0-9._-]+$/.test(installName.value) &&
    (installClaude.value || installCodex.value) &&
    !missingRequiredInput.value &&
    !installing.value
)
const commandPreview = computed(() => {
  const source = selectedSource.value?.source
  if (!source) return ''
  const targets = [installClaude.value ? 'claude' : '', installCodex.value ? 'codex' : '']
    .filter(Boolean)
    .join(', ')
  if (source.kind === 'remote') {
    return `${targets || 'client'} mcp add ${installName.value} ${source.url}`
  }
  return `${targets || 'client'} mcp add ${installName.value} -- ${packageCommandPreview(source)}`
})

watch(query, () => {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => searchRegistry(), 300)
})

onMounted(() => searchRegistry())

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
  requestId += 1
})

watch([selectedSourceKey, installScope], () => {
  if (!codexCompatible.value) installCodex.value = false
  installError.value = ''
  installResults.value = []
  syncEnvironmentDefaults()
})

watch(installOpen, (open) => {
  if (open) return
  clearEnvironmentValues()
  installEntry.value = null
  installResults.value = []
  installError.value = ''
})

async function searchRegistry(): Promise<void> {
  const currentRequest = ++requestId
  loading.value = true
  loadingMore.value = false
  error.value = ''

  let response
  try {
    response = await window.api.mcpRegistrySearch({ search: query.value, limit: 30 })
  } catch (reason) {
    if (currentRequest !== requestId) return
    loading.value = false
    entries.value = []
    nextCursor.value = undefined
    error.value = reason instanceof Error ? reason.message : String(reason)
    return
  }
  if (currentRequest !== requestId) return

  loading.value = false
  if (!response.ok) {
    entries.value = []
    nextCursor.value = undefined
    error.value = response.error
    return
  }

  entries.value = response.result.servers
  nextCursor.value = response.result.metadata.nextCursor
}

async function loadMore(): Promise<void> {
  if (!nextCursor.value || loadingMore.value) return
  const currentRequest = requestId
  const cursor = nextCursor.value
  loadingMore.value = true
  error.value = ''

  let response
  try {
    response = await window.api.mcpRegistrySearch({
      search: query.value,
      cursor,
      limit: 30
    })
  } catch (reason) {
    if (currentRequest !== requestId) return
    loadingMore.value = false
    error.value = reason instanceof Error ? reason.message : String(reason)
    return
  }

  if (currentRequest !== requestId) return

  loadingMore.value = false
  if (!response.ok) {
    error.value = response.error
    return
  }

  entries.value.push(...response.result.servers)
  nextCursor.value = response.result.metadata.nextCursor
}

function displayName(name: string): string {
  return name.split('/').at(-1) ?? name
}

function transportLabels(entry: McpRegistryEntry): string[] {
  const labels = new Set<string>()
  for (const remote of entry.server.remotes ?? []) labels.add(formatTransport(remote.type))
  for (const pkg of entry.server.packages ?? []) labels.add(formatTransport(pkg.transport.type))
  return [...labels]
}

function formatTransport(transport: string): string {
  if (transport === 'streamable-http') return 'HTTP'
  return transport.toUpperCase()
}

function packageSummary(entry: McpRegistryEntry): string {
  const packageTypes = new Set(entry.server.packages?.map((pkg) => pkg.registryType.toUpperCase()))
  return [...packageTypes].join(', ')
}

function requiredInputCount(entry: McpRegistryEntry): number {
  let count = 0
  for (const remote of entry.server.remotes ?? []) {
    count += remote.headers?.filter((input) => input.isRequired).length ?? 0
  }
  for (const pkg of entry.server.packages ?? []) {
    count += pkg.environmentVariables?.filter((input) => input.isRequired).length ?? 0
  }
  return count
}

function formatDate(entry: McpRegistryEntry): string {
  const metadata = entry._meta['io.modelcontextprotocol.registry/official']
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
    new Date(metadata.publishedAt)
  )
}

function openExternal(url: string | undefined): void {
  if (url) window.api.mcpRegistryOpenExternal(url)
}

function installSources(entry: McpRegistryEntry): InstallSourceOption[] {
  const sources: InstallSourceOption[] = []

  for (const [index, remote] of (entry.server.remotes ?? []).entries()) {
    if (!remote.url || !['http', 'streamable-http', 'sse'].includes(remote.type)) continue
    if ((remote.headers?.length ?? 0) > 0) continue
    sources.push({
      key: `remote:${index}`,
      label: `${formatTransport(remote.type)} - ${remote.url}`,
      source: {
        kind: 'remote',
        transport: remote.type as 'http' | 'streamable-http' | 'sse',
        url: remote.url
      },
      environmentInputs: []
    })
  }

  for (const [index, pkg] of (entry.server.packages ?? []).entries()) {
    if (!['npm', 'pypi'].includes(pkg.registryType)) continue
    if (
      ![...(pkg.runtimeArguments ?? []), ...(pkg.packageArguments ?? [])].every(hasArgumentValue)
    ) {
      continue
    }
    sources.push({
      key: `package:${index}`,
      label: `${pkg.registryType.toUpperCase()} - ${pkg.identifier}`,
      source: {
        kind: 'package',
        registryType: pkg.registryType,
        identifier: pkg.identifier,
        version: pkg.version,
        runtimeHint: pkg.runtimeHint,
        runtimeArguments: pkg.runtimeArguments,
        packageArguments: pkg.packageArguments
      },
      environmentInputs: (pkg.environmentVariables ?? []).filter(
        (input): input is McpRegistryInput & { name: string } => !!input.name
      )
    })
  }

  return sources
}

function hasArgumentValue(argument: { value?: string; default?: string }): boolean {
  return !!(argument.value ?? argument.default)
}

function openInstall(entry: McpRegistryEntry): void {
  const sources = installSources(entry)
  if (sources.length === 0) return
  installEntry.value = entry
  installName.value = sanitizeServerName(displayName(entry.server.name))
  installScope.value = 'user'
  installClaude.value = true
  installCodex.value = false
  selectedSourceKey.value = sources[0].key
  installError.value = ''
  installResults.value = []
  clearEnvironmentValues()
  syncEnvironmentDefaults()
  installOpen.value = true
}

function sanitizeServerName(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return sanitized || 'mcp-server'
}

function clearEnvironmentValues(): void {
  for (const key of Object.keys(environmentValues)) delete environmentValues[key]
}

function syncEnvironmentDefaults(): void {
  const names = new Set(environmentInputs.value.map((input) => input.name))
  for (const key of Object.keys(environmentValues)) {
    if (!names.has(key)) delete environmentValues[key]
  }
  for (const input of environmentInputs.value) {
    if (!(input.name in environmentValues)) environmentValues[input.name] = input.default ?? ''
  }
}

function packageCommandPreview(source: Extract<McpInstallSource, { kind: 'package' }>): string {
  const runtime = source.runtimeHint || (source.registryType === 'npm' ? 'npx' : 'uvx')
  const argumentValues = (argumentsList: typeof source.runtimeArguments): string[] =>
    (argumentsList ?? []).flatMap((argument) => [
      ...(argument.type === 'named' && argument.name ? [argument.name] : []),
      argument.value ?? argument.default ?? ''
    ])
  const args = argumentValues(source.runtimeArguments)
  if (!source.runtimeHint && source.registryType === 'npm' && !args.includes('-y')) args.push('-y')
  const identifier = source.version
    ? source.registryType === 'npm'
      ? `${source.identifier}@${source.version}`
      : `${source.identifier}==${source.version}`
    : source.identifier
  return [runtime, ...args, identifier, ...argumentValues(source.packageArguments)].join(' ')
}

async function installSelected(): Promise<void> {
  const option = selectedSource.value
  if (!option || !canInstall.value) return
  installing.value = true
  installError.value = ''
  installResults.value = []

  const environment = Object.fromEntries(
    environmentInputs.value.map((input) => [
      input.name,
      environmentValues[input.name] || input.default || ''
    ])
  )

  try {
    const response = await window.api.mcpInstall({
      name: installName.value,
      scope: installScope.value,
      clients: [
        ...(installClaude.value ? (['claude'] as const) : []),
        ...(installCodex.value ? (['codex'] as const) : [])
      ],
      source: option.source,
      environment,
      marketplace: installEntry.value
        ? {
            serverName: installEntry.value.server.name,
            title: installEntry.value.server.title,
            version: installEntry.value.server.version
          }
        : undefined
    })
    if (!response.ok) {
      installError.value = response.error
      return
    }
    installResults.value = response.results
  } catch (reason) {
    installError.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    installing.value = false
  }
}
</script>
