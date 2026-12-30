<template>
  <!-- Conversational New Project flow with Lightweight Blueprints (Spec HB21, HB22).
       No manual folder-path input box: users describe what they're building, swap Blueprints in
       the divide-y picker, and optionally mention a custom folder path right in chat. -->
  <section
    aria-label="New project"
    data-hub-new-project
    class="flex h-full min-h-0 flex-1 flex-col overflow-hidden px-4 py-4"
  >
    <header class="flex shrink-0 items-center justify-between gap-3 pb-3">
      <div class="flex min-w-0 items-center gap-2">
        <UButton
          icon="i-tabler-arrow-left"
          label="Back to Hub"
          color="neutral"
          variant="ghost"
          size="xs"
          data-new-project-back
          @click="newProject.close()"
        />
      </div>
      <div class="text-right">
        <h2 class="type-panel-title text-highlighted">New Project</h2>
      </div>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pe-1">
      <!-- Conversational thread -->
      <div
        class="flex flex-col gap-3"
        data-new-project-thread
      >
        <div
          v-for="msg in messages"
          :key="msg.id"
          class="flex"
          :class="msg.role === 'user' ? 'justify-end' : 'justify-start'"
        >
          <div
            class="max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
            :class="
              msg.role === 'user'
                ? 'bg-elevated text-highlighted'
                : 'border border-default bg-default text-toned'
            "
            :data-new-project-msg="msg.role"
          >
            {{ msg.text }}
          </div>
        </div>
      </div>

      <!-- Blueprint picker (built-ins + user-saved custom Blueprints) -->
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between px-0.5">
          <p class="type-section-label text-muted">Blueprints</p>
          <span
            v-if="loadingBlueprints"
            class="type-micro text-dimmed"
          >
            Loading…
          </span>
        </div>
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
            class="flex w-full cursor-pointer items-start gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-elevated/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            :class="selectedBlueprintId === bp.id ? 'bg-elevated/60' : ''"
            @click="selectBlueprint(bp)"
          >
            <UIcon
              :name="bp.icon"
              class="mt-0.5 size-4 shrink-0"
              :class="selectedBlueprintId === bp.id ? 'text-primary' : 'text-muted'"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="type-item-title text-highlighted">{{ bp.name }}</span>
                <UBadge
                  :label="bp.recommendedPreset"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                />
                <UBadge
                  v-if="!bp.builtin"
                  label="Custom"
                  color="primary"
                  variant="soft"
                  size="xs"
                  data-blueprint-custom-badge
                />
              </div>
              <p class="mt-0.5 text-xs text-muted">{{ bp.tagline }}</p>
            </div>
            <UIcon
              v-if="selectedBlueprintId === bp.id"
              name="i-tabler-check"
              class="mt-0.5 size-4 shrink-0 text-primary"
            />
          </button>
        </div>
      </div>

      <!-- Launch card: inferred path, dynamic Blueprint summary, live chat move toggle & CTA -->
      <div
        v-if="selectedBlueprint"
        data-new-project-launch-card
        class="fx-panel flex flex-col gap-3 rounded-xl border border-default bg-default p-4"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <UIcon
                :name="selectedBlueprint.icon"
                class="size-4 shrink-0 text-primary"
              />
              <span
                class="type-item-title truncate text-highlighted"
                data-launch-project-name
              >
                {{ displayName }}
              </span>
              <UBadge
                :label="`${selectedBlueprint.recommendedPreset} preset`"
                color="neutral"
                variant="subtle"
                size="xs"
                data-launch-preset
              />
            </div>
            <p
              class="mt-1 truncate font-mono text-xs text-muted"
              data-launch-path
            >
              {{ inferredDisplayPath }}
            </p>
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

        <USeparator />

        <div class="flex flex-col gap-1 text-xs text-muted">
          <p data-launch-panels>
            Panels:
            <span class="text-toned">{{ selectedBlueprint.recommendedPanels.join(' · ') }}</span>
          </p>
          <p data-launch-starter-summary>
            Starter:
            <span class="text-toned">{{ starterSummary }}</span>
          </p>
        </div>

        <div class="flex items-center justify-between gap-3 pt-1">
          <USwitch
            v-model="moveLiveChat"
            size="xs"
            label="Continue this conversation inside the new space"
            :disabled="!activeHubChatId || creating"
            data-move-chat-switch
          />
          <span
            v-if="!activeHubChatId"
            class="type-micro shrink-0 text-dimmed"
          >
            No active Hub chat
          </span>
        </div>
      </div>
    </div>

    <!-- Conversational input (no manual folder-path input box) -->
    <form
      class="mt-3 flex shrink-0 items-end gap-2 rounded-xl border border-default bg-default p-2"
      @submit.prevent="submitMessage"
    >
      <UTextarea
        v-model="draft"
        :rows="1"
        :maxrows="4"
        autoresize
        variant="none"
        placeholder="Describe what you're building, add clarifiers, or mention a folder like ~/Code/my-app…"
        aria-label="Describe your new project"
        class="min-w-0 flex-1"
        data-new-project-input
        @keydown.enter.exact.prevent="submitMessage"
      />
      <UButton
        type="submit"
        icon="i-tabler-send"
        color="primary"
        variant="soft"
        size="sm"
        aria-label="Send project details"
        :disabled="!draft.trim() || creating"
        data-new-project-send
      />
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BUILT_IN_BLUEPRINTS, type BlueprintDefinition } from '@shared/blueprints'
import {
  extractCustomPathFromMessage,
  formatBlueprintStarterSummary,
  inferDefaultDisplayPath,
  inferProjectNameFromDescription,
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

const blueprints = ref<BlueprintDefinition[]>([...BUILT_IN_BLUEPRINTS])
const loadingBlueprints = ref(false)
const selectedBlueprintId = ref<string>('web')
const blueprintManuallyChosen = ref(false)

const inferredName = ref<string>('')
const customPath = ref<string | null>(null)
const notes = ref<string[]>([])
const draft = ref('')
const creating = ref(false)

const activeHubChatId = computed(() => chatStore.hubConversationId)
const moveLiveChat = ref(Boolean(activeHubChatId.value))

watch(activeHubChatId, (id) => {
  moveLiveChat.value = Boolean(id)
})

const messages = ref<ThreadMessage[]>([
  {
    id: 'intro',
    role: 'assistant',
    text: "What are you building? Describe it in a sentence (or pick a Blueprint below), and I'll set up git, .kleron/, AGENTS.md, and a matching layout."
  }
])

const selectedBlueprint = computed<BlueprintDefinition | null>(
  () =>
    blueprints.value.find((bp) => bp.id === selectedBlueprintId.value) ??
    blueprints.value[0] ??
    null
)

const displayName = computed(() => {
  if (inferredName.value.trim()) return inferredName.value.trim()
  return selectedBlueprint.value?.name ?? 'New Project'
})

const inferredDisplayPath = computed(
  () => customPath.value ?? inferDefaultDisplayPath(displayName.value)
)

const starterSummary = computed(() =>
  selectedBlueprint.value ? formatBlueprintStarterSummary(selectedBlueprint.value) : ''
)

const launchLabel = computed(() =>
  moveLiveChat.value && activeHubChatId.value
    ? `Continue in ${displayName.value}`
    : `Open ${displayName.value}`
)

let stopBlueprintsWatch: (() => void) | null = null

async function loadBlueprints(): Promise<void> {
  loadingBlueprints.value = true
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
  } finally {
    loadingBlueprints.value = false
  }
}

