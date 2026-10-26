<template>
  <!--
    Bubble-phase (not capture) so anything inside the panel that owns Escape —
    typeahead menus, popovers, dialogs — handles it first and this never fires.
  -->
  <div
    class="flex h-full min-h-0 overflow-hidden"
    @keydown="onPanelKeydown"
  >
    <!-- Sidebar -->
    <Transition
      enter-active-class="transition-[width,opacity] duration-200 ease-out"
      enter-from-class="!w-0 opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-[width,opacity] duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="!w-0 opacity-0"
    >
      <div
        v-if="chatStore.sidebarOpen && !embedded && showSidebar"
        class="shrink-0 overflow-hidden"
        :style="{ width: `${sidebarWidth}px`, minWidth: '180px', maxWidth: '360px' }"
      >
        <ChatSidebar
          @select="onConversationSelect"
          @new-chat="onNewChat"
          @resize="onSidebarResize"
        />
      </div>
    </Transition>

    <!-- Main chat area -->
    <div
      class="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden relative"
      :class="{ 'justify-center': centerComposer }"
      @dragenter="onFileDragEnter"
      @dragover="onFileDragOver"
      @dragleave="onFileDragLeave"
      @drop="onFileDrop"
    >
      <!-- File drop overlay (pointer-events: none — purely visual) -->
      <div
        class="absolute inset-0 z-50 flex items-center justify-center pointer-events-none transition-opacity duration-200"
        :class="isFileDragOver ? 'opacity-100' : 'opacity-0 invisible'"
      >
        <div
          class="absolute inset-1 rounded-lg border-2 border-dashed border-primary/50 bg-primary/5"
        />
        <div class="relative flex flex-col items-center gap-2">
          <UIcon
            name="i-lucide-file-plus"
            class="size-8 text-primary"
          />
          <span class="type-item-title text-primary select-none">Drop files to add context</span>
        </div>
      </div>

      <!-- Message thread. Size containment stops the column's flex pass from
           measuring the whole thread on every layout: each composer keystroke
           cost ~25 ms per layout on a 17k-node chat (×3 with autoresize), now
           <1 ms. Not when centered — there the thread sizes to its content. -->
      <div
        ref="scrollContainerRef"
        class="overflow-y-auto"
        :class="centerComposer ? 'shrink-0' : 'flex-1 min-h-0 [contain:size_layout]'"
      >
        <!-- Stable wrapper so one ResizeObserver can watch the whole thread's
             height (see the auto-scroll block in <script>). -->
        <div ref="scrollContentRef">
          <!-- WS20-9: only the tail window is mounted; older pages load on
               demand, anchored so the viewport doesn't jump. -->
          <div
            v-if="convHasMoreOlder"
            class="flex justify-center py-2"
          >
            <UButton
              :loading="convLoadingOlder"
              :label="convLoadingOlder ? 'Loading earlier messages…' : 'Show earlier messages'"
              icon="i-lucide-chevron-up"
              color="neutral"
              variant="soft"
              size="sm"
              @click="showEarlierMessages"
            />
          </div>
          <UChatMessages
            :should-scroll-to-bottom="true"
            :should-auto-scroll="true"
            :compact="densityCompact"
            :spacing-offset="densitySpacingOffset"
            :ui="{ root: densityMessagesRootClass }"
            :data-chat-density="densityMode"
          >
            <template
              v-if="convMessages.length === 0"
              #default
            >
              <!-- WS20-3: cold hydrate in flight — paint the already-loaded
                   summary (title + last preview) plus shimmer bubbles so the
                   panel is never a dead void. Cached conversations never turn
                   the flag on (hydrated short-circuit), so no skeleton flash. -->
              <div
                v-if="convIsHydrating"
                class="flex w-full flex-col gap-4 py-6"
                aria-busy="true"
                aria-label="Loading conversation"
              >
                <div
                  v-if="hydratingSummary"
                  class="flex items-start gap-2 pb-2"
                >
                  <UIcon
                    :name="hydratingSummary.agentIcon || 'i-lucide-bot'"
                    class="size-4 shrink-0 mt-0.5 text-muted"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="type-item-title text-highlighted truncate">
                      {{ hydratingSummary.title }}
                    </p>
                    <p class="text-xs text-muted truncate mt-0.5">
                      {{ hydratingSummary.lastMessagePreview || 'Loading messages…' }}
                    </p>
                  </div>
                </div>
                <div
                  v-for="(row, i) in hydrationSkeletonRows"
                  :key="i"
                  class="flex"
                  :class="row.align === 'end' ? 'justify-end' : 'justify-start'"
                >
                  <USkeleton
                    class="rounded-2xl"
                    :class="row.size"
                  />
                </div>
              </div>
              <div
                v-else-if="embedded"
                class="flex flex-col items-center justify-center gap-5 py-8 text-center"
              >
                <div>
                  <p class="text-lg font-medium text-highlighted">
                    What would you like to do today?
                  </p>
                  <p class="mx-auto mt-1.5 max-w-md text-sm text-muted">
                    Think through a problem, draft a plan, or sketch an idea — then open a project
                    whenever you're ready to build.
                  </p>
                </div>
                <div class="flex flex-wrap items-center justify-center gap-2">
                  <UButton
                    v-for="s in welcomeSuggestions"
                    :key="s.label"
                    :label="s.label"
                    :icon="s.icon"
                    color="neutral"
                    variant="soft"
                    size="sm"
                    @click="applySuggestion(s.prompt)"
                  />
                </div>
              </div>
              <div
                v-else
                class="flex flex-1 flex-col items-center justify-center py-16 text-center"
              >
                <UIcon
                  name="i-lucide-message-square"
                  class="mx-auto mb-3 size-10 text-muted"
                />
                <p class="text-sm text-muted">
                  Begin a conversation to explore the codebase or start new work.
                </p>
              </div>
            </template>
            <template
              v-else
              #default
            >
              <ChatMessageList
                :messages="convMessages"
                @select-choice="submitChoice"
                @select-binary-choice="submitBinaryChoice"
                @approve-plan="approvePlan"
                @reject-plan="rejectPlan"
                @open-plan-markdown="openPlanInMarkdown"
                @retry="retryLastMessage"
              />
            </template>
          </UChatMessages>
          <!-- D2: Replay status indicator -->
          <div
            v-if="chatStore.isReplayingHistory"
            class="flex items-center gap-2 px-8 py-3 text-sm text-muted"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-4 animate-spin"
            />
            <span>Reconstructing conversation history...</span>
          </div>
        </div>
      </div>

      <!-- Sticky prompt area -->
      <div
        class="shrink-0 w-full px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] relative"
        :class="embedded ? '' : 'border-t border-default bg-default'"
        data-tour-id="chat-bar"
        @paste="onPaste"
      >
        <ContextCardStrip
          :conversation-id="effectiveConvId"
          @action="onContextCardAction"
        />
        <ChatUsageHUD
          v-if="!embedded"
          :conversation-id="effectiveConvId"
        />
        <!-- Session timed-out indicator -->
        <div
          v-if="currentSessionStatus === 'timed-out'"
          class="mb-2 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <UIcon
            name="i-lucide-clock"
            class="size-3.5 shrink-0"
          />
          <span
            >Session timed out — send a message to resume with
            <code class="font-mono">--resume</code></span
          >
        </div>
        <div
          v-if="pendingGagGif"
          class="mb-2 flex items-center gap-3 rounded-xl border border-default bg-elevated/70 p-2"
        >
          <img
            :src="pendingGagGif.previewUrl"
            :alt="pendingGagGif.title"
            class="h-14 w-20 rounded-lg bg-muted object-cover"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <UBadge
                label="Gag GIF"
                icon="i-lucide-clapperboard"
                size="sm"
                variant="soft"
                color="neutral"
              />
              <span class="truncate type-item-title text-default">{{ pendingGagGif.query }}</span>
            </div>
            <p class="truncate text-xs text-muted">{{ pendingGagGif.title }}</p>
          </div>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Remove selected GIF"
            @click="clearPendingGagGif"
          />
        </div>
        <!-- Slash command typeahead -->
        <Transition
          enter-active-class="transition duration-100 ease-out"
          enter-from-class="opacity-0 translate-y-1"
          enter-to-class="opacity-100 translate-y-0"
          leave-active-class="transition duration-75 ease-in"
          leave-from-class="opacity-100 translate-y-0"
          leave-to-class="opacity-0 translate-y-1"
        >
          <div
            v-if="slashMenu.isOpen.value"
            class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
          >
            <div class="py-1">
              <button
                v-for="(cmd, idx) in slashMenu.filtered.value"
                :key="cmd.name"
                :ref="
                  (el) => {
                    if (idx === slashMenu.selectedIndex.value) scrollItemIntoView(el as HTMLElement)
                  }
                "
                class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
                :class="
                  idx === slashMenu.selectedIndex.value
                    ? 'bg-elevated text-highlighted'
                    : 'text-default hover:bg-elevated/50'
                "
                @mousedown.prevent="slashMenu.select(idx)"
                @mouseenter="slashMenu.selectedIndex.value = idx"
              >
                <UIcon
                  :name="commandIcon(cmd)"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="font-medium">/{{ cmd.name }}</span>
                    <span
                      v-if="cmd.argumentHint"
                      class="text-xs text-muted/60"
                      >{{ cmd.argumentHint }}</span
                    >
                  </div>
                  <div class="text-xs text-muted truncate">{{ cmd.description }}</div>
                </div>
              </button>
              <div
                v-if="slashMenu.filtered.value.length === 0"
                class="px-3 py-4 text-center text-sm text-muted"
              >
                No matching commands
              </div>
            </div>
          </div>
        </Transition>

        <!-- @ File mention typeahead -->
        <Transition
          enter-active-class="transition duration-100 ease-out"
          enter-from-class="opacity-0 translate-y-1"
          enter-to-class="opacity-100 translate-y-0"
          leave-active-class="transition duration-75 ease-in"
          leave-from-class="opacity-100 translate-y-0"
          leave-to-class="opacity-0 translate-y-1"
        >
          <div
            v-if="fileMenu.isOpen.value"
            class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
          >
            <div class="py-1">
              <button
                v-for="(filePath, idx) in fileMenu.filtered.value"
                :key="filePath"
                :ref="
                  (el) => {
                    if (idx === fileMenu.selectedIndex.value) scrollItemIntoView(el as HTMLElement)
                  }
                "
                class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
                :class="
                  idx === fileMenu.selectedIndex.value
                    ? 'bg-elevated text-highlighted'
                    : 'text-default hover:bg-elevated/50'
                "
                @mousedown.prevent="fileMenu.select(idx)"
                @mouseenter="fileMenu.selectedIndex.value = idx"
              >
                <UIcon
                  name="i-lucide-file"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="font-medium">{{ fileDisplayName(filePath) }}</span>
                    <span class="text-xs text-muted/60 truncate">{{
                      fileDisplayDir(filePath)
                    }}</span>
                  </div>
                </div>
              </button>
              <div
                v-if="fileMenu.filtered.value.length === 0"
                class="px-3 py-4 text-center text-sm text-muted"
              >
                No matching files
              </div>
            </div>
          </div>
        </Transition>

        <ChatTaskChecklist :tasks="convTasks" />

        <ChatWaitingBar
          :tasks="convWaitingTasks.length ? convWaitingTasks : convRunningTasks"
          :parked="convWaitingTasks.length > 0"
          :conversation-id="effectiveConvId"
          @stop="effectiveConvId && chatStore.stopParkedTurn(effectiveConvId)"
        />

        <ChatPermissionPrompt
          :requests="convPermissions"
          :conversation-id="effectiveConvId"
          @resume="resumeAfterInteraction"
        />

        <SkillSuggestionBar
          :suggestions="convSkillSuggestions"
          @run="onSkillSuggestionRun"
        />

        <ChatQueueBar
          :messages="convQueue"
          :hold="convQueueHold"
          :streaming="convIsStreaming"
          @push="pushQueued"
          @remove="removeQueued"
          @resume="resumeQueue"
          @clear="clearQueue"
        />

        <ChatChangesCard
          v-if="effectiveConvId"
          :conversation-id="effectiveConvId"
          :streaming="convIsStreaming"
        />

        <UAlert
          v-if="projectGit.isolationBlocked"
          color="warning"
          variant="subtle"
          icon="i-lucide-git-branch"
          title="Chat needs git in this project"
          description="Kleron runs every chat in an isolated worktree, which needs a git repository. Initialize one here to start chatting."
          :actions="[
            {
              label: 'Initialize git',
              color: 'warning',
              variant: 'solid',
              loading: projectGit.initializing,
              onClick: () => void projectGit.initialize()
            }
          ]"
          class="mb-2"
        />

        <UChatPrompt
          v-model="input"
          :maxrows="COMPOSER_MAX_ROWS"
          :rows="composerAutoresize ? 1 : COMPOSER_MAX_ROWS"
          :autoresize="composerAutoresize"
          :placeholder="promptPlaceholder"
          variant="subtle"
          class="w-full"
          :ui="{ base: dictation.isEnabled() ? 'pe-24' : 'pe-16' }"
          :disabled="chatStore.isReplayingHistory"
          @submit="onSubmit"
          @keydown="onPromptKeydown"
        >
          <template #trailing>
            <div class="flex items-center gap-1">
              <UTooltip text="Attach files">
                <UButton
                  icon="i-lucide-paperclip"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  :disabled="chatStore.isReplayingHistory"
                  aria-label="Attach files"
                  @click="openFilePicker"
                />
              </UTooltip>
              <UTooltip
                v-if="dictation.isEnabled()"
                :text="micTitle"
              >
                <UButton
                  :icon="
                    dictation.state.status === 'recording'
                      ? 'i-lucide-mic'
                      : dictation.state.status === 'transcribing' ||
                          dictation.state.status === 'installing'
                        ? 'i-lucide-loader-circle'
                        : dictation.state.status === 'error'
                          ? 'i-lucide-mic-off'
                          : 'i-lucide-mic'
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
                    convIsStreaming ||
                    dictation.state.status === 'transcribing' ||
                    dictation.state.status === 'installing'
                  "
                  size="xs"
                  :aria-label="micTitle"
                  @click="dictation.toggle()"
                />
              </UTooltip>
              <UTooltip
                v-if="convIsStreaming"
                text="Stop generation"
              >
                <UButton
                  icon="i-lucide-square"
                  color="error"
                  variant="ghost"
                  size="xs"
                  aria-label="Stop generation"
                  @click="onStopTurn"
                />
              </UTooltip>
              <!--
                Submit stays available mid-turn — it queues rather than sends.
                Status is left at `ready` on purpose: the streaming state is
                carried by the separate Stop button above, so this one never
                turns into a second stop control.
              -->
              <UTooltip :text="submitTooltip">
                <UChatPromptSubmit
                  type="button"
                  :icon="convIsStreaming ? 'i-lucide-list-plus' : undefined"
                  :color="convIsStreaming ? 'neutral' : 'primary'"
                  :variant="convIsStreaming ? 'soft' : 'solid'"
                  :aria-label="submitTooltip"
                  :disabled="!canSubmit"
                  @click="onSubmit"
                />
              </UTooltip>
            </div>
          </template>
          <template #footer>
            <AgentSelectorBar
              v-model:gag-gif-picker-open="gagGifPickerOpen"
              :input="input"
              :streaming="convIsStreaming"
              :conversation-id="composerKey"
              @agent-change="onAgentChange"
              @gag-gif-selected="onGagGifSelected"
              @clear-chat="clearChatThread"
            />
          </template>
        </UChatPrompt>
      </div>
    </div>

    <!-- Agent switch warning modal -->
    <AgentSwitchWarningDialog
      :open="agentSwitchWarningOpen"
      :current-agent-label="composerAgent?.label ?? 'Unknown'"
      @confirm="confirmAgentSwitch"
      @cancel="cancelAgentSwitch"
      @update:open="agentSwitchWarningOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { useContextCardsStore, type ImageSerializeOpts } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  useAgentConfig,
  adapterOf,
  forkSessionFor,
  resumeSessionFor,
  usesStreamSession
} from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { buildEmulatedPlanPrompt, isHttpAgenticBrand } from '@shared/adapters'
import { usePromptHistory } from '@renderer/composables/usePromptHistory'
import { useChatTypeaheads } from '@renderer/composables/useChatTypeaheads'
import { useFileDrop } from '@renderer/composables/useFileDrop'
import { useSpeechToText } from '@renderer/composables/useSpeechToText'
import { useAppStore } from '@renderer/stores/app'
import { useProjectGitStore } from '@renderer/stores/projectGit'
import { notifyError } from '@renderer/utils/notifyError'
import { confirmLeaveChat } from '@renderer/composables/useLeaveChatGate'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useProsePanel } from '@renderer/composables/useProsePanel'
import { useLayoutStore, workspaceMode, dockviewApi } from '@renderer/stores/layout'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import ChatMessageList from '@renderer/components/chat/ChatMessageList.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
import { useUsageStore } from '@renderer/stores/usage'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import AgentSelectorBar from '@renderer/components/chat/AgentSelectorBar.vue'
import ChatSidebar from '@renderer/components/chat/ChatSidebar.vue'
import AgentSwitchWarningDialog from '@renderer/components/chat/AgentSwitchWarningDialog.vue'
import SkillSuggestionBar from '@renderer/components/chat/SkillSuggestionBar.vue'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import ChatTaskChecklist from '@renderer/components/chat/ChatTaskChecklist.vue'
import ChatWaitingBar from '@renderer/components/chat/ChatWaitingBar.vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import ChatQueueBar from '@renderer/components/chat/ChatQueueBar.vue'
import ChatChangesCard from '@renderer/components/chat/ChatChangesCard.vue'
import type { AgentConfig, ChatGagGif, ChatMessage, ChatMessagePart } from '../../../types'
import type { ContextCard } from '@shared/contextCards'
import { isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { dataUriToImageBlock, type AgentImageBlock } from '@shared/agentImages'
import { imageCardToPart } from '@renderer/utils/imageScale'
import { kanbanContextCardToPart } from '@renderer/utils/kanbanContextCard'
import { contextCardToPart } from '@renderer/utils/contextCardDisplay'
import { perfSpanUntilPaint } from '@renderer/utils/perfMarks'
import {
  agentContentForHistory,
  historyBeforeCurrentTurn
} from '@renderer/utils/conversationHistory'
import type { ChatDensityMode } from '@shared/settings/schema'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'

const props = defineProps<{
  conversationId?: string | null
  showSidebar?: boolean
}>()

const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const contextCardsStore = useContextCardsStore()
const appStore = useAppStore()
const settingsStore = useSettingsStore()
const projectGit = useProjectGitStore()
// When embedded (project-less welcome chat), render a streamlined chrome.
const { embedded } = useChatEmbed()

/** Global chat density — drives message spacing and (via children) collapse/quiet. */
const densityMode = computed(() => settingsStore.get('chat.densityMode') as ChatDensityMode)
const densityCompact = computed(
  () => densityMode.value === 'compact' || densityMode.value === 'quiet'
)
const densitySpacingOffset = computed(() => {
  switch (densityMode.value) {
    case 'spacious':
      return 56
    case 'compact':
    case 'quiet':
      return 8
    default:
      return 16
  }
})
const densityMessagesRootClass = computed(() => {
  switch (densityMode.value) {
    case 'spacious':
      // Wider gap between messages; intra-message air lives in MessageParts CSS.
      return 'px-8 pt-12 gap-6 chat-density-spacious'
    case 'compact':
    case 'quiet':
      return 'px-6 pt-4 gap-1 chat-density-compact'
    default:
      return 'px-8 pt-8 gap-2 chat-density-default'
  }
})

const showSidebar = computed(() => !!props.showSidebar)

// A panel-hosted Chat binds to its own conversation. The welcome embed
// (conversationId null) still uses the draft / currentConversationId path.
const effectiveConvId = computed(() => props.conversationId ?? chatStore.currentConversationId)

/**
 * The key this panel's composer reads/writes. A real conversation once one
 * exists; otherwise the welcome-embed draft (`DRAFT_KEY` via a null read).
 */
const composerKey = computed<string | null>(() => effectiveConvId.value)

// Composer selection scoped to THIS panel. Each panel sends with (and
// mutates) its own agent/effort/FAFO/Fresh, never the globally-focused
// conversation's — the store's focused computeds track focus only.
const composerAgent = computed(() => chatStore.agentConfigFor(composerKey.value))
const composerEffort = computed(() => chatStore.effortFor(composerKey.value))
const composerFafo = computed(() => chatStore.fafoFor(composerKey.value))
const composerFresh = computed(() => chatStore.freshFor(composerKey.value))

const convMessages = computed<ChatMessage[]>(() => chatStore.getMessagesFor(effectiveConvId.value))
const convIsStreaming = computed(() => chatStore.isStreamingFor(effectiveConvId.value))
// WS20-3: cold-hydrate loading state for THIS panel's conversation (per-conv
// projection — a background panel's load must not skeleton this one).
const convIsHydrating = computed(() => chatStore.isHydratingFor(effectiveConvId.value))
// WS20-9: windowed rendering — is there an older page to reveal, and is one loading?
const convHasMoreOlder = computed(() => chatStore.hasMoreOlderFor(effectiveConvId.value))
const convLoadingOlder = computed(() => chatStore.loadingOlderFor(effectiveConvId.value))
// Perceived speed: the summaries list is loaded at init, so the title + last
// message preview can render instantly while the full thread hydrates.
const hydratingSummary = computed(() =>
  effectiveConvId.value
    ? (chatStore.conversations.find((c) => c.id === effectiveConvId.value) ?? null)
    : null
)
/** Shimmer bubbles with alternating user (end) / agent (start) alignment. */
const hydrationSkeletonRows = [
  { align: 'end', size: 'h-9 w-2/5' },
  { align: 'start', size: 'h-24 w-3/5' },
  { align: 'end', size: 'h-9 w-1/3' },
  { align: 'start', size: 'h-16 w-1/2' },
  { align: 'end', size: 'h-9 w-1/4' },
  { align: 'start', size: 'h-10 w-2/5' }
] as const
const convChatSession = computed(() => chatStore.getChatSessionFor(effectiveConvId.value))
const convPermissions = computed(() => chatStore.getPermissionsFor(effectiveConvId.value))
const convTasks = computed(() => chatStore.getTasksFor(effectiveConvId.value))
const convWaitingTasks = computed(() => chatStore.getWaitingTasksFor(effectiveConvId.value))
// The bar above the composer lists background work whether the turn is parked
// on it (`turn:waiting` snapshot) or still live with subagents/commands in
// flight (running-only registry). Claude's foreground `Agent` calls never park
// the turn, so without the live list they'd only ever show as transcript cards.
const backgroundTasksStore = useBackgroundTasksStore()
const convRunningTasks = computed(() => backgroundTasksStore.tasksFor(effectiveConvId.value))
const convQueue = computed(() => chatStore.getQueueFor(effectiveConvId.value))
const convSkillSuggestions = computed(() => chatStore.getSkillSuggestionsFor(effectiveConvId.value))
const convQueueHold = computed<'none' | 'stopped' | 'manual'>(() => {
  if (chatStore.isQueuePaused(effectiveConvId.value)) return 'stopped'
  return settingsStore.get('chat.queue.autoSend') ? 'none' : 'manual'
})
const convSessionStatus = computed(() =>
  effectiveConvId.value ? chatStore.getSessionStatus(effectiveConvId.value) : null
)

// WS20-1 perf harness: message-list first paint. Opens a span the moment a
// thread's messages become visible to the template (boot hydrate, or a
// conversation switch swapping the array) and closes it after a double rAF —
// i.e. once the rendered frame has been committed. Dev builds only; the whole
// watcher is dead code in production. Streaming appends to an already-rendered
// thread don't retrigger (same conversation, length stays > 0).
if (import.meta.env.DEV) {
  watch(
    () => [effectiveConvId.value, convMessages.value.length] as const,
    ([convId, len], prev) => {
      const convChanged = !prev || prev[0] !== convId
      const becameNonEmpty = len > 0 && (prev?.[1] ?? 0) === 0
      if (len > 0 && (convChanged || becameNonEmpty)) {
        perfSpanUntilPaint('chat:messageListFirstPaint')
      }
    },
    { immediate: true, flush: 'pre' }
  )
}

// The message subtree (ChatMessageList → AgentMessage → MessageParts) is too
// deep to thread a prop through, but its retry and choice/plan affordances still
// have to answer "is THIS panel's thread streaming?" rather than the focused
// one's. Provided once here; injected where it's needed.
provideChatConversation(effectiveConvId)

// At the start of an embedded chat (no messages yet), crunch the composer to
// the vertical center; once the conversation begins it expands to fill.
const centerComposer = computed(() => embedded && convMessages.value.length === 0)

// Starter prompts shown on the empty embedded (welcome) chat to spark ideas.
const welcomeSuggestions: { label: string; icon: string; prompt: string }[] = [
  {
    label: 'Plan a project',
    icon: 'i-lucide-map',
    prompt:
      'Help me plan a new project. Ask me about the idea, then propose a structure and a first set of milestones.'
  },
  {
    label: 'Brainstorm ideas',
    icon: 'i-lucide-lightbulb',
    prompt:
      'Brainstorm some app or project ideas with me. Start by asking what I’m interested in building.'
  },
  {
    label: 'Draft a spec',
    icon: 'i-lucide-file-text',
    prompt: 'Help me write a spec for a feature. Walk me through the key decisions one at a time.'
  },
  {
    label: 'Explain something',
    icon: 'i-lucide-graduation-cap',
    prompt: 'Explain a concept to me clearly, with examples. Ask me what topic first.'
  }
]

function applySuggestion(prompt: string): void {
  input.value = prompt
}

const scrollContainerRef = ref<HTMLDivElement | null>(null)
const scrollContentRef = ref<HTMLDivElement | null>(null)
const { agents } = useAgentConfig()
const { kickoff, resolveStreamCwd } = useKickoff()
const { resolve: resolveShortcut } = useShortcuts()
const toast = useToast()
const promptHistory = usePromptHistory(() => effectiveConvId.value)

const input = computed({
  get: () => chatStore.draftFor(effectiveConvId.value),
  set: (v: string) => chatStore.setDraftFor(effectiveConvId.value, v)
})
/**
 * Nuxt UI's textarea autoresize lays out the whole draft twice per keystroke
 * (reset rows, read scrollHeight), so typing lags in proportion to draft
 * length: a held key fell ~2 s behind with a large paste (2026-09-25). Past
 * this length the box is already at `maxrows`, so there is nothing to resize.
 *
 * With autoresize off the textarea keeps whatever rows it last had, so a long
 * draft set from an empty composer (switching chats, edit, retry) would sit
 * in a one-row box. `rows` pins it to the full height instead.
 */
const COMPOSER_MAX_ROWS = 12
const COMPOSER_AUTORESIZE_MAX_CHARS = 4000
const composerAutoresize = computed(() => input.value.length < COMPOSER_AUTORESIZE_MAX_CHARS)
const projectFiles = ref<string[]>([])
const gagGifPickerOpen = ref(false)
const pendingGagGif = computed({
  get: () => chatStore.pendingGagGifFor(effectiveConvId.value),
  set: (v: ChatGagGif | null) => chatStore.setPendingGagGifFor(effectiveConvId.value, v)
})
const retryPayload = ref<{ content: string; displayContent: string } | null>(null)
const sidebarWidth = ref(256)

const convPinnedCards = computed(() => contextCardsStore.pinnedCardsFor(effectiveConvId.value))
const convCardCount = computed(() => convPinnedCards.value.length)

/** Empty composer is enough when pins (or a staged gag GIF) carry the prompt (WS10-5). */
const canSubmitWithoutText = computed(() => convCardCount.value > 0 || !!pendingGagGif.value)
const canSubmit = computed(
  () =>
    !chatStore.isReplayingHistory &&
    !projectGit.isolationBlocked &&
    (!!input.value.trim() || canSubmitWithoutText.value)
)
const promptPlaceholder = computed(() => {
  if (chatStore.isReplayingHistory) return 'Reconstructing conversation history...'
  if (convIsStreaming.value) return 'Type to queue a message for the next turn...'
  if (convCardCount.value > 0 && !input.value.trim()) {
    return 'Pinned — press Send, or type to add to the prompt...'
  }
  return 'Type a message, / for commands, @ for files...'
})
const submitTooltip = computed(() => {
  if (convIsStreaming.value) return 'Queue for the next turn'
  if (!input.value.trim() && convCardCount.value > 0) return 'Send pinned context'
  return 'Send'
})

const currentSessionStatus = convSessionStatus

// Agent switch warning
const agentSwitchWarningOpen = ref(false)
const pendingAgentSwitch = ref<string | null>(null)

// ── Dictation (speech-to-text) ──────────────────────────────────────────
const dictation = useSpeechToText()
let unregisterDictation: (() => void) | null = null

/** Append a transcript to the prompt (never auto-sent — user reviews first). */
function insertTranscript(text: string): void {
  const cur = input.value.trimEnd()
  input.value = cur ? `${cur} ${text}` : text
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

function onSidebarResize(width: number): void {
  sidebarWidth.value = Math.min(360, Math.max(180, width))
}

// ── OS file drop + paste handling ────────────────────────────────────────

const {
  isFileDragOver,
  onFileDragEnter,
  onFileDragOver,
  onFileDragLeave,
  onFileDrop,
  onPaste,
  openFilePicker
} = useFileDrop({ conversationId: () => effectiveConvId.value })

// ── Typeahead menus (/ commands, @ file mentions) ────────────────────────

const {
  slashMenu,
  fileMenu,
  resolveDisplayContent,
  commandIcon,
  fileDisplayName,
  fileDisplayDir,
  onTypeaheadKeydown
} = useChatTypeaheads({ input, projectFiles })

function scrollItemIntoView(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: 'nearest' })
}

