<template>
  <!-- Conversational New Project flow with Lightweight Blueprints (Spec HB21, HB22).
       Calm prose aesthetic aligned with ProjectChat: Blueprint clicks update the lead and Launch
       Card in place without appending bubbles above the picker; follow-up turns render below. -->
  <section
    aria-label="New project"
    data-hub-new-project
    class="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden"
    @dragenter="onFileDragEnter"
    @dragover="onFileDragOver"
    @dragleave="onFileDragLeave"
    @drop="onFileDrop"
  >
    <!-- File & Hub Vault drop overlay (pointer-events: none — purely visual) -->
    <div
      class="pointer-events-none absolute inset-0 z-50 flex items-center justify-center transition-opacity duration-200"
      :class="isFileDragOver ? 'opacity-100' : 'opacity-0 invisible'"
    >
      <div
        class="absolute inset-1 rounded-lg border-2 border-dashed border-primary/50 bg-primary/5"
      />
      <div class="relative flex flex-col items-center gap-2">
        <UIcon
          name="i-tabler-file-plus"
          class="size-8 text-primary"
        />
        <span class="type-item-title select-none text-primary">Drop to add context</span>
      </div>
    </div>

    <header
      class="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2"
    >
      <UButton
        icon="i-tabler-arrow-left"
        label="Back to Hub"
        color="neutral"
        variant="ghost"
        size="xs"
        data-new-project-back
        @click="newProject.close()"
      />
      <h2 class="type-panel-title text-muted">New Project</h2>
    </header>

    <div
      ref="scrollAreaRef"
      class="min-h-0 flex-1 overflow-y-auto"
    >
      <article class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8 text-base leading-7">
        <!-- Optional opening user prompt when launched from a Hub chat prompt -->
        <div
          v-if="initialPromptText"
          class="ms-auto max-w-[85%] rounded-2xl rounded-br-md bg-elevated px-4 py-2.5 text-highlighted"
          data-new-project-initial-prompt
        >
          {{ initialPromptText }}
        </div>

        <!-- Main turn: reactive prose lead + compact Blueprint picker + clean Launch Card -->
        <div
          class="flex gap-3"
          data-new-project-main-turn
        >
          <HubGlyph class="mt-1 size-5 shrink-0 text-primary" />
          <div class="min-w-0 flex-1 space-y-4">
            <p
              v-if="selectedBlueprint"
              class="text-base leading-7 text-default"
              data-new-project-lead
            >
              Matched the
              <strong class="font-medium text-highlighted">{{ selectedBlueprint.name }}</strong>
              blueprint — it sets up <code class="text-sm">.kleron/</code>, a tailored
              <code class="text-sm">AGENTS.md</code>, an initial git commit, and your
              {{ selectedBlueprint.recommendedPreset }} workspace layout without stale boilerplate.
              Pick a blueprint, name, and folder below, or tell me what you're building.
            </p>

            <!-- Compact divide-y Blueprint selector (built-ins + saved custom Blueprints) -->
            <div
              role="radiogroup"
              aria-label="Project blueprints"
              data-blueprint-list
              class="fx-card divide-y divide-default overflow-hidden rounded-xl border border-default bg-default"
            >
              <button
                v-for="bp in blueprints"
                :key="bp.id"
                type="button"
                role="radio"
                :aria-checked="selectedBlueprintId === bp.id"
                :data-blueprint-item="bp.id"
                class="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-elevated/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                :class="selectedBlueprintId === bp.id ? 'bg-elevated/60' : ''"
                @click="selectBlueprint(bp)"
              >
                <UIcon
                  :name="bp.icon"
                  class="size-4 shrink-0"
                  :class="selectedBlueprintId === bp.id ? 'text-primary' : 'text-muted'"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="type-item-title text-highlighted">{{ bp.name }}</span>
                    <span
                      v-if="!bp.builtin"
                      class="text-xs font-normal text-primary"
                      data-blueprint-custom-badge
                    >
                      · Saved custom
                    </span>
                  </div>
                  <p class="truncate text-xs text-muted">{{ bp.tagline }}</p>
                </div>
                <span class="hidden shrink-0 text-xs text-dimmed sm:inline">
                  {{ bp.recommendedPreset }}
                </span>
                <UIcon
                  v-if="selectedBlueprintId === bp.id"
                  name="i-tabler-check"
                  class="size-4 shrink-0 text-primary"
                />
              </button>
            </div>

            <!-- Launch Card: project name input, folder location & picker, concise summary, live-chat switch & CTA -->
            <div
              v-if="selectedBlueprint"
              data-new-project-launch-card
              class="fx-card space-y-3 overflow-hidden rounded-xl border border-default bg-default p-4 text-sm"
            >
              <UFormField
                label="Project name"
                :ui="{ label: 'text-xs font-medium text-muted' }"
              >
                <UInput
                  v-model="projectName"
                  :placeholder="defaultStarterSlug"
                  :disabled="creating"
                  size="sm"
                  icon="i-tabler-folder"
                  aria-label="Project name"
                  class="w-full"
                  data-new-project-name-input
                  :ui="{ trailing: 'pointer-events-auto' }"
                >
                  <template
                    v-if="projectName"
                    #trailing
                  >
                    <UButton
                      icon="i-tabler-x"
                      size="2xs"
                      variant="ghost"
                      color="neutral"
                      aria-label="Clear project name"
                      :disabled="creating"
                      data-new-project-name-clear
                      @click="projectName = ''"
                    />
                  </template>
                </UInput>
              </UFormField>

              <div class="min-w-0 space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <div
                    class="min-w-0 truncate font-mono text-xs text-toned"
                    data-launch-path
                  >
                    {{ inferredDisplayPath }}
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <UTooltip
                      v-if="pickedParentPath || customPath"
                      text="Reset to default folder"
                    >
                      <UButton
                        icon="i-tabler-rotate-2"
                        size="xs"
                        variant="ghost"
                        color="neutral"
                        aria-label="Reset to default folder"
                        :disabled="creating"
                        data-new-project-reset-folder
                        @click="resetFolder"
                      />
                    </UTooltip>
                    <UButton
                      icon="i-tabler-folder-open"
                      label="Choose folder"
                      size="xs"
                      variant="outline"
                      color="neutral"
                      :disabled="creating"
                      data-new-project-pick-folder
                      @click="pickParentFolder"
                    />
                  </div>
                </div>
                <p
                  class="text-xs text-muted"
                  data-launch-summary
                >
                  <span data-launch-preset>{{ selectedBlueprint.recommendedPreset }} layout</span>
                  (<span data-launch-panels>{{
                    selectedBlueprint.recommendedPanels.join(', ')
                  }}</span
                  >) ·
                  <span data-launch-starter-summary>{{ starterSummary }}</span>
                </p>
              </div>

              <div
                class="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-3"
              >
                <div class="flex flex-wrap items-center gap-2">
                  <USwitch
                    v-model="moveLiveChat"
                    size="xs"
                    label="Continue this conversation inside the new space"
                    :disabled="!activeHubChatId || creating"
                    :ui="{ label: 'text-xs font-normal text-toned' }"
                    data-move-chat-switch
                  />
                  <span
                    v-if="!activeHubChatId"
                    class="type-micro text-dimmed"
                    data-no-hub-chat-hint
                  >
                    No active Hub chat
                  </span>
                </div>

                <UButton
                  :label="launchLabel"
                  color="primary"
                  variant="solid"
                  size="sm"
                  trailing-icon="i-tabler-arrow-right"
                  :loading="creating"
                  :disabled="creating"
                  data-new-project-launch
                  @click="launchProject"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Follow-up conversational turns appear below the Launch Card -->
        <div
          v-if="followUpMessages.length > 0"
          class="flex flex-col gap-5"
          data-new-project-thread
        >
          <template
            v-for="msg in followUpMessages"
            :key="msg.id"
          >
            <div
              v-if="msg.role === 'user'"
              class="ms-auto max-w-[85%] rounded-2xl rounded-br-md bg-elevated px-4 py-2.5 text-highlighted"
              data-new-project-msg="user"
            >
              {{ msg.text }}
            </div>
            <div
              v-else
              class="flex gap-3"
              data-new-project-msg="assistant"
            >
              <HubGlyph class="mt-1 size-5 shrink-0 text-primary" />
              <p class="min-w-0 flex-1 text-base leading-7 text-default">
                {{ msg.text }}
              </p>
            </div>
          </template>
        </div>
      </article>
    </div>

    <!-- Full Hub prompt composer: pinned context cards, @ Hub Vault mentions, AttachPicker,
         model/effort/mode selector, voice dictation, drag-and-drop, and clipboard paste. -->
    <div
      class="relative mx-auto w-full max-w-5xl shrink-0 px-6 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      data-new-project-composer
      @paste="onPaste"
    >
      <ContextCardStrip
        :conversation-id="composerKey"
        :hide-empty-hint="true"
      />

      <!-- @ Hub Vault mention typeahead popover -->
      <Transition
        enter-active-class="transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 translate-y-1"
        leave-active-class="transition-[opacity,transform] duration-100 ease-in motion-reduce:transition-none"
        leave-to-class="opacity-0 translate-y-1"
      >
        <div
          v-if="mentionMenu.isOpen.value"
          class="fx-overlay absolute inset-x-6 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-xl border border-default bg-default shadow-lg"
          role="listbox"
          aria-label="Reference Hub Vault items"
        >
          <div class="p-1">
            <button
              v-for="(item, idx) in mentionMenu.filtered.value"
              :key="
                item.kind === 'hub-file'
                  ? `hf:${item.relPath}`
                  : item.kind === 'hub-wiki'
                    ? `hw:${item.name}`
                    : item.kind === 'hub-artifact'
                      ? `ha:${item.id}`
                      : `other:${idx}`
              "
              type="button"
              role="option"
              :aria-selected="idx === mentionMenu.selectedIndex.value"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors"
              :class="
                idx === mentionMenu.selectedIndex.value
                  ? 'bg-elevated text-highlighted'
                  : 'text-default hover:bg-elevated/60'
              "
              @mousedown.prevent="mentionMenu.select(idx)"
            >
              <template v-if="item.kind === 'hub-file'">
                <UIcon
                  :name="vaultFileIcon(item.name).icon"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="truncate font-medium">{{ item.name }}</span>
                    <span class="truncate text-xs text-dimmed">Hub file · {{ item.relPath }}</span>
                  </div>
                </div>
              </template>
              <template v-else-if="item.kind === 'hub-wiki'">
                <UIcon
                  name="i-tabler-notes"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="truncate font-medium">{{ item.title || item.name }}</span>
                    <span class="truncate text-xs text-dimmed">Hub note</span>
                  </div>
                </div>
              </template>
              <template v-else-if="item.kind === 'hub-artifact'">
                <UIcon
                  :name="vaultArtifactIcon(item.artifactType).icon"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="truncate font-medium">{{ item.title || item.id }}</span>
                    <span class="truncate text-xs text-dimmed">
                      Hub artifact · {{ item.artifactType }}
                    </span>
                  </div>
                </div>
              </template>
            </button>
            <div
              v-if="mentionMenu.filtered.value.length === 0"
              class="px-3 py-4 text-center text-sm text-muted"
            >
              No matching Hub Vault items
            </div>
          </div>
        </div>
      </Transition>

      <UChatPrompt
        v-model="draft"
        variant="subtle"
        :ui="{ root: 'bg-default' }"
        :rows="1"
        :maxrows="8"
        autoresize
        placeholder="Describe what you're building, attach references or @mention Vault items, or specify a folder path…"
        aria-label="Describe your project"
        class="w-full"
        :disabled="creating"
        data-new-project-input
        @submit="submitMessage"
        @keydown="onPromptKeydown"
      >
        <template #footer>
          <AgentSelectorBar
            :streaming="creating"
            :conversation-id="composerKey"
            :hide-clear="true"
            @agent-change="onAgentChange"
          >
            <template #leading>
              <AttachPicker
                :conversation-id="composerKey"
                :is-hub="true"
                :disabled="creating"
                @browse="openFilePicker"
              />
            </template>
            <template #actions>
              <UTooltip
                v-if="dictation.isEnabled()"
                :text="micTitle"
              >
                <UButton
                  :icon="
                    dictation.state.status === 'recording'
                      ? 'i-tabler-microphone'
                      : dictation.state.status === 'transcribing' ||
                          dictation.state.status === 'installing'
                        ? 'i-tabler-loader-2'
                        : dictation.state.status === 'error'
                          ? 'i-tabler-microphone-off'
                          : 'i-tabler-microphone'
                  "
                  :color="
                    dictation.state.status === 'recording'
                      ? 'error'
                      : dictation.state.status === 'error'
                        ? 'warning'
                        : 'neutral'
                  "
                  :variant="dictation.state.status === 'recording' ? 'soft' : 'ghost'"
                  :class="{
                    'animate-pulse': dictation.state.status === 'recording',
                    'animate-spin':
                      dictation.state.status === 'transcribing' ||
                      dictation.state.status === 'installing'
                  }"
                  :disabled="
                    creating ||
                    dictation.state.status === 'transcribing' ||
                    dictation.state.status === 'installing'
                  "
                  size="sm"
                  :aria-label="micTitle"
                  @click="dictation.toggle()"
                />
              </UTooltip>
              <UChatPromptSubmit
                type="button"
                color="primary"
                variant="solid"
                aria-label="Send message"
                :disabled="!draft.trim() || creating"
                data-new-project-send
                @click="submitMessage"
              />
            </template>
          </AgentSelectorBar>
        </template>
      </UChatPrompt>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { BUILT_IN_BLUEPRINTS, type BlueprintDefinition } from '@shared/blueprints'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import { slugifyProjectName } from '@shared/projectCreate'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import AgentSelectorBar from '@renderer/components/chat/AgentSelectorBar.vue'
