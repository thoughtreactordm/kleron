<template>
  <UModal
    :open="open"
    :title="modalTitle"
    :ui="{ content: 'sm:max-w-xl' }"
    @update:open="onOpenChange"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs
          v-model="activeTab"
          :items="TAB_ITEMS"
          variant="link"
          size="sm"
          :content="false"
        />

        <!-- Tab 1: Paste URL -->
        <div
          v-if="activeTab === 'url'"
          class="space-y-3"
        >
          <UFormField
            label="Ticket URL"
            description="Paste a Jira, GitHub Issue, Linear, or any http(s) URL (or owner/repo#123)."
          >
            <UInput
              v-model="urlInput"
              autofocus
              icon="i-lucide-link"
              :placeholder="TICKET_URL_PLACEHOLDER"
              class="w-full"
              @keydown.enter.prevent="submit"
            />
          </UFormField>

          <div
            v-if="urlInput.trim()"
            class="flex items-center gap-2 text-xs"
          >
            <template v-if="parsedUrl">
              <UBadge
                :color="providerBadgeColor(parsedUrl.provider)"
                variant="subtle"
                size="sm"
                :icon="providerIcon(parsedUrl.provider)"
                :label="providerLabel(parsedUrl.provider)"
              />
              <UBadge
                color="neutral"
                variant="outline"
                size="sm"
                :label="parsedUrl.key"
                class="font-mono"
              />
              <span
                v-if="parsedUrl.provider === 'link'"
                class="text-muted"
              >
                Saved as a link-only reference
              </span>
            </template>
            <span
              v-else-if="!parsingUrl"
              class="text-warning"
            >
              Enter a valid http(s) URL or GitHub shorthand (owner/repo#42).
            </span>
          </div>
        </div>

        <!-- Tab 2: Assigned to me / Search -->
        <div
          v-else
          class="space-y-3"
        >
          <div
            v-if="checkingProviders"
            class="flex items-center gap-2 py-6 text-sm text-muted justify-center"
          >
            <UIcon
              name="i-lucide-loader-2"
              class="size-4 animate-spin"
            />
            <span>Checking configured trackers…</span>
          </div>

          <div
            v-else-if="configuredProviders.length === 0"
            class="rounded-lg border border-default p-4 text-center space-y-2"
          >
            <p class="type-item-title text-default">No external trackers configured yet</p>
            <p class="text-xs text-muted">
              Connect Jira, GitHub (PAT or signed-in gh CLI), or Linear in Settings, or use the
              Paste URL tab for link-only references.
            </p>
            <UButton
              size="xs"
              variant="soft"
              icon="i-lucide-settings"
              label="Open Settings → Kanban"
              @click="goToTrackerSettings"
            />
          </div>

          <template v-else>
            <div class="flex items-center gap-2">
              <USelect
                v-model="searchProvider"
                :items="providerSelectItems"
                value-key="value"
                size="sm"
                class="w-36 shrink-0"
              />
              <UInput
                v-model="searchQuery"
                size="sm"
                icon="i-lucide-search"
                placeholder="Search issues (leave empty for Assigned to me)"
                class="min-w-0 flex-1"
                @keydown.escape="searchQuery = ''"
              />
              <UTooltip text="Tracker settings">
                <UButton
                  size="sm"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-settings"
                  aria-label="Open tracker settings"
                  @click="goToTrackerSettings"
                />
              </UTooltip>
            </div>

            <div
              class="max-h-56 overflow-y-auto rounded-lg ring-1 ring-default divide-y divide-default"
            >
              <div
                v-if="searching"
                class="flex items-center justify-center gap-2 py-6 text-xs text-muted"
              >
                <UIcon
                  name="i-lucide-loader-2"
                  class="size-4 animate-spin"
                />
                <span>{{ searchQuery.trim() ? 'Searching…' : 'Loading assigned issues…' }}</span>
              </div>
              <div
                v-else-if="searchError"
                class="p-3 text-xs text-error flex items-start gap-2"
              >
                <UIcon
                  name="i-lucide-alert-circle"
                  class="size-4 shrink-0 mt-0.5"
                />
                <span>{{ searchError }}</span>
              </div>
              <div
                v-else-if="searchItems.length === 0"
                class="py-6 text-center text-xs text-muted"
              >
                {{
                  searchQuery.trim()
                    ? `No issues match “${searchQuery.trim()}”.`
                    : 'No open issues assigned to you.'
                }}
              </div>
              <button
                v-for="item in searchItems"
                v-else
                :key="`${item.provider}:${item.key}`"
                type="button"
                class="w-full text-left px-3 py-2 flex flex-col gap-1 transition-colors hover:bg-elevated/60"
                :class="
                  selectedIssue?.key === item.key && selectedIssue?.provider === item.provider
                    ? 'bg-elevated'
                    : ''
                "
                @click="selectIssue(item)"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <UBadge
                    color="neutral"
                    variant="outline"
                    size="xs"
                    :label="item.key"
                    class="shrink-0 font-mono"
                  />
                  <span class="type-item-title min-w-0 flex-1 truncate text-default">
                    {{ item.title }}
                  </span>
                  <UBadge
                    :color="statusBadgeColor(item.statusCategory)"
                    variant="subtle"
                    size="xs"
                    :label="item.statusName || item.statusCategory"
                    class="shrink-0"
                  />
                </div>
                <div
                  v-if="item.labels.length > 0"
                  class="flex flex-wrap items-center gap-1"
                >
                  <UBadge
                    v-for="lbl in item.labels.slice(0, 5)"
                    :key="lbl"
                    color="neutral"
                    variant="soft"
                    size="xs"
                    :label="lbl"
                  />
                </div>
              </button>
            </div>
          </template>
        </div>

        <USeparator />

        <!-- Target Workstream Choice -->
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <p class="type-section-label text-muted">Destination</p>
            <UFieldGroup
              size="xs"
              aria-label="Import target"
            >
              <UButton
                :label="`New ${singularLower}`"
                :variant="targetMode === 'create' ? 'subtle' : 'outline'"
                :color="targetMode === 'create' ? 'primary' : 'neutral'"
                @click="targetMode = 'create'"
              />
              <UButton
                :label="`Existing ${singularLower}`"
                :variant="targetMode === 'bind' ? 'subtle' : 'outline'"
                :color="targetMode === 'bind' ? 'primary' : 'neutral'"
                :disabled="kanban.workstreams.length === 0"
                @click="targetMode = 'bind'"
              />
            </UFieldGroup>
          </div>

          <template v-if="targetMode === 'create'">
            <div class="grid grid-cols-3 gap-3">
              <UFormField
                :label="`${typeName} name`"
                class="col-span-2"
              >
                <UInput
                  v-model="createForm.name"
                  :placeholder="selectedIssue?.title || 'Leave blank to use ticket title'"
                  class="w-full"
                  @input="nameManuallyEdited = true"
                />
              </UFormField>
              <UFormField
                label="Tag"
                :help="`Auto: ${nextTagPreview}`"
              >
                <UInput
                  v-model="createForm.tag"
                  :placeholder="nextTagPreview"
                  class="w-full"
                />
              </UFormField>
            </div>

            <UFormField label="Color">
              <div
                class="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Color"
              >
                <UTooltip text="No color">
                  <UButton
                    size="xs"
                    square
                    color="neutral"
                    icon="i-lucide-ban"
                    :variant="createForm.color === '' ? 'solid' : 'outline'"
                    aria-label="No color"
                    :aria-pressed="createForm.color === ''"
                    :ui="{ base: 'rounded-full' }"
                    @click="createForm.color = ''"
                  />
                </UTooltip>
                <UTooltip
                  v-for="color in WORKSTREAM_COLORS"
                  :key="color"
                  :text="workstreamColorName(color)"
                >
                  <UButton
                    size="xs"
                    square
                    :color="color"
                    :variant="createForm.color === color ? 'solid' : 'soft'"
                    :icon="createForm.color === color ? 'i-lucide-check' : 'i-lucide-circle'"
                    :aria-label="workstreamColorName(color)"
                    :aria-pressed="createForm.color === color"
                    :ui="{ base: 'rounded-full' }"
                    @click="createForm.color = color"
                  />
                </UTooltip>
              </div>
            </UFormField>
          </template>

          <template v-else>
            <UFormField :label="`Bind to ${singularLower}`">
              <USelectMenu
                v-model="selectedWorkstreamTag"
                :items="workstreamItems"
                value-key="value"
                :filter-fields="['label', 'description', 'value']"
                :search-input="{ placeholder: `Search ${pluralLower}…` }"
                :ui="{ viewport: 'max-h-60' }"
                :placeholder="`Select a ${singularLower}`"
                class="w-full"
              >
                <template #item-leading="{ item }">
                  <span
                    class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                    :style="workstreamDotStyle(item.color)"
                  />
                </template>
              </USelectMenu>
            </UFormField>
            <p
              v-if="selectedExistingWorkstream?.ticket"
              class="text-xs text-warning"
            >
              Currently bound to {{ selectedExistingWorkstream.ticket.key }}. Binding a new ticket
              will replace the existing link and reset its snapshot baseline.
            </p>
          </template>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close')"
        />
        <UButton
          :label="targetMode === 'create' ? 'Import' : 'Bind ticket'"
          :icon="targetMode === 'create' ? 'i-lucide-download' : 'i-lucide-link'"
          :disabled="!canSubmit"
          :loading="submitting"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
import type {
  NormalizedTicket,
  TicketSnapshotView,
  TicketStatusCategory,
  TrackerParsedUrl,
  TrackerProvider
} from '@shared/trackers'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'
import { WORKSTREAM_COLORS, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import {
  pluralizeTypeName,
  previewNextWorkstreamTag,
  workstreamColorName
} from '@renderer/utils/workstreamLabel'

type SearchableProvider = 'jira' | 'github' | 'linear'

const TICKET_URL_PLACEHOLDER = 'https://company.atlassian.net/browse/PROJ-123'

const TAB_ITEMS = [
  { label: 'Paste URL', value: 'url', icon: 'i-lucide-link' },
  { label: 'Assigned to me / Search', value: 'search', icon: 'i-lucide-search' }
]

const props = defineProps<{
  open: boolean
  targetWorkstreamTag?: string | null
}>()

const emit = defineEmits<{
  close: []
  bound: [payload: { workstream: Workstream; snapshot: TicketSnapshotView }]
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const toast = useToast()

const activeTab = ref<'url' | 'search'>('url')
const targetMode = ref<'create' | 'bind'>('create')
const selectedWorkstreamTag = ref('')
const submitting = ref(false)

// Paste URL tab state
const urlInput = ref('')
const parsedUrl = ref<TrackerParsedUrl | null>(null)
const parsingUrl = ref(false)
let parseTimer: ReturnType<typeof setTimeout> | null = null
let parseSeq = 0

// Search tab state
const checkingProviders = ref(false)
const configuredProviders = ref<SearchableProvider[]>([])
const searchProvider = ref<SearchableProvider>('github')
const searchQuery = ref('')
const searching = ref(false)
const searchError = ref('')
const searchItems = ref<NormalizedTicket[]>([])
const selectedIssue = ref<NormalizedTicket | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0
let providersChecked = false

// New workstream form
const nameManuallyEdited = ref(false)
const createForm = reactive({
  name: '',
  tag: '',
  color: ''
})

const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const singularLower = computed(() => typeName.value.toLowerCase())
const pluralLower = computed(() => pluralizeTypeName(typeName.value).toLowerCase())

const modalTitle = computed(() =>
  props.targetWorkstreamTag ? `Bind ticket to ${props.targetWorkstreamTag}` : 'Import ticket'
)

const nextTagPreview = computed(() =>
  previewNextWorkstreamTag(
    kanban.workstreamConfig.typeInitial,
    kanban.workstreamConfig.numberingModel,
    kanban.workstreams.length
  )
)

const workstreamItems = computed(() =>
  kanban.workstreams.map((ws) => ({
    label: `${ws.tag} · ${ws.name}`,
    description: ws.ticketKey ? `Ticket: ${ws.ticketKey}` : ws.description || undefined,
    value: ws.tag,
    color: ws.color ?? ''
  }))
)

const selectedExistingWorkstream = computed(() =>
  selectedWorkstreamTag.value ? kanban.workstreamByTag(selectedWorkstreamTag.value) : undefined
)

const providerSelectItems = computed(() =>
  configuredProviders.value.map((p) => ({
    label: providerLabel(p),
    value: p
  }))
)

const canSubmit = computed(() => {
  if (submitting.value) return false
  const hasTicket =
    activeTab.value === 'url' ? parsedUrl.value !== null : selectedIssue.value !== null
  if (!hasTicket) return false
  if (targetMode.value === 'bind' && !selectedWorkstreamTag.value) return false
  return true
})

function providerLabel(provider: TrackerProvider): string {
  switch (provider) {
    case 'jira':
      return 'Jira'
    case 'github':
      return 'GitHub'
    case 'linear':
      return 'Linear'
    case 'link':
      return 'Link'
  }
}

function providerIcon(provider: TrackerProvider): string {
  switch (provider) {
    case 'jira':
      return 'i-lucide-ticket'
    case 'github':
      return 'i-lucide-github'
    case 'linear':
      return 'i-lucide-square-kanban'
    case 'link':
      return 'i-lucide-globe'
  }
}

function providerBadgeColor(
  provider: TrackerProvider
): 'primary' | 'info' | 'secondary' | 'neutral' {
  switch (provider) {
    case 'jira':
      return 'info'
    case 'github':
      return 'neutral'
    case 'linear':
      return 'secondary'
    case 'link':
      return 'neutral'
  }
}

function statusBadgeColor(category: TicketStatusCategory): 'success' | 'info' | 'neutral' {
  switch (category) {
    case 'done':
      return 'success'
    case 'in-progress':
      return 'info'
    default:
      return 'neutral'
  }
}

function resetState(): void {
  activeTab.value = 'url'
  urlInput.value = ''
  parsedUrl.value = null
  parsingUrl.value = false
  searchQuery.value = ''
  searchError.value = ''
  searchItems.value = []
  selectedIssue.value = null
  nameManuallyEdited.value = false
  createForm.name = ''
  createForm.tag = ''
  createForm.color = ''
  providersChecked = false

  if (props.targetWorkstreamTag && kanban.workstreamByTag(props.targetWorkstreamTag)) {
    targetMode.value = 'bind'
    selectedWorkstreamTag.value = props.targetWorkstreamTag
  } else {
    targetMode.value = 'create'
    selectedWorkstreamTag.value = kanban.workstreams[0]?.tag ?? ''
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      resetState()
    } else {
      clearTimers()
    }
  },
  { immediate: true }
)

watch(urlInput, (val) => {
  if (parseTimer) clearTimeout(parseTimer)
  const trimmed = val.trim()
  if (!trimmed) {
    parsedUrl.value = null
    parsingUrl.value = false
    return
  }
  parsingUrl.value = true
  const seq = ++parseSeq
  parseTimer = setTimeout(async () => {
    try {
      const parsed = await window.api.trackerParseUrl(trimmed)
      if (seq === parseSeq) parsedUrl.value = parsed
    } catch {
      // Transient parse error — leave unparsed so the user can edit the URL.
      if (seq === parseSeq) parsedUrl.value = null
    } finally {
      if (seq === parseSeq) parsingUrl.value = false
    }
  }, 150)
})

watch(activeTab, (tab) => {
  if (tab === 'search' && props.open && !providersChecked) {
    void detectConfiguredProviders()
  }
})

watch(searchProvider, () => {
  if (activeTab.value === 'search' && configuredProviders.value.includes(searchProvider.value)) {
    selectedIssue.value = null
    void runSearch()
  }
})

watch(searchQuery, () => {
  if (activeTab.value !== 'search' || configuredProviders.value.length === 0) return
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void runSearch()
  }, 300)
})