async function loadProjectFiles(): Promise<void> {
  const path = appStore.currentProject?.path
  if (!path) {
    projectFiles.value = []
    return
  }
  try {
    projectFiles.value = await window.api.fsListAllFiles(path)
  } catch {
    projectFiles.value = []
  }
}

// ── Prompt keydown handling ─────────────────────────────────────────────

/**
 * WS10-5: UChatPrompt silently no-ops submit when the textarea is empty.
 * Pin-only sends (and gag-gif-only) bypass that guard via the type=button
 * submit click and this Enter handler.
 */
function onPromptKeydown(e: KeyboardEvent): void {
  if (onTypeaheadKeydown(e)) return

  if (
    e.key === 'Enter' &&
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.isComposing &&
    !input.value.trim() &&
    canSubmitWithoutText.value
  ) {
    e.preventDefault()
    void onSubmit()
    return
  }

  if (e.key === 'ArrowUp' && !e.shiftKey) {
    if (promptHistory.isNavigating.value || !input.value.includes('\n')) {
      const entry = promptHistory.navigateUp(input.value)
      if (entry !== null) {
        e.preventDefault()
        input.value = entry
        return
      }
    }
  }
  if (e.key === 'ArrowDown' && !e.shiftKey) {
    if (promptHistory.isNavigating.value || !input.value.includes('\n')) {
      const entry = promptHistory.navigateDown()
      if (entry !== null) {
        e.preventDefault()
        input.value = entry
        return
      }
    }
  }

  if (promptHistory.isNavigating.value && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    promptHistory.reset()
  }
}

