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
        v-if="chatStore.sidebarOpen && showSidebar"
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

      <!-- A Familiar's thread names who you're talking to (WS37-8). -->
      <SquadThreadHeader
        v-if="threadFamiliar && !popover"
        :familiar="threadFamiliar"
      />
      <!-- A squad job's chat says whose job it is (WS37-13). -->
      <SquadJobHeader
        v-else-if="jobChat"
        :key="jobChat.jobId"
        :job-chat="jobChat"
      />

      <!-- Message thread. Size containment stops the column's flex pass from
           measuring the whole thread on every layout: each composer keystroke
           cost ~25 ms per layout on a 17k-node chat (×3 with autoresize), now
           <1 ms. -->
      <div
        ref="scrollContainerRef"
        class="flex-1 min-h-0 overflow-y-auto [contain:size_layout]"
        :class="scrollEdgeFadeMask(scrolledFromTop, scrolledFromBottom)"
      >
        <!-- Stable wrapper so one ResizeObserver can watch the whole thread's
             height (see the auto-scroll block in <script>). -->
        <div
          ref="scrollContentRef"
          :class="showHubWelcome ? 'flex min-h-full flex-col' : ''"
        >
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
          <!-- Scrolling is owned by the auto-scroll block in <script>: Nuxt's
               auto-scroll only runs with a `status` we don't pass, and its arrow
               anchors to 86% of the thread under this scroller's containment. -->
          <UChatMessages
            :should-scroll-to-bottom="false"
            :should-auto-scroll="false"
            :auto-scroll="false"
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
                v-else-if="threadFamiliar"
                class="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center"
              >
                <FamiliarAvatar
                  :look="squadLook(threadFamiliar)"
                  expression="idle"
                  :size="56"
                  :badge="false"
                />
                <p class="type-item-title text-highlighted">
                  Your thread with {{ threadFamiliar.name }}
                </p>
                <p class="type-supporting max-w-sm text-muted">
                  Ask it anything. Work that changes code becomes a job, and the job's progress
                  shows up here.
                </p>
              </div>
              <HubChatWelcome
                v-else-if="embedded"
                @pick="applySuggestion"
              />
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
                ref="messageListRef"
                :messages="convMessages"
                :timestamps="!!threadFamiliar"
                @select-choice="submitChoice"
                @select-binary-choice="submitBinaryChoice"
                @approve-plan="approvePlan"
                @reject-plan="rejectPlan"
                @open-plan-markdown="openPlanInMarkdown"
                @retry="retryReported"
                @backfill="onTranscriptBackfill"
              />
            </template>
          </UChatMessages>
          <!-- A stuck job ends with its ways out (WS37-13, U17). -->
          <SquadJobStuck
            v-if="jobChat?.current.value && jobChat.job.value?.state === 'stuck'"
            :job="jobChat.job.value"
            :familiar="jobChat.familiar.value"
          />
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
        <UButton
          v-if="showJumpToLatest"
          icon="i-lucide-arrow-down"
          color="neutral"
          variant="outline"
          aria-label="Jump to latest"
          class="absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 rounded-full bg-default shadow-sm"
          @click="followThread({ smooth: true })"
        />
        <ContextCardStrip
          :conversation-id="effectiveConvId"
          @action="onContextCardAction"
        />
        <ChatUsageHUD :conversation-id="effectiveConvId" />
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
            v-if="mentionMenu.isOpen.value"
            class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
          >
            <div class="py-1">
              <button
                v-for="(item, idx) in mentionMenu.filtered.value"
                :key="item.kind === 'file' ? item.path : `familiar:${item.familiar.id}`"
                :ref="
                  (el) => {
                    if (idx === mentionMenu.selectedIndex.value)
                      scrollItemIntoView(el as HTMLElement)
                  }
                "
                class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
                :class="
                  idx === mentionMenu.selectedIndex.value
                    ? 'bg-elevated text-highlighted'
                    : 'text-default hover:bg-elevated/50'
                "
                @mousedown.prevent="mentionMenu.select(idx)"
                @mouseenter="mentionMenu.selectedIndex.value = idx"
              >
                <template v-if="item.kind === 'familiar'">
                  <FamiliarAvatar
                    :look="squadLook(item.familiar)"
                    expression="idle"
                    :size="16"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-baseline gap-2">
                      <span class="font-medium">{{ item.familiar.name }}</span>
                      <span class="text-xs text-muted/60 truncate">{{
                        item.familiar.outcome
                      }}</span>
                    </div>
                  </div>
                </template>
                <template v-else>
                  <UIcon
                    name="i-lucide-file"
                    class="size-4 shrink-0 text-muted"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-baseline gap-2">
                      <span class="font-medium">{{ fileDisplayName(item.path) }}</span>
                      <span class="text-xs text-muted/60 truncate">{{
                        fileDisplayDir(item.path)
                      }}</span>
                    </div>
                  </div>
                </template>
              </button>
              <div
                v-if="mentionMenu.filtered.value.length === 0"
                class="px-3 py-4 text-center text-sm text-muted"
              >
                {{
                  input.trimStart().startsWith('!')
                    ? 'No Familiar by that name'
                    : 'No matching files'
                }}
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
          v-if="convReadOnly"
          color="warning"
          variant="subtle"
          icon="i-lucide-lock"
          title="This chat is read-only"
          description="Its project is no longer open in this window. Reopen that project to continue here, or start a new chat."
          class="mb-2"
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
          :disabled="chatStore.isReplayingHistory || convReadOnly"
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
                  :disabled="chatStore.isReplayingHistory || convReadOnly"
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
                    convReadOnly ||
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
              :streaming="convIsStreaming"
              :conversation-id="composerKey"
              :show-history="showSidebar"
              @agent-change="onAgentChange"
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
import { scrollEdgeFadeMask } from '@renderer/composables/useScrollFade'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { useContextCardsStore, type ImageSerializeOpts } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig, usesStreamSession } from '@renderer/composables/useAgentConfig'
import {
  endStreamSession,
  useChatSend,
  waitForParserEvent
} from '@renderer/composables/useChatSend'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { squadLook } from '@renderer/composables/useSquadCard'
import SquadThreadHeader from '@renderer/components/chat/squad/SquadThreadHeader.vue'
import SquadJobHeader from '@renderer/components/chat/squad/SquadJobHeader.vue'
import SquadJobStuck from '@renderer/components/chat/squad/SquadJobStuck.vue'
import { provideSquadJobChat } from '@renderer/composables/useSquadJobChat'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { atHub } from '@renderer/composables/hubState'
import { usePromptHistory } from '@renderer/composables/usePromptHistory'
import { useChatTypeaheads } from '@renderer/composables/useChatTypeaheads'
import { useFileDrop } from '@renderer/composables/useFileDrop'
import { useSpeechToText } from '@renderer/composables/useSpeechToText'
import { useAppStore } from '@renderer/stores/app'
import { useProjectGitStore } from '@renderer/stores/projectGit'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import { confirmLeaveChat } from '@renderer/composables/useLeaveChatGate'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useProsePanel } from '@renderer/composables/useProsePanel'
import { useLayoutStore, workspaceMode, dockviewApi } from '@renderer/stores/layout'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import ChatMessageList from '@renderer/components/chat/ChatMessageList.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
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
import HubChatWelcome from '@renderer/components/hub/HubChatWelcome.vue'
import type { AgentConfig, ChatMessage, ChatMessagePart } from '../../../types'
import type { ContextCard } from '@shared/contextCards'
import { isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { dataUriToImageBlock, type AgentImageBlock } from '@shared/agentImages'
import { imageCardToPart } from '@renderer/utils/imageScale'
import { kanbanContextCardToPart } from '@renderer/utils/kanbanContextCard'
import { contextCardToPart } from '@renderer/utils/contextCardDisplay'
import { perfSpanUntilPaint } from '@renderer/utils/perfMarks'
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
// When embedded (the Hub's chat), render a streamlined chrome.
const { embedded, popover = false } = useChatEmbed()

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
  // A popover's narrow column keeps the density's gaps but not its side air.
  const pad = (wide: string): string => (popover ? 'px-4 pt-4' : wide)
  switch (densityMode.value) {
    case 'spacious':
      // Wider gap between messages; intra-message air lives in MessageParts CSS.
      return `${pad('px-8 pt-12')} gap-6 chat-density-spacious`
    case 'compact':
    case 'quiet':
      return `${pad('px-6 pt-4')} gap-1 chat-density-compact`
    default:
      return `${pad('px-8 pt-8')} gap-2 chat-density-default`
  }
})

