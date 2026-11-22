<template>
  <div
    class="rounded-2xl transition-shadow"
    :class="isFileDragOver && 'ring-2 ring-primary/50'"
    @dragenter="onFileDragEnter"
    @dragover="onFileDragOver"
    @dragleave="onFileDragLeave"
    @drop="onFileDrop"
    @paste="onPaste"
  >
    <ContextCardStrip
      :conversation-id="TRAY"
      @action="onCardAction"
    />
    <UChatPrompt
      ref="promptRef"
      v-model="text"
      :rows="1"
      :maxrows="6"
      autoresize
      :submit-on-enter="!menu.isOpen.value"
      :placeholder="placeholder"
      variant="outline"
      color="neutral"
      :ui="PROMPT_UI"
      @submit="send"
      @keydown="onKeydown"
    >
      <template
        v-if="menu.isOpen.value || scopeLabel"
        #header
      >
        <!-- @ suggestions: runs, chains, directives, then project access -->
        <div
          v-if="menu.isOpen.value"
          class="flex w-full max-h-48 flex-col overflow-y-auto"
          role="listbox"
          aria-label="Pin to a run, chain, directive or project access"
        >
          <UButton
            v-for="(option, index) in menu.filtered.value"
            :key="option.key"
            :icon="option.icon"
            :label="option.label"
            color="neutral"
            :variant="index === menu.selectedIndex.value ? 'soft' : 'ghost'"
            size="xs"
            block
            class="justify-start"
            role="option"
            :aria-selected="index === menu.selectedIndex.value"
            @mousedown.prevent="menu.select(index)"
            @mouseenter="menu.selectedIndex.value = index"
          >
            <template #trailing>
              <span class="ms-auto type-supporting text-muted truncate">{{ option.detail }}</span>
            </template>
          </UButton>
          <p
            v-if="!menu.filtered.value.length"
            class="px-2 py-1 type-supporting text-muted"
          >
            No run, chain, directive or project access matches.
          </p>
        </div>
        <UTooltip
          v-else
          text="Remove the scope: it then acts across every run, chain, directive and project"
        >
          <UButton
            :icon="scopeIcon"
            :label="scopeLabel"
            trailing-icon="i-lucide-x"
            color="primary"
            variant="soft"
            size="xs"
            class="max-w-full"
            @click="familiar.tellScope = null"
          />
        </UTooltip>
      </template>
      <template #trailing>
        <div class="flex items-center gap-1.5">
          <UFieldGroup size="xs">
            <UTooltip
              v-for="item in MODE_ITEMS"
              :key="item.value"
              :text="
                mode === item.value
                  ? `${item.tooltip} Click again to let ${familiar.name} decide.`
                  : item.tooltip
              "
            >
              <UButton
                :label="item.label"
                :color="mode === item.value ? 'primary' : 'neutral'"
                :variant="mode === item.value ? 'soft' : 'ghost'"
                :aria-pressed="mode === item.value"
                @click="toggleMode(item.value)"
              />
            </UTooltip>
          </UFieldGroup>
          <UTooltip text="Attach files">
            <UButton
              icon="i-lucide-paperclip"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Attach files"
              @click="openFilePicker"
            />
          </UTooltip>
          <UTooltip
            v-if="!text && !scopeLabel"
            text="Type @ to pin a run, chain, directive or project access"
          >
            <UKbd
              value="@"
              size="md"
            />
          </UTooltip>
          <UTooltip :text="`Send to ${familiar.name}`">
            <UChatPromptSubmit
              :disabled="!canSend"
              :variant="canSend ? 'solid' : 'ghost'"
              :color="canSend ? 'primary' : 'neutral'"
              size="sm"
              :aria-label="`Send to ${familiar.name}`"
            />
          </UTooltip>
        </div>
      </template>
    </UChatPrompt>
  </div>
</template>

<script setup lang="ts">
/**
 * Tell Familiar… (spec-familiar-summary S8, §4.5): one prompt under the
 * feed's thread. With no scope it acts across every run, chain and directive; `@` pins it
 * to one run, chain (spec-familiar-chains §4.8), directive or project access,
 * shown as a removable chip. A directive (spec-familiar-sidekick
 * SK5): the turn is scoped to its project and works under it, so `@Research do
 * X` runs under Research. Sending opens a request (spec-familiar-sidekick SK2):
 * a supervisor turn whose card in the feed is the thread you reply on, so the
 * bar is free at once. Ask / Run (§4.5) tells the turn to do the work itself
 * or to start a run for it; with neither, the turn decides.
 */