// ── Auto-scroll ─────────────────────────────────────────────────────────
// Two signals drive sticky-bottom, because "a part landed" is not the same
// event as "the thread got taller":
//
//   1. `chatStore.scrollGeneration` — a message or part was appended.
//   2. A ResizeObserver on the thread wrapper — parts that mount short and grow
//      a few frames later. Diff/tool cards are the worst offenders: CodePreview
//      awaits Shiki before it can emit any markup, so a card first occupies its
//      header only and then jumps by up to ~280px. Scrolling on signal 1 alone
//      pins to the pre-growth height, which is why a long run of edits walks
//      the viewport further and further off the bottom.
const STICKY_THRESHOLD = 200
let stickToBottom = true
let pinFrame: number | null = null
let contentObserver: ResizeObserver | null = null

function onScroll(): void {
  const el = scrollContainerRef.value
  if (!el) return
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
  stickToBottom = distanceFromBottom <= STICKY_THRESHOLD
}

function scrollToBottom(): void {
  const el = scrollContainerRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

/**
 * Reveal the next older page of messages (WS20-9), keeping the currently
 * visible content pinned in place. The absolute scroll target is computed from
 * pre-load metrics, so it's correct regardless of any native scroll-anchoring
 * that fires while the prepended nodes lay out. Applied in a rAF so the read of
 * `scrollHeight` happens after the browser has laid the new nodes out.
 */
async function showEarlierMessages(): Promise<void> {
  const convId = effectiveConvId.value
  if (!convId) return
  const el = scrollContainerRef.value
  const prevHeight = el?.scrollHeight ?? 0
  const prevTop = el?.scrollTop ?? 0
  await chatStore.loadOlderMessages(convId)
  await nextTick()
  requestAnimationFrame(() => {
    const target = scrollContainerRef.value
    if (target) target.scrollTop = prevTop + (target.scrollHeight - prevHeight)
  })
}

/**
 * Re-pin to the bottom after layout settles. Coalesced into a single rAF so a
 * burst of streaming deltas costs one scroll, and so the read of `scrollHeight`
 * happens after Vue has flushed its DOM patches (microtasks run before rAF).
 */
function pinToBottom(): void {
  if (pinFrame !== null) return
  pinFrame = requestAnimationFrame(() => {
    pinFrame = null
    if (!stickToBottom) return
    scrollToBottom()
  })
}

onMounted(() => {
  scrollContainerRef.value?.addEventListener('scroll', onScroll, { passive: true })
  nextTick(scrollToBottom)
  if (scrollContentRef.value) {
    contentObserver = new ResizeObserver(pinToBottom)
    contentObserver.observe(scrollContentRef.value)
  }
  loadProjectFiles()
  unregisterDictation = dictation.registerSink(insertTranscript)
  if (props.conversationId) {
    void chatStore.hydrateConversation(props.conversationId)
  }
})

onUnmounted(() => {
  scrollContainerRef.value?.removeEventListener('scroll', onScroll)
  contentObserver?.disconnect()
  contentObserver = null
  if (pinFrame !== null) cancelAnimationFrame(pinFrame)
  unregisterDictation?.()
})

watch(
  () => appStore.currentProject?.path,
  () => loadProjectFiles()
)

watch(() => chatStore.scrollGeneration, pinToBottom)

// WS20-9: the command palette can't run this panel's anchored scroll itself, so
// it bumps a store signal; the panel bound to that conversation responds here.
watch(
  () => chatStore.showEarlierSignal,
  (sig) => {
    if (sig && sig.convId === effectiveConvId.value) void showEarlierMessages()
  }
)

/** Older pages to fetch looking for a revealed message before giving up. */
const REVEAL_MAX_PAGES = 20
const REVEAL_FLASH = ['ring-2', 'ring-primary/50', 'rounded-lg']

// A `chat_search` hit parks its target in the store, because this panel may
// only now be mounting or swapping to that conversation; `immediate` lets a
// freshly mounted panel take it.
watch(
  () => [chatStore.revealMessageRequest, effectiveConvId.value] as const,
  ([req, convId]) => {
    if (!req || !convId || req.convId !== convId) return
    const messageId = chatStore.takeRevealMessage(convId)
    if (messageId) void revealMessage(convId, messageId)
  },
  { immediate: true }
)

/** Page older history in until `messageId` is loaded, then centre and flash it. */
async function revealMessage(convId: string, messageId: string): Promise<void> {
  await chatStore.hydrateConversation(convId)
  const loaded = (): boolean => chatStore.getMessagesFor(convId).some((m) => m.id === messageId)
  for (let page = 0; !loaded() && chatStore.hasMoreOlderFor(convId); page++) {
    if (page === REVEAL_MAX_PAGES) break
    await chatStore.loadOlderMessages(convId)
  }
  if (!loaded()) {
    notifyError({
      title: 'Message not found',
      description:
        'That chat no longer has the message. It may have been cleared or deleted. Search again for a fresh result.'
    })
    return
  }
  // Leave the reader at the message rather than re-pinning to the bottom.
  stickToBottom = false
  await nextTick()
  requestAnimationFrame(() => {
    const el = scrollContainerRef.value?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(messageId)}"]`
    )
    if (!el) return
    el.scrollIntoView({ block: 'center' })
    el.classList.add(...REVEAL_FLASH)
    setTimeout(() => el.classList.remove(...REVEAL_FLASH), 1600)
  })
}