const showSidebar = computed(() => !!props.showSidebar)

// A panel-hosted Chat binds to its own conversation. The Hub's embedded chat
// (conversationId null) uses the draft / focus path, reading the Hub's focus
// directly so it keeps its thread while it fades out on the way into a space.
const effectiveConvId = computed(
  () =>
    props.conversationId ??
    (embedded ? chatStore.hubConversationId : chatStore.currentConversationId)
)

/** The squad job this chat is, if it is one (WS37-13): its header, brief and stuck ending. */
const jobChat = provideSquadJobChat(effectiveConvId)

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
  effectiveConvId.value ? (chatStore.summaryOf(effectiveConvId.value) ?? null) : null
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

// The Hub chat's empty state fills the thread so it can sit against the composer.
const showHubWelcome = computed(
  () => embedded && convMessages.value.length === 0 && !convIsHydrating.value
)

// A Hub starter (WS35-26) fills the composer; the user can edit before sending.
function applySuggestion(prompt: string): void {
  input.value = prompt
}

const scrollContainerRef = ref<HTMLDivElement | null>(null)
const scrollContentRef = ref<HTMLDivElement | null>(null)
const messageListRef = ref<InstanceType<typeof ChatMessageList> | null>(null)
const { agents } = useAgentConfig()
const { sendMessage, drainQueue } = useChatSend()
const squadThreads = useSquadThreads()
const { resolve: resolveShortcut } = useShortcuts()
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
const retryPayload = ref<{ content: string; displayContent: string } | null>(null)
const sidebarWidth = ref(256)