import AttachPicker from '@renderer/components/chat/AttachPicker.vue'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatTypeaheads, type HubMentionItem } from '@renderer/composables/useChatTypeaheads'
import { useFileDrop } from '@renderer/composables/useFileDrop'
import {
  composeFollowUpReply,
  defaultStarterSlugForBlueprint,
  extractCustomPathFromMessage,
  formatBlueprintStarterSummary,
  inferDefaultDisplayPath,
  inferProjectNameFromDescription,
  inferProjectNameFromPath,
  joinProjectFolder,
  matchBlueprintFromText,
  useHubNewProject
} from '@renderer/composables/useHubNewProject'
import { useHubVault, vaultArtifactIcon, vaultFileIcon } from '@renderer/composables/useHubVault'
import { useSpeechToText } from '@renderer/composables/useSpeechToText'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { notifyError } from '@renderer/utils/notifyError'

const NEW_PROJECT_COMPOSER_KEY = 'hub:new-project'

interface ThreadMessage {
  id: string
  role: 'assistant' | 'user'
  text: string
}

const newProject = useHubNewProject()
provideChatEmbed({ embedded: true, hideFamiliarAvatars: true })
const chatStore = useChatStore()
const contextCards = useContextCardsStore()
const hubVault = useHubVault()
const { agents } = useAgentConfig()
const dictation = useSpeechToText()
const toast = useToast()