// ── Agent selection and submission ──────────────────────────────────────

function onAgentChange(id: string): void {
  const warnEnabled = settingsStore.get('chat.warnOnAgentSwitch') as boolean
  const session = convChatSession.value
  const hasResumeSession =
    session.agentId && session.claudeSessionId && composerAgent.value?.supportsResume

  if (warnEnabled && hasResumeSession && id !== session.agentId) {
    pendingAgentSwitch.value = id
    agentSwitchWarningOpen.value = true
    return
  }

  applyAgentSwitch(id)
}

function applyAgentSwitch(id: string): void {
  // Switching to a different model mid-conversation ends the previous agent's
  // live session — its run finalizes to 'done' and the new model starts a fresh
  // run on its next turn (see the agentRuns store). No-op when nothing changed
  // or the conversation has no live session.
  const currentId = composerAgent.value?.id ?? null
  const convId = effectiveConvId.value
  if (convId && id !== currentId) {
    chatStore.endSession(convId)
  }

  const agent = agents.value.find((a) => a.id === id)
  if (agent) {
    chatStore.setComposerAgent(composerKey.value, agent)
    if (
      agent.capability &&
      composerEffort.value &&
      !normalizeReasoningEffort(agent.capability, composerEffort.value)
    ) {
      chatStore.setComposerEffort(composerKey.value, null)
    }
  }
}