function clearTimers(): void {
  if (parseTimer) {
    clearTimeout(parseTimer)
    parseTimer = null
  }
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
}

onBeforeUnmount(clearTimers)

async function detectConfiguredProviders(): Promise<void> {
  checkingProviders.value = true
  providersChecked = true
  const found: SearchableProvider[] = []
  try {
    const secrets = await window.api.secretsStatus()
    const hasSecret = (
      k: 'trackers.jira.token' | 'trackers.github.token' | 'trackers.linear.apiKey'
    ): boolean => Boolean(secrets.configured?.[k])

    const jiraBaseUrl = settingsStore.get('trackers.jira.baseUrl').trim()
    const jiraAuthMode = settingsStore.get('trackers.jira.authMode')
    const jiraEmail = settingsStore.get('trackers.jira.email').trim()
    const jiraReady =
      Boolean(jiraBaseUrl) &&
      hasSecret('trackers.jira.token') &&
      (jiraAuthMode === 'pat' || Boolean(jiraEmail))
    if (jiraReady) found.push('jira')

    if (hasSecret('trackers.github.token')) {
      found.push('github')
    } else {
      try {
        const ghCheck = await window.api.trackerTestConnection('github')
        if (ghCheck.ok) found.push('github')
      } catch {
        // gh CLI unavailable or not signed in — omit GitHub from configured list.
      }
    }

    if (hasSecret('trackers.linear.apiKey')) {
      found.push('linear')
    }
  } catch (err) {
    notifyError({ title: 'Could not inspect tracker settings', error: err })
  } finally {
    configuredProviders.value = found
    checkingProviders.value = false
    if (found.length > 0) {
      if (!found.includes(searchProvider.value)) {
        searchProvider.value = found[0]
      }
      void runSearch()
    }
  }
}