import { computed, nextTick, ref, watch } from 'vue'
import {
  isSupervisorRun,
  STEER_MAX_CHARS,
  type RequestPin,
  type SuperviseInput,
  type SuperviseMode
} from '@shared/familiar/types'
import type { ContextCard } from '@shared/contextCards'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import { familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { useFileDrop } from '@renderer/composables/useFileDrop'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { parseAddress } from '@shared/familiar/squadThread'
import { useTypeaheadMenu } from '@renderer/composables/useTypeaheadMenu'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { familiarTrayKey, useContextCardsStore } from '@renderer/stores/contextCards'
import { useFamiliarStore, type TellScope } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { contextCardSnapshot } from '@renderer/utils/contextCardDisplay'
import { notifyError } from '@renderer/utils/notifyError'
import { chainBadge, DIRECTIVE_STATUS_BADGE, ACCESS_STATUS_BADGE } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

interface ScopeOption {
  key: string
  scope: TellScope
  label: string
  detail: string
  icon: string
}

/** Recent runs the `@` menu offers; older ones are on the Runs tab. */
const RUN_OPTIONS = 30
const CHAIN_ICON = 'i-lucide-link'
const DIRECTIVE_ICON = 'i-lucide-scroll-text'
const ACCESS_ICON = 'i-lucide-shield-half'
const PROMPT_UI = {
  root: 'gap-1.5 rounded-2xl px-3.5 py-1.5',
  base: 'pe-48 text-sm',
  trailing: 'items-center'
}

/** Ask / Run (spec-familiar-sidekick §4.5); neither leaves it to the supervisor. */
const MODE_ITEMS: { label: string; value: SuperviseMode; tooltip: string }[] = [
  { label: 'Ask', value: 'ask', tooltip: 'Ask: it answers or does it in the request turn.' },
  { label: 'Run', value: 'run', tooltip: 'Run: it starts a run to do the work.' }
]

const emit = defineEmits<{ sent: [] }>()

/** The bar's pin tray (SK10); a reply on a request would get `familiar:<requestId>`. */
const TRAY = familiarTrayKey()

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const contextCards = useContextCardsStore()
const settings = useSettingsStore()
const {
  isFileDragOver,
  onFileDragEnter,
  onFileDragOver,
  onFileDragLeave,
  onFileDrop,
  onPaste,
  openFilePicker
} = useFileDrop({ conversationId: () => TRAY })
const { goalLabel, accessName } = useFamiliarLabels()

const promptRef = ref<{ textareaRef: HTMLTextAreaElement | null } | null>(null)
const text = ref('')
const mode = ref<SuperviseMode | null>(null)

function toggleMode(value: SuperviseMode): void {
  mode.value = mode.value === value ? null : value
}

const options = computed<ScopeOption[]>(() => [
  ...familiar.runs
    .filter((run) => !isSupervisorRun(run))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RUN_OPTIONS)
    .map((run) => {
      const badge = familiarRunBadge(run)
      return {
        key: `run:${run.id}`,
        scope: { runId: run.id },
        label: goalLabel(run),
        detail: `${badge.label} · ${accessName(run.accessId)}`,
        icon: badge.icon
      }
    }),
  // Each workstream's live chain: a landed or stopped one takes no steering.
  ...familiar.chains
    .filter((chain) => chain.status !== 'landed' && chain.status !== 'stopped')
    .map((chain) => ({
      key: `chain:${chain.id}`,
      scope: { chainId: chain.id },
      label: `${chainWorkstream(chain.ownershipId)} chain`,
      detail: `${chain.phaseBranch} · ${chainBadge(chain).label}`,
      icon: CHAIN_ICON
    })),
  // A draft directive can't run yet.
  ...familiar.directives
    .filter((d) => d.status !== 'draft')
    .map((d) => ({
      key: `directive:${d.id}`,
      scope: { directiveId: d.id },
      label: d.name,
      detail: `Directive · ${accessName(d.accessId)}${
        d.status === 'live' ? '' : ` · ${DIRECTIVE_STATUS_BADGE[d.status].label}`
      }`,
      icon: DIRECTIVE_ICON
    })),
  ...familiar.accesses
    .filter((a) => a.status !== 'draft')
    .map((a) => ({
      key: `access:${a.id}`,
      scope: { accessId: a.id },
      label: a.name,
      detail: `Project access · ${ACCESS_STATUS_BADGE[a.status].label}`,
      icon: ACCESS_ICON
    }))
])