function confirmAgentSwitch(): void {
  if (pendingAgentSwitch.value) {
    applyAgentSwitch(pendingAgentSwitch.value)
    pendingAgentSwitch.value = null
  }
  agentSwitchWarningOpen.value = false
}

function cancelAgentSwitch(): void {
  pendingAgentSwitch.value = null
  agentSwitchWarningOpen.value = false
}

async function submitChoice(
  part: Extract<ChatMessagePart, { type: 'multiple-choice' }>,
  key: string
): Promise<void> {
  if (convIsStreaming.value) return
  part.selectedKey = key
  input.value = key
  await onSubmit()
}

async function submitBinaryChoice(
  part: Extract<ChatMessagePart, { type: 'binary-choice' }>,
  key: 'yes' | 'no'
): Promise<void> {
  if (convIsStreaming.value) return
  part.selectedKey = key
  input.value = key
  await onSubmit()
}

/**
 * Deliver a permission decision the agent's tool call could no longer receive.
 * Agent CLIs abandon an MCP tool call after 60s — shorter than anyone takes to
 * answer a planning question — so the answer travels as a plain user turn
 * instead. Routed through onSubmit for a reason: it restarts a reaped session,
 * re-injects context, and queues if a turn happens to still be running.
 */
async function resumeAfterInteraction(text: string): Promise<void> {
  input.value = text
  await onSubmit()
}

async function approvePlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (convIsStreaming.value) return
  if (!chatStore.isPlanPartLive(effectiveConvId.value, part)) return
  part.status = 'approved'
  // Plain "yes" while the session is still in plan mode just makes the agent
  // re-plan. Release it from plan mode first (verified to execute), then tell
  // it to proceed. Routing through the store toggle keeps the composer's
  // permission-mode indicator in sync; the control request is written to stdin
  // before the user message that onSubmit sends, so ordering is preserved.
  chatStore.setPermissionModeFor(effectiveConvId.value, 'auto')
  input.value = 'Approved — proceed with the plan.'
  await onSubmit()
}

async function rejectPlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (convIsStreaming.value) return
  if (!chatStore.isPlanPartLive(effectiveConvId.value, part)) return
  part.status = 'rejected'
  // Keep the session in plan mode so the agent revises and re-presents a plan
  // rather than executing.
  chatStore.setPermissionModeFor(effectiveConvId.value, 'plan')
  input.value = 'Rejected — please revise the plan. Do not execute yet.'
  await onSubmit()
}

async function openPlanInMarkdown(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  await useProsePanel().openPlan(part.content, part.filePath)
}

async function retryLastMessage(): Promise<void> {
  if (convIsStreaming.value) return

  const agent = composerAgent.value
  const convId = effectiveConvId.value
  const useStreamSession = agent ? usesStreamSession(agent, settingsStore) : false

  if (useStreamSession && convId && agent) {
    await retryStreamSession(agent, convId)
    return
  }

  // Non-stream retry path (unchanged)
  const { userMsg } = chatStore.removeLastTurn()
  if (!userMsg) return
  input.value = userMsg.displayContent ?? userMsg.content
  if (userMsg.displayContent && userMsg.displayContent !== userMsg.content) {
    retryPayload.value = { content: userMsg.content, displayContent: userMsg.displayContent }
  }
  await onSubmit()
}

// ── D2: Stream-session retry with kill → respawn → replay ─────────────

function waitForParserEvent(
  terminalId: string,
  types: string[],
  timeoutMs: number
): Promise<import('@shared/streamEvents').StreamEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub()
      reject(new Error(`Timed out waiting for ${types.join('/')} on ${terminalId}`))
    }, timeoutMs)

    const unsub = window.api.onParserEvent((event) => {
      if (event.agentId === terminalId && types.includes(event.type)) {
        clearTimeout(timer)
        unsub()
        resolve(event)
      }
    })
  })
}

