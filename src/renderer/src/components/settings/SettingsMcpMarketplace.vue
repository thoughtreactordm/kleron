<template>
  <SettingsSection
    label="MCP Marketplace"
    description="Discover public Model Context Protocol servers from the official MCP Registry."
  >
    <div class="space-y-4">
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

            <UTooltip text="Client installation adapters are the next Marketplace phase">
              <span class="inline-flex">
                <UButton
                  label="Install"
                  icon="i-lucide-download"
                  size="xs"
                  variant="soft"
                  disabled
                  title="Client installation adapters are the next Marketplace phase"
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
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { McpRegistryEntry } from '@shared/mcpRegistry'
import SettingsSection from './SettingsSection.vue'

const query = ref('')
const entries = ref<McpRegistryEntry[]>([])
const nextCursor = ref<string | undefined>()
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')

let debounceTimer: ReturnType<typeof setTimeout> | undefined
let requestId = 0

watch(query, () => {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => searchRegistry(), 300)
})

onMounted(() => searchRegistry())

onBeforeUnmount(() => {
  if (debounceTimer) clearTimeout(debounceTimer)
  requestId += 1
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
</script>