const scrollAreaRef = ref<HTMLElement | null>(null)
const blueprints = ref<BlueprintDefinition[]>([...BUILT_IN_BLUEPRINTS])
const selectedBlueprintId = ref<string>('web')
const blueprintManuallyChosen = ref(false)

const initialPromptText = ref('')
const projectName = ref('')
const pickedParentPath = ref<string | null>(null)
const customPath = ref<string | null>(null)
const notes = ref<string[]>([])
const followUpMessages = ref<ThreadMessage[]>([])
const clarifierAsked = ref(false)
const draft = ref('')
const creating = ref(false)

const activeHubChatId = computed(() => chatStore.hubConversationId)
const composerKey = computed(() => activeHubChatId.value ?? NEW_PROJECT_COMPOSER_KEY)
const moveLiveChat = ref(Boolean(activeHubChatId.value))

watch(activeHubChatId, (id) => {
  moveLiveChat.value = Boolean(id)
})

const {
  isFileDragOver,
  onFileDragEnter,
  onFileDragOver,
  onFileDragLeave,
  onFileDrop,
  onPaste,
  openFilePicker
} = useFileDrop({ conversationId: () => composerKey.value })

const hubMentionItems = computed<HubMentionItem[]>(() => [
  ...hubVault.files.value.map((f): HubMentionItem => ({
    kind: 'hub-file',
    relPath: f.relPath,
    fullPath: f.fullPath,
    name: f.name
  })),
  ...hubVault.wiki.value.map((w): HubMentionItem => ({
    kind: 'hub-wiki',
    name: w.name,
    title: w.title,
    filePath: w.filePath
  })),
  ...hubVault.artifacts.value.map((a): HubMentionItem => ({
    kind: 'hub-artifact',
    id: a.id,
    title: a.title,
    artifactType: a.type
  }))
])