const convPinnedCards = computed(() => contextCardsStore.pinnedCardsFor(effectiveConvId.value))
const convCardCount = computed(() => convPinnedCards.value.length)

/** Empty composer is enough when pins carry the prompt (WS10-5). */
const canSubmitWithoutText = computed(() => convCardCount.value > 0)
const convReadOnly = computed(() => chatStore.isReadOnlyFor(effectiveConvId.value))
const canSubmit = computed(
  () =>
    !chatStore.isReplayingHistory &&
    !convReadOnly.value &&
    !projectGit.isolationBlocked &&
    (!!input.value.trim() || canSubmitWithoutText.value)
)
const promptPlaceholder = computed(() => {
  if (convReadOnly.value) return 'This chat is read-only (project closed)...'
  if (chatStore.isReplayingHistory) return 'Reconstructing conversation history...'
  if (threadFamiliar.value && !convIsStreaming.value) {
    const other = mentionFamiliars.value.find((f) => f.id !== threadFamiliar.value?.id)
    return `Message ${threadFamiliar.value.name}…${other ? `  (!${other.id} to ask ${other.name})` : ''}`
  }
  // Typing into a running job steers it (U15): it lands at the turn's end.
  if (jobChat.value?.running.value) {
    return `Steer ${jobChat.value.name.value}… it reads this at its next step`
  }
  if (convIsStreaming.value) return 'Type to queue a message for the next turn...'
  if (convCardCount.value > 0 && !input.value.trim()) {
    return 'Pinned — press Send, or type to add to the prompt...'
  }
  return mentionFamiliars.value.length
    ? 'Type a message, / for commands, @ for files, ! for a Familiar...'
    : 'Type a message, / for commands, @ for files...'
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

/** The Familiar whose thread this is, or null for any other chat (WS37-8). */
const threadFamiliar = computed(() => {
  const id = squadThreads.familiarOfThread(effectiveConvId.value)
  return id ? (squadThreads.entry(id) ?? null) : null
})

/** Familiars `!name` can address: the switched-on ones, in a Hub chat (WS37-8). */
const mentionFamiliars = computed(() => {
  const id = effectiveConvId.value
  const hub = id ? chatStore.inHub(id) : atHub.value
  return hub ? squadThreads.roster.value.filter((f) => f.on) : []
})

const {
  slashMenu,
  mentionMenu,
  resolveDisplayContent,
  commandIcon,
  fileDisplayName,
  fileDisplayDir,
  onTypeaheadKeydown
} = useChatTypeaheads({ input, projectFiles, familiars: mentionFamiliars })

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
  } catch (err) {
    console.warn('[chat] could not list project files for mentions', err)
    projectFiles.value = []
  }
}

// ── Prompt keydown handling ─────────────────────────────────────────────

