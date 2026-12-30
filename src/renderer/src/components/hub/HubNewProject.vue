<template>
  <!-- Conversational New Project flow with Lightweight Blueprints (Spec HB21, HB22).
       Calm prose aesthetic aligned with ProjectChat: Blueprint clicks update the lead and Launch
       Card in place without appending bubbles above the picker; follow-up turns render below. -->
  <section
    aria-label="New project"
    data-hub-new-project
    class="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
  >
    <header
      class="mx-auto flex w-full max-w-3xl shrink-0 items-center justify-between gap-3 px-6 pt-4 pb-2"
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
      <article
        class="hub-reading-scrim mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 text-base leading-7"
      >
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
              Swap blueprints below or tell me what you're building or if you want a different
              folder path.
            </p>

            <!-- Compact divide-y Blueprint selector (built-ins + saved custom Blueprints) -->
            <div
              role="radiogroup"
              aria-label="Project blueprints"
              data-blueprint-list
              class="divide-y divide-default overflow-hidden rounded-xl border border-default bg-default"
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

            <!-- Launch Card: inferred path, concise summary, live-chat switch & CTA -->
            <div
              v-if="selectedBlueprint"
              data-new-project-launch-card
              class="space-y-3 rounded-xl border border-default bg-default p-4 text-sm"
            >
              <div class="min-w-0">
                <div
                  class="type-item-title truncate text-highlighted"
                  data-launch-path
                >
                  {{ inferredDisplayPath }}
                </div>
                <p
                  class="mt-0.5 text-xs text-muted"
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

    <!-- Docked opaque composer (no manual folder-path input box) -->
    <div class="mx-auto w-full max-w-3xl shrink-0 px-6 pb-5">
      <form
        class="rounded-2xl border border-accented bg-default p-2 shadow-sm transition-colors focus-within:border-primary/60"
        data-new-project-composer
        @submit.prevent="submitMessage"
      >
        <UTextarea
          v-model="draft"
          :rows="1"
          :maxrows="4"
          autoresize
          variant="none"
          placeholder="Describe what you're building, or specify a custom folder path or toolchain…"
          aria-label="Describe your new project"
          :ui="{
            base: 'min-h-12 max-h-52 resize-none px-2.5 py-1.5 text-base leading-6'
          }"
          class="w-full"
          data-new-project-input
          @keydown.enter.exact.prevent="submitMessage"
        />
        <div class="flex items-center justify-end px-1 pt-1">
          <UButton
            type="submit"
            size="sm"
            color="primary"
            icon="i-tabler-arrow-up"
            class="rounded-full"
            aria-label="Send project details"
            :disabled="!draft.trim() || creating"
            data-new-project-send
          />
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { BUILT_IN_BLUEPRINTS, type BlueprintDefinition } from '@shared/blueprints'
import { slugifyProjectName } from '@shared/projectCreate'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import {
  composeFollowUpReply,
  defaultStarterSlugForBlueprint,
  extractCustomPathFromMessage,
  formatBlueprintStarterSummary,
  inferDefaultDisplayPath,
  inferProjectNameFromDescription,
  inferProjectNameFromPath,
  matchBlueprintFromText,
  useHubNewProject
} from '@renderer/composables/useHubNewProject'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

interface ThreadMessage {
  id: string
  role: 'assistant' | 'user'
  text: string
}

const newProject = useHubNewProject()
const chatStore = useChatStore()

const scrollAreaRef = ref<HTMLElement | null>(null)
const blueprints = ref<BlueprintDefinition[]>([...BUILT_IN_BLUEPRINTS])
const selectedBlueprintId = ref<string>('web')
const blueprintManuallyChosen = ref(false)

const initialPromptText = ref('')
const inferredName = ref('')
const customPath = ref<string | null>(null)
const notes = ref<string[]>([])
const followUpMessages = ref<ThreadMessage[]>([])
const clarifierAsked = ref(false)
const draft = ref('')
const creating = ref(false)

const activeHubChatId = computed(() => chatStore.hubConversationId)
const moveLiveChat = ref(Boolean(activeHubChatId.value))

watch(activeHubChatId, (id) => {
  moveLiveChat.value = Boolean(id)
})

const selectedBlueprint = computed<BlueprintDefinition | null>(
  () =>
    blueprints.value.find((bp) => bp.id === selectedBlueprintId.value) ??
    blueprints.value[0] ??
    null
)

const projectSlug = computed(() => {
  if (inferredName.value.trim()) {
    return slugifyProjectName(inferredName.value)
  }
  return defaultStarterSlugForBlueprint(selectedBlueprint.value?.id)
})

const createName = computed(() =>
  inferredName.value.trim() ? inferredName.value.trim() : projectSlug.value
)

const inferredDisplayPath = computed(
  () => customPath.value ?? inferDefaultDisplayPath(projectSlug.value)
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
  }

  // Infer a project name on the first description or when explicitly renamed ("called/named ...").
  if (!inferredName.value || /\b(?:called|named)\b/i.test(trimmed)) {
    const candidate = inferProjectNameFromDescription(trimmed)
    if (candidate !== 'New Project') {
      inferredName.value = candidate
    } else if (!inferredName.value && parsedPath) {
      const fromPath = inferProjectNameFromPath(parsedPath)
      if (fromPath) inferredName.value = fromPath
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

async function launchProject(): Promise<void> {
  if (creating.value || !selectedBlueprint.value) return
  creating.value = true
  const name = createName.value
  const shouldMoveChat = Boolean(moveLiveChat.value && activeHubChatId.value)
  try {
    const result = await window.api.projectCreate({
      name,
      ...(customPath.value ? { path: customPath.value } : {}),
      blueprintId: selectedBlueprint.value.id,
      ...(notes.value.length > 0 ? { notes: notes.value.join('\n') } : {}),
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
  await loadBlueprints()
  stopBlueprintsWatch = window.api.onBlueprintsChanged?.(() => void loadBlueprints()) ?? null
  if (newProject.initialPrompt.value) {
    initialPromptText.value = newProject.initialPrompt.value
    applyUserDetails(newProject.initialPrompt.value)
  }
})

onUnmounted(() => {
  stopBlueprintsWatch?.()
  stopBlueprintsWatch = null
})
</script>