function appendMessage(role: 'assistant' | 'user', text: string): void {
  messages.value.push({ id: `${role}-${Date.now()}-${messages.value.length}`, role, text })
}

function selectBlueprint(bp: BlueprintDefinition): void {
  selectedBlueprintId.value = bp.id
  blueprintManuallyChosen.value = true
  appendMessage(
    'assistant',
    `Switched to ${bp.name} (${bp.recommendedPreset} preset). ${bp.setupPlaybook}`
  )
}

function processUserMessage(text: string): void {
  const trimmed = text.trim()
  if (!trimmed) return

  appendMessage('user', trimmed)
  notes.value.push(trimmed)

  const parsedPath = extractCustomPathFromMessage(trimmed)
  if (parsedPath) {
    customPath.value = parsedPath
  }

  // Only infer a project name on the first message or when the user explicitly names it.
  if (!inferredName.value || /\b(?:called|named)\b/i.test(trimmed)) {
    const candidate = inferProjectNameFromDescription(trimmed)
    if (candidate !== 'New Project' || !inferredName.value) {
      inferredName.value = candidate
    }
  }

  if (!blueprintManuallyChosen.value) {
    const matched = matchBlueprintFromText(trimmed, blueprints.value)
    if (matched) {
      selectedBlueprintId.value = matched.id
    }
  }

  const bp = selectedBlueprint.value
  const pathNote = parsedPath
    ? `I'll create it at ${parsedPath}.`
    : `Defaulting to ${inferredDisplayPath.value} — mention another path if you prefer.`
  const bpNote = bp
    ? `Matched the ${bp.name} Blueprint (${bp.recommendedPreset} preset). ${bp.setupPlaybook}`
    : ''
  appendMessage('assistant', [pathNote, bpNote].filter(Boolean).join(' '))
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
  const name = displayName.value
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
    processUserMessage(newProject.initialPrompt.value)
  }
})

onUnmounted(() => {
  stopBlueprintsWatch?.()
  stopBlueprintsWatch = null
})
</script>