/**
 * WS10-5: UChatPrompt silently no-ops submit when the textarea is empty.
 * Pin-only sends bypass that guard via the type=button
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
//
// Only the user unsticks the thread. Layout shifts fire scroll events too:
// scroll anchoring, `content-visibility` placeholders (chat-markdown.css)
// resolving to real heights, Shiki cards growing. Judging stickiness by
// distance alone let those strand the view mid-thread. So leaving the bottom
// counts only when the thread moves up right after wheel, touch, key or
// pointer input on it. Returning within the threshold re-sticks it however it
// got there.
//
// Following glides rather than snaps (`glideToBottom`): an eased approach
// that each frame re-reads the bottom, so a stream that keeps growing is
// chased smoothly. Opening a chat and panel resizes still jump instantly.
const STICKY_THRESHOLD = 200
/** Distance from the bottom at which the jump-to-latest button shows. */
const JUMP_THRESHOLD = 100
/** How long after an input event a scroll still counts as the user's. */
const USER_SCROLL_WINDOW_MS = 300
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
let stickToBottom = true
let pinFrame: number | null = null
let contentObserver: ResizeObserver | null = null
let userInputAt = 0
let pointerHeld = false
let lastScrollTop = 0
let glideFrame: number | null = null
let glideAt = 0
/** Glide time constant: about 95% of the way there after 3×. */
const GLIDE_TAU_MS = 90
/** A gap longer than this many viewports jumps most of the way first. */
const GLIDE_MAX_VIEWPORTS = 1.5
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const showJumpToLatest = ref(false)
/** Thread has content past its top / bottom edge, so that edge fades instead of cutting hard. */
const scrolledFromTop = ref(false)
const scrolledFromBottom = ref(false)

function noteUserInput(): void {
  userInputAt = performance.now()
}

function onScrollKeydown(e: KeyboardEvent): void {
  if (SCROLL_KEYS.has(e.key)) noteUserInput()
}

function onPointerDown(): void {
  pointerHeld = true
}

function onPointerUp(): void {
  pointerHeld = false
}

function distanceFromBottom(el: HTMLElement): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight
}

function onScroll(): void {
  const el = scrollContainerRef.value
  if (!el) return
  const distance = distanceFromBottom(el)
  // Only upward movement can be the user leaving: a glide only ever moves
  // down, so one that starts right after a wheel to the bottom can't unstick.
  const movedUp = el.scrollTop < lastScrollTop
  lastScrollTop = el.scrollTop
  scrolledFromTop.value = el.scrollTop > 0
  scrolledFromBottom.value = distance > 4
  if (distance <= STICKY_THRESHOLD) stickToBottom = true
  else if (movedUp && (pointerHeld || performance.now() - userInputAt < USER_SCROLL_WINDOW_MS)) {
    stickToBottom = false
    stopGlide()
  }
  showJumpToLatest.value = !stickToBottom && distance > JUMP_THRESHOLD
}

function scrollToBottom(): void {
  const el = scrollContainerRef.value
  if (!el) return
  stopGlide()
  el.scrollTop = el.scrollHeight
}

function stopGlide(): void {
  if (glideFrame !== null) cancelAnimationFrame(glideFrame)
  glideFrame = null
}

/**
 * Ease toward the bottom, re-reading it every frame so growth mid-glide is
 * chased rather than overshot. Stops when the user unsticks the thread.
 */
function glideToBottom(): void {
  const el = scrollContainerRef.value
  if (!el) return
  if (reducedMotion.matches) {
    scrollToBottom()
    return
  }
  // A long way up: skip to a viewport-and-a-half short, then glide that.
  const maxGap = el.clientHeight * GLIDE_MAX_VIEWPORTS
  if (distanceFromBottom(el) > maxGap) el.scrollTop = el.scrollHeight - el.clientHeight - maxGap
  if (glideFrame !== null) return
  glideAt = performance.now()
  const step = (now: number): void => {
    const target = scrollContainerRef.value
    if (!target || !stickToBottom) {
      glideFrame = null
      return
    }
    const gap = distanceFromBottom(target)
    if (gap < 1) {
      glideFrame = null
      return
    }
    const ease = 1 - Math.exp(-(now - glideAt) / GLIDE_TAU_MS)
    glideAt = now
    target.scrollTop += Math.max(1, gap * ease)
    glideFrame = requestAnimationFrame(step)
  }
  glideFrame = requestAnimationFrame(step)
}