const menu = useTypeaheadMenu<ScopeOption>({
  input: text,
  trigger: '@',
  items: options,
  filter: (option, q) => `${option.label} ${option.detail}`.toLowerCase().includes(q.toLowerCase()),
  extractQuery: (value) => value.match(/(?:^|\s)@(\S*)$/)?.[1] ?? null
})

// One scope at a time: picking another replaces it.
menu.onSelect((option) => {
  familiar.tellScope = option.scope
  text.value = text.value.replace(/@\S*$/, '')
})

function chainWorkstream(ownershipId: string): string {
  return familiar.ownerships.find((o) => o.id === ownershipId)?.workstream ?? 'Workstream'
}

const scopeLabel = computed(() => {
  const scope = familiar.tellScope
  if (!scope) return ''
  if ('directiveId' in scope) {
    const name = familiar.directives.find((d) => d.id === scope.directiveId)?.name
    return `@directive ${name ?? scope.directiveId}`
  }
  if ('accessId' in scope) return `@access ${accessName(scope.accessId)}`
  if ('chainId' in scope) {
    const chain = familiar.chains.find((c) => c.id === scope.chainId)
    return `@chain ${chain ? chainWorkstream(chain.ownershipId) : scope.chainId}`
  }
  const run = familiar.runs.find((r) => r.id === scope.runId)
  return `@run ${run ? goalLabel(run) : scope.runId}`
})

const scopeIcon = computed(() => {
  const scope = familiar.tellScope
  if (scope && 'runId' in scope) return 'i-lucide-activity'
  if (scope && 'chainId' in scope) return CHAIN_ICON
  if (scope && 'accessId' in scope) return ACCESS_ICON
  return DIRECTIVE_ICON
})

const placeholder = computed(() =>
  familiar.tellScope
    ? `Tell ${familiar.name} what to do here…`
    : `Tell ${familiar.name} what to do…`
)

const sending = ref(false)
const canSend = computed(
  () => !sending.value && !!text.value.trim() && text.value.length <= STEER_MAX_CHARS
)

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && menu.isOpen.value) {
    e.preventDefault()
    text.value = text.value.replace(/@\S*$/, '')
    return
  }
  if (menu.onKeydown(e)) {
    e.preventDefault()
    e.stopPropagation()
  }
}

/** The scope chip as the request card keeps it. */
function pinOf(scope: TellScope): RequestPin {
  const label = scopeLabel.value
  if ('directiveId' in scope) return { kind: 'directive', id: scope.directiveId, label }
  if ('accessId' in scope) return { kind: 'access', id: scope.accessId, label }
  if ('chainId' in scope) return { kind: 'chain', id: scope.chainId, label }
  return { kind: 'run', id: scope.runId, label }
}

/**
 * What the turn sends: the ask opens a request card, which keeps the chip. A
 * directive pin scopes it to its project access and names the directive
 * explicitly, so it works under that directive.
 */
function superviseInput(prompt: string, scope: TellScope | null): SuperviseInput {
  if (!scope) return { text: prompt, origin: 'tell' }
  const pins = [pinOf(scope)]
  // tellScope is store state, so a reactive proxy: copy it, or IPC can't clone it.
  if (!('directiveId' in scope)) return { text: prompt, scope: { ...scope }, origin: 'tell', pins }
  const accessId = familiar.directives.find((d) => d.id === scope.directiveId)?.accessId
  return {
    text: prompt,
    directiveId: scope.directiveId,
    ...(accessId && { scope: { accessId: accessId } }),
    origin: 'tell',
    pins
  }
}

/**
 * The tray's pins, for the turn (SK10): serialized with images as files every
 * brand can Read, and snapshotted for the request card's "you" bubble.
 */