async function retryStreamSession(agent: AgentConfig, convId: string): Promise<void> {
  const terminalId = `stream:${convId}`

  // 1. Kill existing process and drain its terminal events.
  const isAlive = await window.api.claudeStreamIsAlive(convId)
  if (isAlive) {
    const killDone = waitForParserEvent(terminalId, ['agent:complete', 'agent:error'], 5_000)
    await window.api.claudeStreamEnd(convId)
    await killDone.catch(() => {})
  }

  // 2. Remove last turn from in-memory + SQLite
  const { userMsg } = chatStore.removeLastTurn(convId)
  if (!userMsg) return

  const retryContent = userMsg.content
  const retryDisplay = userMsg.displayContent

  function restorePromptToInput(): void {
    input.value = retryDisplay ?? retryContent
  }

  // 3. Start a fresh session (never --resume for retry — the backend session
  //    still holds the turn we just removed, so resuming creates a context
  //    mismatch; a fresh session + replay gives correct semantics)
  // Empty when no project is open (welcome chat) — main resolves to home dir.
  const cwd = appStore.currentProject?.path ?? ''

  const session = convChatSession.value
  let streamCwd = cwd
  if (session.worktreePath) streamCwd = session.worktreePath

  const sendEffort = chatStore.effectiveEffortFor(composerKey.value)
  const retryEffort =
    agent.brand === 'openai' && agent.capability && sendEffort
      ? normalizeReasoningEffort(agent.capability, sendEffort)
      : sendEffort

  // WS20-9: replay needs EVERY prior user turn, but `convMessages` is only the
  // loaded tail window — read the full thread from the DB (fall back to the
  // window if that fails) so the reconstructed session isn't missing old turns.
  const replayHistory: Pick<ChatMessage, 'role' | 'content'>[] = await window.api
    .chatGetMessages(convId)
    .catch(() => convMessages.value)
  const userMsgs = replayHistory.filter((m) => m.role === 'user')

  // Mark the replay before the process starts: its init and first usage events
  // arrive as soon as it spawns, and must not stamp the live usage snapshot.
  if (userMsgs.length > 0) {
    chatStore.isReplayingHistory = true
    chatStore.replayTerminalId = terminalId
  }
  try {
    await window.api.claudeStreamStart({
      conversationId: convId,
      cwd: streamCwd,
      model: agent.model,
      effort: retryEffort ?? undefined,
      brand: agent.brand,
      agentLabel: agent.label
    })
  } catch (err) {
    chatStore.isReplayingHistory = false
    chatStore.replayTerminalId = null
    throw err
  }

  chatStore.persistentStreamConvIds.add(convId)
  chatStore.clearSessionEndState(convId)
  chatStore.syncPermissionMode(convId)

  // 4. Replay all prior user turns so the fresh CLI has context.
  //    Send immediately — don't wait for system/init. The CLI emits init on
  //    its own and processes buffered stdin; waiting creates a deadlock when
  //    the CLI expects input before emitting init (observed in practice).
  if (userMsgs.length > 0) {
    chatStore.isReplayingHistory = true
    chatStore.replayTerminalId = terminalId

    try {
      for (const msg of userMsgs) {
        const turnDone = waitForParserEvent(
          terminalId,
          ['turn:end', 'agent:complete', 'agent:error'],
          120_000
        )
        const sent = await window.api.claudeStreamSendUser(convId, msg.content)
        if (!sent) throw new Error('Session died before replay message could be sent')
        const result = await turnDone
        if (result.type === 'agent:error' || result.type === 'agent:complete') {
          throw new Error('Session ended during replay')
        }
      }
    } catch (err) {
      chatStore.isReplayingHistory = false
      chatStore.replayTerminalId = null
      restorePromptToInput()
      toast.add({
        title: 'Replay failed',
        description:
          err instanceof Error ? err.message : 'Could not reconstruct conversation history.',
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
      return
    }

    chatStore.isReplayingHistory = false
    chatStore.replayTerminalId = null
  }

  // 6. Send the retry prompt
  const newUserMsg: import('../../../types').ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: retryContent,
    displayContent: retryDisplay,
    timestamp: new Date().toISOString()
  }
  chatStore.addMessage(newUserMsg)
  chatStore
    .persistMessage(convId, newUserMsg)
    .catch((err: unknown) => console.error('[chat-persist] retry user message:', err))

  chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
  const sent = await window.api.claudeStreamSendUser(convId, retryContent)
  if (!sent) {
    chatStore.completeAgentMessage(terminalId, true, 'error')
    restorePromptToInput()
    toast.add({
      title: 'Retry failed',
      description: 'Session died before the message could be sent.',
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function onConversationSelect(conversationId: string): Promise<void> {
  const leaving = effectiveConvId.value
  // Switching away with unapplied worktree changes prompts first (WS24-13).
  if (leaving && leaving !== conversationId && !(await confirmLeaveChat(leaving))) return
  const viaZone = !!props.conversationId && workspaceMode.value === 'chat'
  traceChatZone({
    event: 'sidebar:select',
    api: dockviewApi.value,
    zoneConv: layoutStore.chatZoneConvId,
    data: {
      from: leaving,
      to: conversationId,
      route: viaZone ? 'replaceChatZoneConversation' : 'switchConversation'
    }
  })
  if (viaZone) {
    void layoutStore.replaceChatZoneConversation(conversationId)
    return
  }
  void chatStore.switchConversation(conversationId)
}

async function onNewChat(): Promise<void> {
  if (!props.conversationId) {
    chatStore.startNewChat()
    return
  }
  const id = await chatStore.createConversation()
  const viaZone = workspaceMode.value === 'chat' && showSidebar.value
  traceChatZone({
    event: 'sidebar:newChat',
    api: dockviewApi.value,
    zoneConv: layoutStore.chatZoneConvId,
    data: {
      from: effectiveConvId.value,
      to: id,
      route: viaZone ? 'replaceChatZoneConversation' : 'openConversationPanel'
    }
  })
  if (viaZone) {
    await layoutStore.replaceChatZoneConversation(id)
  } else {
    await layoutStore.openConversationPanel(id)
  }
}

function onStopTurn(): void {
  const reinstated = chatStore.stopCurrentTurn(effectiveConvId.value ?? undefined)
  // Only reinstate into an empty composer. Now that the composer stays live
  // during a turn, the user may already be typing the follow-up — stopping
  // shouldn't overwrite it with the prompt they just cancelled.
  if (reinstated && !input.value.trim()) {
    input.value = reinstated
  }
}

/**
 * Escape stops the turn in the conversation this panel is showing.
 *
 * Deliberately narrow: it only acts while that conversation is streaming, so
 * Escape keeps its usual dismiss meaning the rest of the time. Bound through
 * the normal shortcut map (`chat.stopTurn`), so it can be rebound or cleared.
 */
function onPanelKeydown(e: KeyboardEvent): void {
  const key = resolveShortcut('chat.stopTurn')
  if (!key || !matchesNuxtShortcut(e, key)) return
  // Something nested already claimed the key — the @-file typeahead closes on
  // Escape with preventDefault but no stopPropagation, and Reka overlays behave
  // the same. Dismissing a menu must not also kill the turn.
  if (e.defaultPrevented) return
  if (!convIsStreaming.value) return
  e.preventDefault()
  e.stopPropagation()
  onStopTurn()
}

function onGagGifSelected(gif: ChatGagGif): void {
  pendingGagGif.value = gif
  if (!input.value.trim()) {
    input.value = gif.query
  }
}

function clearPendingGagGif(): void {
  pendingGagGif.value = null
}

async function clearChatThread(): Promise<void> {
  const oldId = effectiveConvId.value
  // Clear detaches to a fresh conversation and the worktree stays with the old
  // one, so unapplied changes get the leave prompt first (WS24-13).
  if (!(await confirmLeaveChat(oldId))) return
  clearPendingGagGif()

  // An empty / fresh thread is already "cleared" — nothing to preserve and no
  // live session worth detaching from. Keep the cheap in-place reset (which also
  // returns the focused draft panel to blank).
  if (!oldId || chatStore.getMessagesFor(oldId).length === 0) {
    chatStore.clearChat(oldId)
    return
  }

  // Clear must yield a genuinely fresh session with ZERO carryover, while the
  // thread we're leaving stays intact and resumable from the sidebar. Since
  // panel binding (d31fd74b) every ChatPanel renders a FIXED conversation id, so
  // blanking it in place re-targets the SAME conversation on the next turn —
  // which either reuses its still-alive CLI process (claudeStreamIsAlive stays
  // true during the graceful-kill window) or, after any re-hydrate, resumes its
  // persisted `claudeSessionId`. Both drag the old context back in. So instead of
  // blanking, DETACH: end the old live process (no lingering multi-hour run; the
  // SQLite thread + session id are untouched, so it still --resumes from the
  // sidebar) and move THIS panel onto a brand-new conversation. This restores the
  // pre-binding behavior where Clear fell through to a fresh draft.
  chatStore.endSession(oldId)

  const newId = await chatStore.createConversation()
  const agent = composerAgent.value
  if (agent) chatStore.setComposerAgent(newId, agent)
  chatStore.setComposerEffort(newId, composerEffort.value)
  chatStore.setFafoFor(newId, composerFafo.value)

  chatStore.setCurrentConversation(newId)
  await layoutStore.swapConversationPanel(oldId, newId)
}

function buildGifContextBlock(gif: ChatGagGif): string {
  const lines = [
    '<gag_gif>',
    `provider: ${gif.provider}`,
    `query: ${gif.query}`,
    `title: ${gif.title}`
  ]
  if (gif.sourceUrl) lines.push(`source_url: ${gif.sourceUrl}`)
  lines.push(`gif_url: ${gif.gifUrl}`)
  lines.push(`preview_url: ${gif.previewUrl}`)
  if (gif.width && gif.height) lines.push(`dimensions: ${gif.width}x${gif.height}`)
  lines.push('</gag_gif>')
  return lines.join('\n')
}

function onSkillSuggestionRun(command: string): void {
  chatStore.setPreserveSkillSuggestions(true)
  input.value = command
  onSubmit()
}

function onContextCardAction(action: string, card: ContextCard): void {
  const cardContent =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  const prompt = `${action} the following:\n${cardContent}`
  input.value = prompt
  onSubmit()
}

/**
 * Resolve the composer's current state into a sendable message.
 *
 * Everything context-dependent — pinned cards, the staged
 * GIF, a retry payload — is baked in HERE, at the moment the user hit Enter.
 * That matters for queued messages: what the agent eventually receives is what
 * was on screen when it was typed, not whatever the context tray holds by the
 * time the queue drains. Consumes the composer (input, staged GIF, cards).
 */
/** User-bubble / title label when sending with pins and no typed text. */
function pinOnlyLabel(): string {
  const cards = convPinnedCards.value
  const hints = cards.map((c) => resolveCardHint(c).trim()).filter(Boolean)
  if (hints.length === 1) return hints[0]!
  if (hints.length > 1) return hints.join(' · ')
  const titles = cards.map((c) => c.title.trim()).filter(Boolean)
  return titles.join(' · ') || 'Pinned context'
}

async function composeQueued(typedText: string): Promise<QueuedChatMessage> {
  const selectedGagGif = pendingGagGif.value
  const retry = retryPayload.value
  retryPayload.value = null
  // Capture before auto-dismiss clears the tray (WS10-5 pin-only send).
  const uiText = typedText || (convCardCount.value > 0 ? pinOnlyLabel() : '')
  if (typedText) promptHistory.addEntry(typedText)

  // Resolve how pinned images reach the agent (WS10-3). Vision-capable Claude
  // stream sessions take them as inline content blocks; every other transport
  // gets a persisted temp-file path baked into the prompt text and Reads it.
  const agent = composerAgent.value
  const imageCards = convPinnedCards.value.filter((c) => c.type === 'image')
  const useNativeImages =
    !!agent &&
    usesStreamSession(agent, settingsStore) &&
    agent.brand === 'claude' &&
    !!agent.supportsVision

  // Snapshot the pinned images as inline message parts — these render in the
  // transcript and persist with the message regardless of how they reach the
  // agent (native block / temp-file). Captured now so context-tray
  // auto-dismiss below can't strip them before dispatch.
  const imageParts = imageCards
    .map((c) => imageCardToPart(c))
    .filter((p): p is Extract<ChatMessagePart, { type: 'image' }> => p !== null)

  // Every other pin gets a compact card preview on the user bubble, in pin
  // order (kanban cards keep their richer dedicated part).
  const pinParts = (
    await Promise.all(
      convPinnedCards.value.map(async (c) => kanbanContextCardToPart(c) ?? contextCardToPart(c))
    )
  ).filter((p): p is NonNullable<typeof p> => p !== null)

  const transcriptParts: ChatMessagePart[] = [...pinParts, ...imageParts]
  // A pin-only send is fully shown by its previews — skip a redundant default
  // intent label like "work this card" under them. Custom intents still show.
  const pinsSpeakForThemselves =
    !typedText &&
    transcriptParts.length === convPinnedCards.value.length &&
    transcriptParts.length > 0 &&
    !convPinnedCards.value.some(isCustomCardHint)

  let imageBlocks: AgentImageBlock[] | undefined
  let serializeOpts: ImageSerializeOpts | undefined
  if (imageCards.length > 0 && useNativeImages) {
    imageBlocks = imageCards
      .map((c) => dataUriToImageBlock(c.content))
      .filter((b): b is AgentImageBlock => b !== null)
    serializeOpts = { imageMode: 'native' }
  } else if (imageCards.length > 0) {
    const imagePaths: Record<string, string> = {}
    await Promise.all(
      imageCards.map(async (c) => {
        const filePath = await ensureAttachmentPath(c)
        if (filePath) imagePaths[c.id] = filePath
      })
    )
    serializeOpts = { imageMode: 'file', imagePaths }
  }

  // Serialize pinned context cards and prepend to the agent-facing prompt.
  // The UI always shows the original text; the prefixed version is only
  // sent to the agent (via `content` for Ollama, via `prompt` for CLI agents).
  // WS10-5: default intents stay in the formatted context blocks (silent);
  // only user-customized hints are prepended as an explicit instruction line.
  // Pin-only send: typedText is empty — agentPrompt is context (+ custom hints).
  const convKey = effectiveConvId.value
  const contextPrefix = contextCardsStore.serialize(serializeOpts, convKey)
  const customHintPrefix = contextCardsStore.customHintPrefix(convKey)
  const gifContext = selectedGagGif ? buildGifContextBlock(selectedGagGif) : ''
  const promptBody = gifContext
    ? typedText
      ? `${gifContext}\n\n${typedText}`
      : gifContext
    : typedText
  const basePrompt = retry ? retry.content : promptBody
  // Nothing typed and no custom hint: the pins' intents become the request, so
  // the turn ends on an ask rather than on pinned context. Ending on context has
  // had Opus 5.5 continue the turn in the user's voice and act on what it wrote.
  const pinOnlyRequest =
    contextPrefix && !customHintPrefix && !basePrompt
      ? contextCardsStore.intentRequest(convKey)
      : ''
  const agentPrompt = [contextPrefix, customHintPrefix, basePrompt, pinOnlyRequest]
    .filter(Boolean)
    .join('\n\n')

  input.value = ''
  pendingGagGif.value = null
  if (settingsStore.get('contextCards.autoDismissOnSend')) {
    contextCardsStore.clearAll(convKey)
  }

  return {
    id: crypto.randomUUID(),
    agentPrompt,
    text: uiText,
    displayContent:
      retry?.displayContent ??
      resolveDisplayContent(typedText) ??
      (pinsSpeakForThemselves ? '' : uiText),
    gagGif: selectedGagGif ?? undefined,
    imageBlocks,
    parts: transcriptParts.length ? transcriptParts : undefined,
    queuedAt: new Date().toISOString()
  }
}

/**
 * Ensure a pinned image card has a durable on-disk path, writing its data URI to
 * the attachments store on first use and caching the path back onto the card so
 * repeated turns reuse the same file. Used for the temp-file delivery path
 * (non-vision / non-Claude agents Read the file). Returns null on failure.
 */
async function ensureAttachmentPath(card: ContextCard): Promise<string | null> {
  const cached = (card.source?.metadata as Record<string, unknown> | undefined)?.filePath
  if (typeof cached === 'string') return cached
  if (typeof card.content !== 'string' || !card.content.startsWith('data:image')) return null
  try {
    const filePath = await window.api.attachmentsWriteImage(card.content)
    contextCardsStore.patchMetadata(card.id, { filePath }, effectiveConvId.value)
    return filePath
  } catch (err) {
    console.error('[attachments] write failed:', err)
    return null
  }
}

/**
 * Send a composed message: record the turn's git baseline, add the user bubble,
 * persist, and kick the agent off.
 *
 * `allowNewChat` is only true for an immediate send. A message coming off the
 * queue belongs to the thread it was typed in, so it must not trip Fresh Mode
 * (welcome `startNewChat` or a bound-panel fork) or create a conversation out
 * from under itself.
 */
async function dispatchQueued(
  queued: QueuedChatMessage,
  opts: { allowNewChat: boolean }
): Promise<void> {
  chatStore.setLastSubmittedPromptFor(effectiveConvId.value, queued.text)
  // A dispatch is the user taking the thread forward — any pause set by a
  // manual Stop is spent.
  chatStore.setQueuePaused(effectiveConvId.value, false)

  // Capture git baseline per-message so diff cards show per-turn changes, not cumulative.
  const [msgBaselineSha, msgUntrackedBaseline] = await Promise.all([
    window.api.gitHeadSha().catch(() => undefined as string | undefined),
    window.api.gitDiffNames('HEAD').catch(() => [] as string[])
  ])

  const userMsg: import('../../../types').ChatMessage = {
    id: queued.id,
    role: 'user',
    content: queued.agentPrompt,
    displayContent: queued.displayContent,
    timestamp: new Date().toISOString(),
    gagGif: queued.gagGif,
    parts: queued.parts,
    baselineSha: msgBaselineSha ?? undefined,
    untrackedBaseline: msgUntrackedBaseline
  }
  if (
    opts.allowNewChat &&
    composerFresh.value &&
    !props.conversationId &&
    chatStore.currentConversationId
  ) {
    chatStore.startNewChat()
  }

  let sendConvId: string | null = effectiveConvId.value
  let forkFrom: string | null = null
  if (
    opts.allowNewChat &&
    composerFresh.value &&
    props.conversationId &&
    chatStore.getMessagesFor(props.conversationId).length > 0
  ) {
    const newId = await chatStore.createConversation()
    const agent = composerAgent.value
    if (agent) chatStore.setComposerAgent(newId, agent)
    chatStore.setComposerEffort(newId, composerEffort.value)
    chatStore.setFafoFor(newId, composerFafo.value)
    chatStore.setFreshFor(newId, true)
    forkFrom = props.conversationId
    sendConvId = newId
  }

  chatStore.addMessageTo(sendConvId, userMsg)

  const convId = sendConvId ?? (await chatStore.ensureConversation(queued.text))
  chatStore
    .persistMessage(convId, userMsg)
    .catch((err) => console.error('[chat-persist] user message:', err))

  if (forkFrom) {
    chatStore.setCurrentConversation(convId)
    await layoutStore.swapConversationPanel(forkFrom, convId)
  }

  const agent = composerAgent.value
  if (agent) {
    const sendEffort = chatStore.effectiveEffortFor(composerKey.value)
    const normalizedEffort =
      agent.capability && sendEffort
        ? normalizeReasoningEffort(agent.capability, sendEffort)
        : sendEffort
    if (usesStreamSession(agent, settingsStore)) {
      await streamSessionKickoff(agent, queued.agentPrompt, queued.imageBlocks, convId)
    } else {
      await kickoff({
        agent,
        prompt: queued.agentPrompt,
        effort: normalizedEffort,
        fafo: composerFafo.value,
        userMsgId: userMsg.id
      })
    }
  }
}

async function onSubmit(): Promise<void> {
  if (chatStore.isReplayingHistory || !canSubmit.value) return

  const text = input.value.trim() || pendingGagGif.value?.query || ''

  if (text === '/clear') {
    void clearChatThread()
    input.value = ''
    return
  }

  // Empty typed text is allowed when pins (or a gag GIF query) carry the prompt.
  const queued = await composeQueued(text)

  // The composer never disables (WS10-4). A submit that lands mid-turn joins the
  // queue instead of being rejected, and drains when the turn ends.
  if (convIsStreaming.value) {
    chatStore.enqueueMessage(effectiveConvId.value, queued)
    return
  }

  await dispatchQueued(queued, { allowNewChat: true })
}

/**
 * Send the next queued message. Called when a turn ends naturally; a manual
 * Stop pauses the queue so the backlog doesn't immediately undo the stop.
 */
async function drainQueue(opts?: { force?: boolean }): Promise<void> {
  if (convIsStreaming.value) return
  // `force` is the user asking directly (Resume), which outranks both the
  // auto-send preference and a pause.
  if (!opts?.force) {
    if (!settingsStore.get('chat.queue.autoSend')) return
    if (chatStore.isQueuePaused(effectiveConvId.value)) return
  }
  if (!chatStore.beginQueueDispatch(effectiveConvId.value)) return
  try {
    const next = chatStore.dequeueMessage(effectiveConvId.value)
    if (!next) return
    await dispatchQueued(next, { allowNewChat: false })
  } finally {
    chatStore.endQueueDispatch(effectiveConvId.value)
  }
}

/**
 * Promote a queued message past the running turn (WS10-6).
 *
 * The transport can't inject text into a turn already in flight, so "push"
 * means: interrupt the turn, then send this message to the same session. On
 * Claude that interrupt is an in-band control request and the session survives
 * intact; other brands stop the turn through their own abort path and resume on
 * the next prompt. Either way the action is the agent-agnostic
 * `stopCurrentTurn` → `dispatch` pair, not a Claude-only code path.
 */
async function pushQueued(id: string): Promise<void> {
  if (!chatStore.beginQueueDispatch(effectiveConvId.value)) return
  try {
    const target = chatStore.takeQueued(effectiveConvId.value, id)
    if (!target) return

    if (convIsStreaming.value) {
      chatStore.stopCurrentTurn(effectiveConvId.value ?? undefined, {
        pauseQueue: false,
        endCommands: false
      })
      // Let the interrupt settle so the kickoff below sees a turn-free session
      // rather than racing the streaming flags it is about to clear.
      await nextTick()
    }

    await dispatchQueued(target, { allowNewChat: false })
  } finally {
    chatStore.endQueueDispatch(effectiveConvId.value)
  }
}

function removeQueued(id: string): void {
  chatStore.removeQueued(effectiveConvId.value, id)
}

function clearQueue(): void {
  chatStore.clearQueue(effectiveConvId.value)
  chatStore.setQueuePaused(effectiveConvId.value, false)
}

function resumeQueue(): void {
  chatStore.setQueuePaused(effectiveConvId.value, false)
  void drainQueue({ force: true })
}

// Drain on turn completion. Watching the streaming flag (rather than hooking a
// specific parser event) covers every brand and every way a turn can end —
// natural completion, error, idle timeout, session death.
watch(convIsStreaming, (streaming, wasStreaming) => {
  if (wasStreaming && !streaming) void drainQueue()
})

// Command palette / shortcut push. The request is global, so only the panel
// showing the focused conversation acts on it.
watch(
  () => chatStore.queuePushRequest,
  () => {
    if (effectiveConvId.value !== chatStore.currentConversationId) return
    const next = convQueue.value[0]
    if (next) void pushQueued(next.id)
  }
)

/**
 * Build an XML conversation-history block from prior messages and prepend it
 * to the current prompt so a freshly spawned CLI session has full context.
 */
function buildContextEnrichedPrompt(
  currentPrompt: string,
  messages: readonly Pick<ChatMessage, 'role' | 'content'>[]
): string {
  const history = messages.filter(
    (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
  )
  if (history.length === 0) return currentPrompt

  const turns = history
    .map((m) => {
      if (m.role === 'user') return `<user>\n${m.content}\n</user>`
      return `<assistant>\n${agentContentForHistory(m.content)}\n</assistant>`
    })
    .join('\n')

  return (
    `<conversation_history>\n${turns}\n</conversation_history>\n\n` +
    `The above is our conversation history from a previous session that was interrupted. ` +
    `Continue the conversation naturally, taking the full history into account.\n\n` +
    currentPrompt
  )
}

/**
 * Start or continue a persistent stream-session for a Claude agent.
 * First turn spawns the process; subsequent turns write NDJSON to stdin.
 *
 * When reattaching to a dead session (SIGINT, app restart, idle timeout),
 * attempts --resume first. If resume fails, injects the full conversation
 * history (both user and agent turns) as context in the first prompt so the
 * fresh CLI has complete awareness of the prior thread.
 */
async function streamSessionKickoff(
  agent: AgentConfig,
  prompt: string,
  imageBlocks?: AgentImageBlock[],
  targetConvId?: string | null
): Promise<void> {
  const convId = targetConvId ?? effectiveConvId.value
  if (!convId) return

  const terminalId = `stream:${convId}`
  let effectivePrompt = prompt

  // Show the agent's generating placeholder up front so the UI reflects activity
  // during the (potentially slow) worktree-create + process-spawn below, rather
  // than only once the session is live. Empty-content placeholders are excluded
  // by hasHistory / buildContextEnrichedPrompt, so this never affects the turn.
  chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '', agent.brand)
  // Wake the brand's plan-usage poller: the HUD shows session/weekly windows
  // only for brands the user is actually chatting with.
  if (agent.brand) useUsageStore().recordActivity(agent.brand)

  try {
    const isAlive = await window.api.claudeStreamIsAlive(convId)

    if (!isAlive) {
      const effort = chatStore.effectiveEffortFor(convId)
      const session = chatStore.getChatSessionFor(convId)
      const messages = chatStore.getMessagesFor(convId)

      // Capture resume eligibility BEFORE resolving the worktree — creating a
      // fresh worktree binds the agent id into chatSession, and we don't want
      // that to retroactively change this turn's resume decision.
      const resumeSessionId = agent.supportsResume ? resumeSessionFor(session, agent) : undefined
      const forkSession = !!resumeSessionId && forkSessionFor(session, agent)

      // Restore worktree-create + FAFO on the stream path (B3): FAFO off →
      // create-or-reuse an isolated worktree; FAFO on → run on the live branch.
      const streamCwd = await resolveStreamCwd({
        agent,
        conversationId: convId,
        terminalId,
        fafo: chatStore.fafoFor(convId)
      })

      // Genuine PRIOR history only — the current turn's user message (appended
      // before this send) must not count, or a fresh/cleared conversation would
      // treat its own first message as a resumed session (see
      // historyBeforeCurrentTurn).
      const hasHistory = historyBeforeCurrentTurn(messages).some(
        (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
      )

      // Claude's start() confirms a resume before it returns (see
      // ClaudeStreamSession.confirmResume). It can't wait for init here: the CLI
      // emits init only after the first user message, so that wait always timed
      // out and replayed the whole history into a session that already had it.
      const confirmsResume = (agent.brand ?? 'claude') === 'claude'
      const initPromise =
        resumeSessionId && hasHistory && !confirmsResume
          ? waitForParserEvent(terminalId, ['agent:started', 'turn:start'], 30_000)
          : null

      // Codex wants the normalized reasoning-effort token (`-c
      // model_reasoning_effort`); Claude takes the raw `--effort` level.
      const startEffort =
        agent.brand === 'openai' && agent.capability && effort
          ? normalizeReasoningEffort(agent.capability, effort)
          : effort

      const startOpts = {
        conversationId: convId,
        cwd: streamCwd,
        model: agent.model,
        effort: startEffort ?? undefined,
        resumeSessionId,
        forkSession,
        brand: agent.brand,
        agentLabel: agent.label
      }
      await window.api.claudeStreamStart(startOpts)

      // A Claude resume that didn't land (its session is gone) leaves nothing
      // alive: start fresh, and the history is injected below instead.
      let resumed = confirmsResume && !!resumeSessionId
      if (resumed && !(await window.api.claudeStreamIsAlive(convId))) {
        resumed = false
        await window.api.claudeStreamStart({
          ...startOpts,
          resumeSessionId: undefined,
          forkSession: undefined
        })
      }

      // Capture which brand/agent actually started this stream — unconditionally,
      // not only when bindChatWorktree fires (worktree-creation paths only) — so
      // setClaudeSessionId attributes this turn's session id to the right
      // sessionIds slot even if the composer moves to a different brand before
      // the stream finishes. See the ChatSession.brand doc in chat.ts.
      session.agentId = agent.id
      session.brand = agent.brand

      chatStore.persistentStreamConvIds.add(convId)
      chatStore.clearSessionEndState(convId)
      // Re-apply the conversation's permission mode (Plan/Auto) to the fresh
      // session before its first turn. Written to stdin ahead of the user message
      // below, so the CLI is in the right mode when the turn is processed.
      chatStore.syncPermissionMode(convId)

      let needsContextInjection = false

      if (initPromise) {
        try {
          const initEvent = await initPromise
          needsContextInjection = initEvent.sessionId !== resumeSessionId
        } catch {
          needsContextInjection = true
        }
      } else {
        needsContextInjection = hasHistory && !resumed
      }

      if (needsContextInjection) {
        // WS20-9: `messages` is only the loaded tail window. Re-injecting
        // context into a fresh CLI session needs the FULL thread, so read it
        // straight from the DB (legacy full-history shape) instead of the
        // window; fall back to the window if that read fails.
        const fullHistory = await window.api
          .chatGetMessages(convId)
          .catch(() => messages as Pick<ChatMessage, 'role' | 'content'>[])
        // Strip the current turn's user message so only genuine prior turns are
        // re-injected — otherwise a fresh/cleared thread gets its own first
        // message framed as a "previous interrupted session".
        const priorHistory = historyBeforeCurrentTurn(fullHistory)
        effectivePrompt = buildContextEnrichedPrompt(prompt, priorHistory)
      }
    }

    // Emulated plan mode (Codex): prepend the read-only planning discipline so
    // the agent designs a plan and calls kleron_propose_plan instead of
    // implementing. Claude's plan flow is CLI-native (set_permission_mode), so
    // this never fires for it. HTTP-agentic brands (Ollama/OpenRouter/Kimi)
    // inject the instruction server-side via setPermissionMode → syncPlanInstruction,
    // so skip them here to avoid double-injection.
    const adapter = adapterOf(agent)
    if (
      !isHttpAgenticBrand(agent.brand) &&
      adapter?.capabilities.planFlow === 'emulated' &&
      settingsStore.get('agents.planFlow.enabled') &&
      chatStore.permissionModeFor(convId) === 'plan'
    ) {
      effectivePrompt = `${buildEmulatedPlanPrompt()}\n\n${effectivePrompt}`
    }

    const sent = await window.api.claudeStreamSendUser(convId, effectivePrompt, imageBlocks)
    if (!sent) {
      chatStore.completeAgentMessage(terminalId, false, 'error')
      toast.add({
        title: 'Send failed',
        description:
          'Agent session rejected the message — it may still be processing the previous turn.',
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  } catch (err) {
    // Worktree-create or process-spawn failed: clear the placeholder so it
    // doesn't hang as a perpetual spinner, and surface the error.
    chatStore.completeAgentMessage(terminalId, false, 'error')
    notifyError({
      title: 'Failed to start agent',
      error: err,
      actions: [
        {
          label: 'Retry',
          icon: 'i-lucide-rotate-ccw',
          onClick: () => {
            retryLastMessage().catch((retryErr) =>
              notifyError({ title: 'Retry failed', error: retryErr })
            )
          }
        }
      ]
    })
  }
}
</script>