/** Stick to the bottom and go there: opening a chat, sending, the jump button. */
function followThread({ smooth = false } = {}): void {
  stickToBottom = true
  showJumpToLatest.value = false
  if (smooth) glideToBottom()
  else {
    scrollToBottom()
    pinToBottom()
  }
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
 * Older messages were mounted above the visible ones (WS25-21). Chromium does
 * not anchor a scroller sitting at offset 0, so a short first tail would slide
 * down as they land; jumping back before paint keeps the bottom still.
 */
function onTranscriptBackfill(): void {
  if (stickToBottom) scrollToBottom()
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
    glideToBottom()
  })
}

/**
 * ResizeObserver callback. The thread growing (streaming, an expanded tool
 * card's body landing at once) glides down to follow it. The scroller itself
 * resizing (a dockview tab re-shown, a panel or the composer resized) jumps,
 * since there is no motion there worth showing.
 */
function onThreadResize(entries: ResizeObserverEntry[]): void {
  const el = scrollContainerRef.value
  if (!el) return
  if (!stickToBottom) {
    showJumpToLatest.value = distanceFromBottom(el) > JUMP_THRESHOLD
    return
  }
  if (entries.some((e) => e.target === el)) scrollToBottom()
  else glideToBottom()
}

onMounted(() => {
  const scroller = scrollContainerRef.value
  if (scroller) {
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('wheel', noteUserInput, { passive: true })
    scroller.addEventListener('touchmove', noteUserInput, { passive: true })
    scroller.addEventListener('keydown', onScrollKeydown)
    scroller.addEventListener('pointerdown', onPointerDown)
  }
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  nextTick(scrollToBottom)
  contentObserver = new ResizeObserver(onThreadResize)
  // The thread growing (streaming, late-sizing cards) and the scroller itself
  // resizing: a dockview tab re-shown or a panel resized keeps its bottom.
  if (scrollContentRef.value) contentObserver.observe(scrollContentRef.value)
  if (scroller) contentObserver.observe(scroller)
  loadProjectFiles()
  unregisterDictation = dictation.registerSink(insertTranscript)
  if (props.conversationId) {
    void chatStore.hydrateConversation(props.conversationId)
  }
})

onUnmounted(() => {
  const scroller = scrollContainerRef.value
  if (scroller) {
    scroller.removeEventListener('scroll', onScroll)
    scroller.removeEventListener('wheel', noteUserInput)
    scroller.removeEventListener('touchmove', noteUserInput)
    scroller.removeEventListener('keydown', onScrollKeydown)
    scroller.removeEventListener('pointerdown', onPointerDown)
  }
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
  contentObserver?.disconnect()
  contentObserver = null
  if (pinFrame !== null) cancelAnimationFrame(pinFrame)
  stopGlide()
  unregisterDictation?.()
})

watch(
  () => appStore.currentProject?.path,
  () => loadProjectFiles()
)

watch(() => chatStore.scrollGeneration, pinToBottom)

// A chat opens at its latest message. Panels bound to one conversation remount
// on a switch, but the welcome embed follows the store's focused chat in
// place, and a cold hydrate fills an empty thread after mount; either way the
// previous scroll state must not decide where the new thread lands.
watch(effectiveConvId, () => nextTick(() => followThread()))
watch(
  () => convMessages.value.length > 0,
  (hasMessages) => {
    if (hasMessages) nextTick(() => followThread())
  }
)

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
  messageListRef.value?.ensureMounted(messageId)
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

  // Non-stream retry path. Acts on this panel's conversation, which need not be
  // the focused one (a toast's Retry is clicked outside the panel). A saved
  // turn is deleted from SQLite too; a null id is the welcome draft, no rows.
  const { userMsg } = chatStore.removeLastTurn(convId)
  if (!userMsg) return
  input.value = userMsg.displayContent ?? userMsg.content
  if (userMsg.displayContent && userMsg.displayContent !== userMsg.content) {
    retryPayload.value = { content: userMsg.content, displayContent: userMsg.displayContent }
  }
  await onSubmit()
}

// ── D2: Stream-session retry with kill → respawn → replay ─────────────