const { mentionMenu } = useChatTypeaheads({
  input: draft,
  projectFiles: ref<string[]>([]),
  isHub: computed(() => true),
  hubItems: hubMentionItems,
  onSelectHubItem: (item) => {
    const id =
      item.kind === 'hub-file' ? item.relPath : item.kind === 'hub-wiki' ? item.name : item.id
    const kind = item.kind === 'hub-file' ? 'file' : item.kind === 'hub-wiki' ? 'wiki' : 'artifact'
    void hubVault.pinByRef(kind, id, composerKey.value).then((title) => {
      if (title) toast.add({ title: `Pinned ${title}`, icon: 'i-tabler-pin' })
    })
  }
})

function onPromptKeydown(e: KeyboardEvent): void {
  if (mentionMenu.onKeydown(e)) {
    e.preventDefault()
    e.stopPropagation()
  }
}

function onAgentChange(id: string): void {
  const agent = agents.value.find((a) => a.id === id)
  if (!agent) return
  chatStore.setComposerAgent?.(composerKey.value, agent)
  const effort = chatStore.effortFor?.(composerKey.value)
  if (agent.capability && effort && !normalizeReasoningEffort(agent.capability, effort)) {
    chatStore.setComposerEffort?.(composerKey.value, null)
  }
}

function insertTranscript(text: string): void {
  const cur = draft.value.trimEnd()
  draft.value = cur ? `${cur} ${text}` : text
}