async function runSearch(): Promise<void> {
  if (!configuredProviders.value.includes(searchProvider.value)) return
  const seq = ++searchSeq
  searching.value = true
  searchError.value = ''
  try {
    const res = await window.api.trackerSearch(searchProvider.value, searchQuery.value.trim())
    if (seq !== searchSeq) return
    searchItems.value = res.items
  } catch (err) {
    if (seq !== searchSeq) return
    searchItems.value = []
    searchError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

function selectIssue(item: NormalizedTicket): void {
  selectedIssue.value = item
  if (targetMode.value === 'create' && !nameManuallyEdited.value) {
    createForm.name = item.title
  }
}

function goToTrackerSettings(): void {
  emit('close')
  openSettingsAt({ section: 'kanban' })
}

function onOpenChange(isOpen: boolean): void {
  if (!isOpen) emit('close')
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  try {
    const ticketRef =
      activeTab.value === 'url'
        ? parsedUrl.value
        : selectedIssue.value
          ? {
              provider: selectedIssue.value.provider,
              key: selectedIssue.value.key,
              url: selectedIssue.value.url
            }
          : null
    if (!ticketRef) return

    const result = await window.api.trackerBindWorkstream({
      url: ticketRef.url,
      provider: ticketRef.provider,
      key: ticketRef.key,
      ...(targetMode.value === 'create'
        ? {
            createWorkstream: {
              name: createForm.name.trim() || undefined,
              tag: createForm.tag.trim() || undefined,
              color: createForm.color || undefined
            }
          }
        : {
            workstreamTag: selectedWorkstreamTag.value
          })
    })

    await kanban.loadWorkstreams()
    toast.add({
      title:
        targetMode.value === 'create'
          ? `Imported ${result.workstream.ticketKey ?? result.workstream.tag}`
          : `Bound ${result.workstream.ticketKey ?? 'ticket'} to ${result.workstream.tag}`,
      description: result.workstream.name,
      icon: 'i-lucide-ticket',
      color: 'success'
    })
    emit('bound', result)
    emit('close')
  } catch (error) {
    notifyError({
      title: targetMode.value === 'create' ? 'Could not import ticket' : 'Could not bind ticket',
      error
    })
  } finally {
    submitting.value = false
  }
}
</script>