async function retryStreamSession(agent: AgentConfig, convId: string): Promise<void> {
  if (chatStore.isReadOnlyFor(convId)) {
    notifyError({
      title: 'Chat is read-only',
      description:
        'This conversation belongs to a closed project. Reopen that project or start a new chat here.'
    })
    return
  }
  const terminalId = `stream:${convId}`

  // 1. Kill existing process and drain its terminal events.
  if (await window.api.claudeStreamIsAlive(convId)) await endStreamSession(convId)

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
    // The turn is already gone from the thread: keep the prompt to send again.
    restorePromptToInput()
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
      notifyError({
        title: 'Replay failed',
        error: err,
        description:
          err instanceof Error ? undefined : 'Could not reconstruct conversation history.'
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
  chatStore.addMessageTo(convId, newUserMsg)
  const persisted = await chatStore.persistMessage(convId, newUserMsg).catch((err: unknown) => {
    chatStore.reportPersistFailure('saving retry message')(err)
    return false
  })
  if (persisted === false) {
    restorePromptToInput()
    return
  }

  chatStore.startAgentMessage(terminalId, agent.label, agent.icon, agent.model ?? '')
  const sent = await window.api.claudeStreamSendUser(convId, retryContent)
  if (!sent) {
    chatStore.completeAgentMessage(terminalId, true, 'error')
    restorePromptToInput()
    notifyError({
      title: 'Retry failed',
      description: 'Session died before the message could be sent. Send the message again.'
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
  const opening = viaZone
    ? layoutStore.replaceChatZoneConversation(conversationId)
    : chatStore.switchConversation(conversationId)
  opening.catch((err: unknown) => {
    notifyError({ title: "Couldn't open that chat", error: err })
  })
}

async function onNewChat(): Promise<void> {
  if (!props.conversationId) {
    chatStore.startNewChat()
    return
  }
  try {
    await openNewChat()
  } catch (err) {
    notifyError({ title: "Couldn't start a new chat", error: err })
  }
}

async function openNewChat(): Promise<void> {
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
  // A running job's stop is the job's (WS37-13): it ends stuck, not "done" with
  // half the work, so the card isn't sent to review.
  const job = jobChat.value
  if (job?.running.value) {
    job.stop().catch((err) => notifyError({ title: "Couldn't stop the job", error: err }))
    return
  }
  // The store hands the prompt back to an empty composer (never over text the
  // user is already typing) and marks the cancelled or stopped turn.
  chatStore.stopCurrentTurn(effectiveConvId.value ?? undefined, { reason: 'user' })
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

/** /clear and the composer's Clear. Reports its own failure and never rejects. */
async function clearChatThread(): Promise<void> {
  try {
    await detachToFreshChat()
  } catch (err) {
    notifyError({ title: "Couldn't clear the chat", error: err })
  }
}

async function detachToFreshChat(): Promise<void> {
  const oldId = effectiveConvId.value
  // Clear detaches to a fresh conversation and the worktree stays with the old
  // one, so unapplied changes get the leave prompt first (WS24-13).
  if (!(await confirmLeaveChat(oldId))) return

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

  // The welcome-screen chat is not a bound panel (no `conversationId` prop), so
  // there is nothing to swap: return to the blank draft like onNewChat does.
  if (!props.conversationId) {
    chatStore.startNewChat()
    return
  }

  const newId = await chatStore.createConversation()
  const agent = composerAgent.value
  if (agent) chatStore.setComposerAgent(newId, agent)
  chatStore.setComposerEffort(newId, composerEffort.value)
  chatStore.setFafoFor(newId, composerFafo.value)

  chatStore.setCurrentConversation(newId)
  await layoutStore.swapConversationPanel(oldId, newId)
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
 * Everything context-dependent — pinned cards, a retry payload — is baked in HERE, at the moment the user hit Enter.
 * That matters for queued messages: what the agent eventually receives is what
 * was on screen when it was typed, not whatever the context tray holds by the
 * time the queue drains. Consumes the composer (input, cards).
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
    serializeOpts = {
      imageMode: 'file',
      imagePaths: await contextCardsStore.imagePathsFor(effectiveConvId.value)
    }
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
  const basePrompt = retry ? retry.content : typedText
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
    imageBlocks,
    parts: transcriptParts.length ? transcriptParts : undefined,
    queuedAt: new Date().toISOString()
  }
}

/** Retry the last turn from a message's Retry or the error toast's, reporting a failed retry. */
function retryReported(): void {
  retryLastMessage().catch((retryErr) => notifyError({ title: 'Retry failed', error: retryErr }))
}

/**
 * Send a message typed in this composer right now. Fresh Mode lives here
 * because it is a composer concern: on the welcome chat it starts a new chat,
 * and in a bound panel it forks a new conversation and swaps the panel onto it.
 * A queued message never comes through here — it belongs to the thread it was
 * typed in (see `useChatSend().drainQueue`).
 */
async function dispatchNow(queued: QueuedChatMessage): Promise<void> {
  if (composerFresh.value && !props.conversationId && chatStore.currentConversationId) {
    chatStore.startNewChat()
  }

  let target: string | null = effectiveConvId.value
  let forkFrom: string | null = null
  if (
    composerFresh.value &&
    props.conversationId &&
    chatStore.getMessagesFor(props.conversationId).length > 0
  ) {
    let newId: string
    try {
      newId = await chatStore.createConversation()
    } catch (err) {
      // Nothing was sent: put the typed text back so the user can send it again.
      if (!input.value.trim()) input.value = queued.text
      notifyError({ title: "Couldn't start a new chat for your message", error: err })
      return
    }
    const agent = composerAgent.value
    if (agent) chatStore.setComposerAgent(newId, agent)
    chatStore.setComposerEffort(newId, composerEffort.value)
    chatStore.setFafoFor(newId, composerFafo.value)
    chatStore.setFreshFor(newId, true)
    forkFrom = props.conversationId
    target = newId
  }

  await sendMessage(target, queued, {
    onRetry: retryReported,
    onConversation: async (convId) => {
      if (!forkFrom) return
      chatStore.setCurrentConversation(convId)
      await layoutStore.swapConversationPanel(forkFrom, convId)
    }
  })
}

// One click on Submit calls `onSubmit` twice: `UChatPromptSubmit` renders
// `type="submit"` whatever it is passed, so the form's own submit follows the
// click handler. (The click handler has to stay: the form does not submit an
// empty prompt, and a pin-only send has one.) The second call used to find the
// text still in the box whenever composing waited on IPC for a pinned image,
// and queued a copy of the message being sent.
let composing = false

async function onSubmit(): Promise<void> {
  if (composing || chatStore.isReplayingHistory || !canSubmit.value) return

  const text = input.value.trim()

  if (text === '/clear') {
    void clearChatThread()
    input.value = ''
    return
  }

  // Empty typed text is allowed when pins carry the prompt.
  composing = true
  let queued: QueuedChatMessage
  try {
    queued = await composeQueued(text)
  } catch (err) {
    notifyError({
      title: "Couldn't prepare your message",
      error: err,
      description: `${errorMessage(err)}. Your text is still in the composer: send it again.`
    })
    return
  } finally {
    composing = false
  }
  followThread({ smooth: true })

  // A Familiar's thread with a running job steers that job, and `!name …` in a
  // Hub chat goes to that Familiar (WS37-8): neither runs this chat's turn.
  const convKey = effectiveConvId.value
  try {
    if (await squadThreads.intercept(convKey, queued)) return
  } catch (err) {
    notifyError({ title: "Couldn't send it to the squad", error: err })
    return
  }

  // The composer never disables (WS10-4). A submit that lands mid-turn joins the
  // queue instead of being rejected, and drains when the turn ends. So does one
  // that lands while a queued message is mid-dispatch: holding the claim for an
  // immediate send keeps it from racing the drain or jumping the queue.
  // The welcome draft has no queue to race, and its state (claim included)
  // moves into the conversation `ensureConversation` creates, so it never claims.
  if (!convKey) {
    await dispatchNow(queued)
    return
  }
  if (convIsStreaming.value || !chatStore.beginQueueDispatch(convKey)) {
    chatStore.enqueueMessage(convKey, queued)
    return
  }
  try {
    await dispatchNow(queued)
  } finally {
    chatStore.endQueueDispatch(convKey)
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
        endCommands: false,
        reason: 'push'
      })
      // Let the interrupt settle so the kickoff below sees a turn-free session
      // rather than racing the streaming flags it is about to clear.
      await nextTick()
    }

    await sendMessage(effectiveConvId.value, target, { onRetry: retryReported })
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

// Draining on turn completion is app-wide (`useQueueDrain` in App.vue), so a
// chat's queue sends even while no panel shows it. Resume forces one send here
// because it also outranks the auto-send preference.
function resumeQueue(): void {
  const convId = effectiveConvId.value
  if (!convId) return
  chatStore.setQueuePaused(convId, false)
  drainQueue(convId, { force: true }).catch((err) =>
    notifyError({ title: 'Could not send the queued message', error: err })
  )
}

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
</script>