const micTitle = computed(() => {
  switch (dictation.state.status) {
    case 'recording':
      return 'Stop dictation'
    case 'transcribing':
      return 'Transcribing…'
    case 'installing':
      return dictation.state.install && dictation.state.install.fraction >= 0
        ? `Downloading model… ${Math.round(dictation.state.install.fraction * 100)}%`
        : 'Downloading model…'
    case 'error':
      return dictation.state.error ?? 'Dictation error'
    default:
      return 'Dictate a message'
  }
})

const selectedBlueprint = computed<BlueprintDefinition | null>(
  () =>
    blueprints.value.find((bp) => bp.id === selectedBlueprintId.value) ??
    blueprints.value[0] ??
    null
)

const defaultStarterSlug = computed(() =>
  defaultStarterSlugForBlueprint(selectedBlueprint.value?.id)
)

const projectSlug = computed(() => {
  if (projectName.value.trim()) {
    return slugifyProjectName(projectName.value)
  }
  return defaultStarterSlug.value
})

const createName = computed(() =>
  projectName.value.trim() ? projectName.value.trim() : projectSlug.value
)

const targetPathOverride = computed<string | null>(() => {
  if (customPath.value) return customPath.value
  if (pickedParentPath.value) return joinProjectFolder(pickedParentPath.value, projectSlug.value)
  return null
})

const inferredDisplayPath = computed(
  () => targetPathOverride.value ?? inferDefaultDisplayPath(projectSlug.value)
)

const starterSummary = computed(() =>
  selectedBlueprint.value ? formatBlueprintStarterSummary(selectedBlueprint.value) : ''
)

const launchLabel = computed(() =>
  moveLiveChat.value && activeHubChatId.value
    ? `Continue in ${projectSlug.value}`
    : `Open ${projectSlug.value}`
)

let stopBlueprintsWatch: (() => void) | null = null
let unregisterDictation: (() => void) | null = null

async function loadBlueprints(): Promise<void> {
  try {
    const listed = await window.api.blueprintList()
    if (Array.isArray(listed) && listed.length > 0) {
      blueprints.value = listed
      if (!listed.some((bp) => bp.id === selectedBlueprintId.value)) {
        selectedBlueprintId.value = listed[0].id
      }
    }
  } catch (error) {
    notifyError({
      title: "Couldn't load blueprints",
      error
    })
  }
}

function selectBlueprint(bp: BlueprintDefinition): void {
  selectedBlueprintId.value = bp.id
  blueprintManuallyChosen.value = true
}

async function pickParentFolder(): Promise<void> {
  if (creating.value) return
  try {
    const picked = await window.api.openFolder({
      title: 'Choose parent folder for new project',
      ...(pickedParentPath.value ? { defaultPath: pickedParentPath.value } : {})
    })
    if (!picked) return
    pickedParentPath.value = picked
    customPath.value = null
  } catch (error) {
    notifyError({
      title: "Couldn't open folder picker",
      error,
      reportable: false
    })
  }
}

function resetFolder(): void {
  pickedParentPath.value = null
  customPath.value = null
}

function scrollToBottom(): void {
  void nextTick(() => {
    const el = scrollAreaRef.value
    if (!el) return
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  })
}

