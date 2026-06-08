<template>
  <div class="space-y-4">
    <UCard>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-sm font-medium">Installed MCP Servers</p>
          <p class="text-xs text-muted">
            Live configuration from Claude Code and Codex for this project and user account.
          </p>
        </div>
        <UButton
          label="Refresh"
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="loading"
          @click="loadLibrary"
        />
      </div>
    </UCard>

    <div
      v-if="loading && entries.length === 0"
      class="grid gap-3"
    >
      <USkeleton
        v-for="index in 3"
        :key="index"
        class="h-32 w-full"
      />
    </div>

    <UCard
      v-else-if="error"
      class="border-error/30"
    >
      <div class="flex items-start gap-3">
        <UIcon
          name="i-lucide-circle-alert"
          class="mt-0.5 size-5 text-error"
        />
        <div>
          <p class="text-sm font-medium">Could not load the MCP Library</p>
          <p class="mt-1 text-xs text-muted">{{ error }}</p>
        </div>
      </div>
    </UCard>

    <div
      v-else-if="entries.length === 0"
      class="rounded-lg border border-dashed border-default p-8 text-center"
    >
      <UIcon
        name="i-lucide-library"
        class="mx-auto mb-2 size-6 text-muted"
      />
      <p class="text-sm font-medium">No MCP servers configured</p>
      <p class="mt-1 text-xs text-muted">Install one from the Marketplace or configure a client.</p>
    </div>

    <template v-else>
      <UCard
        v-for="entry in entries"
        :key="entry.id"
      >
        <div class="space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <p class="text-sm font-semibold">{{ entry.name }}</p>
                <UBadge
                  :color="entry.client === 'claude' ? 'warning' : 'neutral'"
                  variant="soft"
                  size="sm"
                >
                  {{ clientLabel(entry.client) }}
                </UBadge>
                <UBadge
                  color="neutral"
                  variant="outline"
                  size="sm"
                >
                  {{ scopeLabel(entry.scope) }}
                </UBadge>
                <UBadge
                  color="primary"
                  variant="soft"
                  size="sm"
                >
                  {{ formatTransport(entry.transport) }}
                </UBadge>
                <UBadge
                  v-if="entry.marketplace"
                  color="success"
                  variant="soft"
                  size="sm"
                >
                  Marketplace
                </UBadge>
                <UBadge
                  v-if="entry.enabled === false"
                  color="warning"
                  variant="soft"
                  size="sm"
                >
                  Disabled
                </UBadge>
              </div>
              <p
                v-if="entry.marketplace"
                class="mt-1 text-xs text-muted"
              >
                {{ entry.marketplace.title || entry.marketplace.serverName }} · v{{
                  entry.marketplace.version
                }}
              </p>
            </div>
          </div>

          <div class="rounded-md bg-elevated/50 p-3 font-mono text-xs text-muted">
            {{ connectionSummary(entry) }}
          </div>

          <div
            v-if="entry.environmentNames.length > 0"
            class="flex flex-wrap items-center gap-2 text-xs text-muted"
          >
            <span>Environment:</span>
            <code
              v-for="name in entry.environmentNames"
              :key="name"
              class="rounded bg-elevated px-1.5 py-0.5"
            >
              {{ name }}
            </code>
          </div>
        </div>
      </UCard>
    </template>

    <div
      v-if="warnings.length > 0"
      class="rounded-lg border border-warning/30 bg-warning/5 p-3"
    >
      <p class="text-xs font-medium text-warning">Some client configurations could not be read</p>
      <p
        v-for="warning in warnings"
        :key="warning"
        class="mt-1 text-xs text-muted"
      >
        {{ warning }}
      </p>
    </div>

    <p class="text-xs text-muted">
      Library status means configured, not connected. Kleron does not launch servers during
      inventory refresh.
    </p>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { McpInstallClient, McpLibraryEntry } from '@shared/mcpRegistry'

const entries = ref<McpLibraryEntry[]>([])
const warnings = ref<string[]>([])
const loading = ref(false)
const error = ref('')

onMounted(() => loadLibrary())

async function loadLibrary(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const response = await window.api.mcpLibraryList()
    if (!response.ok) {
      error.value = response.error
      return
    }
    entries.value = response.entries
    warnings.value = response.warnings
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

function clientLabel(client: McpInstallClient): string {
  return client === 'claude' ? 'Claude Code' : 'Codex'
}

function scopeLabel(scope: McpLibraryEntry['scope']): string {
  if (scope === 'user') return 'Global'
  if (scope === 'project') return 'Project'
  return 'Local project'
}

function formatTransport(transport: string): string {
  return transport === 'streamable_http' || transport === 'streamable-http'
    ? 'HTTP'
    : transport.toUpperCase()
}

function connectionSummary(entry: McpLibraryEntry): string {
  if (entry.url) return entry.url
  return (
    [entry.command, ...(entry.args ?? [])].filter(Boolean).join(' ') ||
    'Configuration details unavailable'
  )
}
</script>