async function pinnedContext(): Promise<Pick<SuperviseInput, 'context' | 'contextPins'>> {
  const cards = contextCards.pinnedCardsFor(TRAY)
  if (!cards.length) return {}
  const imagePaths = await contextCards.imagePathsFor(TRAY)
  return {
    context: contextCards.serialize({ imageMode: 'file', imagePaths }, TRAY),
    contextPins: cards.map((c) => contextCardSnapshot(c, imagePaths[c.id]))
  }
}

/** A chip's quick action: say it in the prompt, about that pin. */
async function onCardAction(action: string, card: ContextCard): Promise<void> {
  text.value = `${action} the pinned ${card.title}`
  await nextTick()
  promptRef.value?.textareaRef?.focus()
}

const squad = useSquadThreads()

/** `!vivi …` goes to that squad Familiar's thread, which opens in the Hub chat (WS37-8). */
async function sendToSquad(): Promise<boolean> {
  const addressed = parseAddress(
    text.value,
    squad.roster.value.filter((f) => f.on)
  )
  if (!addressed) return false
  sending.value = true
  try {
    const outcome = await squad.deliver(addressed.text, addressed.familiar, 'name')
    if ('error' in outcome) {
      notifyError({
        title: `Couldn't send it to ${squad.nameOf(addressed.familiar)}`,
        description: outcome.error
      })
      return true
    }
    text.value = ''
    await squad.openThread(addressed.familiar)
  } catch (err) {
    notifyError({ title: `Couldn't send it to ${squad.nameOf(addressed.familiar)}`, error: err })
  } finally {
    sending.value = false
  }
  return true
}

async function send(): Promise<void> {
  if (!canSend.value) return
  if (await sendToSquad()) return
  if (!familiar.running) {
    notifyError({
      title: `${familiar.name} is off`,
      description: 'Turn Familiar on in Settings, then send it again.',
      icon: 'i-lucide-cat',
      actions: [
        {
          label: 'Open Settings',
          icon: 'i-lucide-settings',
          onClick: () => openSettingsAt({ section: 'familiar' })
        }
      ]
    })
    return
  }
  sending.value = true
  try {
    const run = await actions.tell({
      ...superviseInput(text.value.trim(), familiar.tellScope),
      ...(mode.value && { mode: mode.value }),
      ...(await pinnedContext())
    })
    if (!run) return
    text.value = ''
    mode.value = null
    if (settings.get('contextCards.autoDismissOnSend')) contextCards.clearAll(TRAY)
    watchedRunId.value = run.id
    emit('sent')
  } finally {
    sending.value = false
  }
}

// ── The sent turn's admission ───────────────────────────────────────────────
// A turn that can't start (spent cap, draft directive, no agent) says why once.

const watchedRunId = ref<string | null>(null)
const watchedRun = computed(() => familiar.runs.find((r) => r.id === watchedRunId.value))

watch(watchedRun, (run) => {
  if (!run) return
  const reason = run.recovery?.stopReason
  const held = run.state === 'parked' || (run.state === 'queued' && !!reason)
  if (!held && run.state === 'queued') return
  watchedRunId.value = null
  if (!held) return
  const access = familiar.accesses.find((a) => a.id === run.accessId)
  notifyError({
    title: `${familiar.name} can't act on that yet`,
    description: `${reason ?? 'The turn is parked'}. ${
      run.state === 'parked'
        ? 'Fix it on the Directives tab, then send it again.'
        : "It starts once that clears. If it's today's budget, raise the project access's daily cap."
    }`,
    icon: 'i-lucide-circle-pause',
    actions: access
      ? [
          {
            label: access.kind === 'project' ? 'Open project access' : 'Open directives',
            icon: ACCESS_ICON,
            onClick: () => {
              if (access.kind === 'project') familiar.editAccess(access)
              else familiar.tab = 'directives'
            }
          }
        ]
      : []
  })
})

// ── Focus on request (palette, shortcut, Steer…) ────────────────────────────

watch(
  () => familiar.tellFocusRequested,
  async (requested) => {
    if (!requested) return
    await nextTick()
    promptRef.value?.textareaRef?.focus()
    familiar.tellFocusRequested = false
  },
  { immediate: true }
)
</script>