function applyUserDetails(trimmed: string): {
  parsedPath: string | null
  blueprintChanged: boolean
} {
  notes.value.push(trimmed)

  const parsedPath = extractCustomPathFromMessage(trimmed)
  if (parsedPath) {
    customPath.value = parsedPath
    pickedParentPath.value = null
  }

  // Infer a project name when the field is still empty, or when explicitly renamed ("called/named ...").
  const hasName = Boolean(projectName.value.trim())
  if (!hasName || /\b(?:called|named)\b/i.test(trimmed)) {
    const candidate = inferProjectNameFromDescription(trimmed)
    if (candidate !== 'New Project') {
      projectName.value = candidate
    } else if (!hasName && parsedPath) {
      const fromPath = inferProjectNameFromPath(parsedPath)
      if (fromPath) projectName.value = fromPath
    }
  }

  let blueprintChanged = false
  if (!blueprintManuallyChosen.value) {
    const matched = matchBlueprintFromText(trimmed, blueprints.value)
    if (matched && matched.id !== selectedBlueprintId.value) {
      selectedBlueprintId.value = matched.id
      blueprintChanged = true
    }
  }

  return { parsedPath, blueprintChanged }
}

function appendFollowUp(role: 'assistant' | 'user', text: string): void {
  followUpMessages.value.push({
    id: `${role}-${Date.now()}-${followUpMessages.value.length}`,
    role,
    text
  })
}

function processUserMessage(text: string): void {
  const trimmed = text.trim()
  if (!trimmed) return

  appendFollowUp('user', trimmed)
  const { parsedPath, blueprintChanged } = applyUserDetails(trimmed)

  const reply = composeFollowUpReply({
    blueprint: selectedBlueprint.value,
    slug: projectSlug.value,
    displayPath: inferredDisplayPath.value,
    parsedPath,
    blueprintChanged,
    allNotesText: notes.value.join('\n'),
    askClarifier: !clarifierAsked.value
  })
  if (reply.askedClarifier) clarifierAsked.value = true

  appendFollowUp('assistant', reply.text)
  scrollToBottom()
}

function submitMessage(): void {
  const text = draft.value.trim()
  if (!text || creating.value) return
  draft.value = ''
  processUserMessage(text)
}

function buildCombinedNotes(): string | undefined {
  const noteText = notes.value.join('\n')
  const pinned = contextCards.pinnedCardsFor(composerKey.value)
  if (pinned.length === 0) return noteText || undefined
  const summaryLines = pinned.map((card) => {
    const filePath = card.source?.metadata?.filePath
    return typeof filePath === 'string' && filePath
      ? `- ${card.title} (${filePath})`
      : `- ${card.title}${card.summary ? ` — ${card.summary}` : ''}`
  })
  const refs = `Attached references:\n${summaryLines.join('\n')}`
  return noteText ? `${noteText}\n\n${refs}` : refs
}

async function launchProject(): Promise<void> {
  if (creating.value || !selectedBlueprint.value) return
  creating.value = true
  const name = createName.value
  const shouldMoveChat = Boolean(moveLiveChat.value && activeHubChatId.value)
  const combinedNotes = buildCombinedNotes()
  try {
    const result = await window.api.projectCreate({
      name,
      ...(targetPathOverride.value ? { path: targetPathOverride.value } : {}),
      blueprintId: selectedBlueprint.value.id,
      ...(combinedNotes ? { notes: combinedNotes } : {}),
      ...(shouldMoveChat && activeHubChatId.value ? { moveChatId: activeHubChatId.value } : {})
    })
    if (!result.ok) {
      notifyError({
        title: `Couldn't create ${name}`,
        description: result.error ?? 'Project creation did not complete.',
        reportable: false
      })
      return
    }
    if (!shouldMoveChat) {
      contextCards.clearAll(NEW_PROJECT_COMPOSER_KEY)
    }
    newProject.close()
  } catch (error) {
    notifyError({
      title: `Couldn't create ${name}`,
      error
    })
  } finally {
    creating.value = false
  }
}

onMounted(async () => {
  void hubVault.ensureLoaded()
  unregisterDictation = dictation.registerSink(insertTranscript)
  await loadBlueprints()
  stopBlueprintsWatch = window.api.onBlueprintsChanged?.(() => void loadBlueprints()) ?? null
  if (newProject.initialPrompt.value) {
    initialPromptText.value = newProject.initialPrompt.value
    applyUserDetails(newProject.initialPrompt.value)
  }
})

onUnmounted(() => {
  unregisterDictation?.()
  stopBlueprintsWatch?.()
  stopBlueprintsWatch = null
})
</script>
