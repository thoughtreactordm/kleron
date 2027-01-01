<template>
  <!--
    Bubble-phase (not capture) so anything inside the panel that owns Escape —
    typeahead menus, popovers, dialogs — handles it first and this never fires.
  -->
  <div
    class="relative flex h-full min-h-0 overflow-hidden"
    @keydown="onPanelKeydown"
  >
    <!-- Overlay ChatSidebar, scoped here instead of USlideover so it never locks document.body
         across Dockview panels or fights portalled useOverlay() group modals and UContextMenu /
         ChatGroupIconPicker. No horizontal reflow of the thread or composer. -->
    <Transition
      enter-active-class="transition-opacity duration-150 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-opacity duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="isSidebarVisible"
        data-chat-sidebar-backdrop
        aria-hidden="true"
        class="absolute inset-0 z-20 bg-default/40"
        @click="chatStore.setSidebarOpen(false)"
      />
    </Transition>
    <Transition
      enter-active-class="transition-[transform,opacity] duration-200 ease-out"
      enter-from-class="-translate-x-full opacity-0"
      enter-to-class="translate-x-0 opacity-100"
      leave-active-class="transition-[transform,opacity] duration-150 ease-in"
      leave-from-class="translate-x-0 opacity-100"
      leave-to-class="-translate-x-full opacity-0"
    >
      <div
        v-if="isSidebarVisible"
        ref="sidebarDrawerRef"
        role="dialog"
        aria-modal="true"
        aria-label="Conversations"
        data-chat-sidebar-drawer
        class="fx-overlay absolute inset-y-0 start-0 z-30 w-72 max-w-[85%] bg-default/95 backdrop-blur-md border-e border-default shadow-xl"
        @keydown="onSidebarDrawerKeydown"
      >
        <ChatSidebar
          @select="onConversationSelect"
          @new-chat="onNewChat"
        />
      </div>
    </Transition>

    <div
      class="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden relative"
      @dragenter="onFileDragEnter"
      @dragover="onFileDragOver"
      @dragleave="onFileDragLeave"
      @drop="onFileDrop"
    >
      <!-- Full-height stationary feathered scrim behind active Hub threads: spans continuously
           behind MissionTopBar, scrolling messages, and the composer with zero horizontal seams. -->
      <div
        v-if="embedded && !popover && !showHubWelcome"
        class="hub-reading-scrim pointer-events-none absolute inset-y-0 left-1/2 z-0 w-full max-w-5xl -translate-x-1/2"
        data-hub-reading-scrim
        aria-hidden="true"
      />
      <!-- Turn boundaries for screen readers: says when a reply starts and ends. -->
      <span
        class="sr-only"
        role="status"
        >{{ turnAnnouncement }}</span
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
            name="i-tabler-file-plus"
            class="size-8 text-primary"
          />
          <span class="type-item-title text-primary select-none">Drop to add context</span>
        </div>
      </div>

      <!-- Shared Composer (rendered inline in the centered Calm Pulse empty state, or docked at
           the bottom of active threads / in-space chats so composer logic stays DRY). -->
      <DefineComposer v-slot="{ inline }">
        <div class="relative w-full">
          <ContextCardStrip
            :conversation-id="effectiveConvId"
            :hide-empty-hint="inline || popover"
            @action="onContextCardAction"
          />
          <ChatUsageHUD :conversation-id="effectiveConvId" />
          <div
            v-if="currentSessionStatus === 'timed-out'"
            class="mb-2 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            <UIcon
              name="i-tabler-clock"
              class="size-3.5 shrink-0"
            />
            <span
              >Session timed out — send a message to resume with
              <code class="font-mono">--resume</code></span
            >
          </div>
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
              class="fx-overlay absolute bottom-full inset-x-0 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-30"
            >
              <div class="py-1">
                <button
                  v-for="(cmd, idx) in slashMenu.filtered.value"
                  :key="`${cmd.source ?? 'native'}:${cmd.name}`"
                  :ref="
                    (el) => {
                      if (idx === slashMenu.selectedIndex.value)
                        scrollItemIntoView(el as HTMLElement)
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
                  @focus="slashMenu.selectedIndex.value = idx"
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
                        class="text-xs text-dimmed"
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
              class="fx-overlay absolute bottom-full inset-x-0 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-30"
            >
              <div class="py-1">
                <button
                  v-for="(item, idx) in mentionMenu.filtered.value"
                  :key="mentionItemKey(item)"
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
                  @focus="mentionMenu.selectedIndex.value = idx"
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
                        <span class="text-xs text-dimmed truncate">{{
                          item.familiar.outcome
                        }}</span>
                      </div>
                    </div>
                    <UBadge
                      label="Familiar"
                      color="neutral"
                      variant="subtle"
                      size="xs"
                      class="shrink-0"
                    />
                  </template>
                  <template v-else-if="item.kind === 'hub-file'">
                    <UIcon
                      name="i-tabler-file"
                      class="size-4 shrink-0 text-muted"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-2">
                        <span class="font-medium">{{ item.name }}</span>
                        <span class="text-xs text-dimmed truncate"
                          >Hub file · {{ item.relPath }}</span
                        >
                      </div>
                    </div>
                  </template>
                  <template v-else-if="item.kind === 'hub-wiki'">
                    <UIcon
                      name="i-tabler-book"
                      class="size-4 shrink-0 text-muted"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-2">
                        <span class="font-medium">{{ item.title || item.name }}</span>
                        <span class="text-xs text-dimmed truncate">Hub note</span>
                      </div>
                    </div>
                  </template>
                  <template v-else-if="item.kind === 'hub-artifact'">
                    <UIcon
                      name="i-tabler-category"
                      class="size-4 shrink-0 text-muted"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-2">
                        <span class="font-medium">{{ item.title || item.id }}</span>
                        <span class="text-xs text-dimmed truncate"
                          >Hub artifact · {{ item.artifactType }}</span
                        >
                      </div>
                    </div>
                  </template>
                  <template v-else>
                    <UIcon
                      name="i-tabler-file"
                      class="size-4 shrink-0 text-muted"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-2">
                        <span class="font-medium">{{ fileDisplayName(item.path) }}</span>
                        <span class="text-xs text-dimmed truncate">{{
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
                      : isHubChat
                        ? 'No matching Familiars or Hub items'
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
            @lost="addToDraft"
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
            icon="i-tabler-lock"
            title="This chat is read-only"
            description="Its project is no longer open in this window. Reopen that project to continue here, or start a new chat."
            class="mb-2"
          />

          <UAlert
            v-if="projectGit.isolationBlocked"
            color="warning"
            variant="subtle"
            icon="i-tabler-git-branch"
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

          <MidChatNeedsBar
            v-if="embedded && !popover && !inline"
            :exclude-conversation-id="effectiveConvId"
            :exclude-conversation-ids="missionChildChatIds"
          />

          <UChatPrompt
            ref="promptRef"
            v-model="input"
            :maxrows="popover ? 5 : COMPOSER_MAX_ROWS"
            :rows="composerAutoresize ? 1 : popover ? 5 : COMPOSER_MAX_ROWS"
            :autoresize="composerAutoresize"
            :placeholder="promptPlaceholder"
            aria-label="Message"
            variant="subtle"
            :ui="composerPromptUi"
            class="w-full"
            :class="!embedded && isMissionDraftActive && 'border-primary/45'"
            :disabled="convReadOnly"
            @submit="onSubmit()"
            @keydown="onPromptKeydown"
          >
            <template
              v-if="isMissionDraftActive || selectedFamiliar"
              #header
            >
              <div
                v-if="isMissionDraftActive"
                data-mission-composer-chip
                class="flex flex-wrap items-center gap-2"
              >
                <span
                  class="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary"
                >
                  <UIcon
                    name="i-tabler-target-arrow"
                    class="size-3.5 shrink-0"
                  />
                  <span>Mission</span>
                  <button
                    type="button"
                    aria-label="Cancel Mission mode"
                    data-mission-cancel-mode
                    class="ms-0.5 inline-flex size-4 items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
                    @click="missionsStore.cancelMissionDraftMode()"
                  >
                    <UIcon
                      name="i-tabler-x"
                      class="size-3"
                    />
                  </button>
                </span>
                <span class="text-xs text-muted"> Nothing starts until you approve the plan. </span>
              </div>
              <div
                v-else-if="selectedFamiliar"
                data-familiar-composer-chip
                class="flex flex-wrap items-center gap-2"
              >
                <span
                  class="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary"
                >
                  <FamiliarAvatar
                    :look="squadLook(selectedFamiliar)"
                    expression="idle"
                    :size="14"
                  />
                  <span>To {{ selectedFamiliar.name }}</span>
                  <button
                    type="button"
                    :aria-label="`Clear target Familiar ${selectedFamiliar.name}`"
                    data-familiar-clear-target
                    class="ms-0.5 inline-flex size-4 items-center justify-center rounded-full hover:bg-primary/15 cursor-pointer"
                    @click="selectedFamiliarId = null"
                  >
                    <UIcon
                      name="i-tabler-x"
                      class="size-3"
                    />
                  </button>
                </span>
                <span class="text-xs text-muted truncate">{{ selectedFamiliar.outcome }}</span>
              </div>
            </template>
            <template #footer>
              <div class="flex w-full flex-col gap-1.5">
                <div
                  v-if="pendingHandoff"
                  class="flex items-center justify-between gap-2 border-b border-default/60 pb-1"
                >
                  <UTooltip :text="pendingHandoff.tooltip">
                    <UButton
                      icon="i-tabler-arrows-exchange"
                      :label="pendingHandoff.chipLabel"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      class="text-muted"
                      @click="openHandoffPreview"
                    />
                  </UTooltip>
                </div>
                <AgentSelectorBar
                  :streaming="convIsStreaming"
                  :conversation-id="composerKey"
                  @agent-change="onAgentChange"
                  @clear-chat="clearChatThread"
                >
                  <template #leading>
                    <AttachPicker
                      :conversation-id="effectiveConvId"
                      :is-hub="isHubChat"
                      :disabled="convReadOnly"
                      @browse="openFilePicker"
                    />
                  </template>
                  <template
                    v-if="showHubFamiliarSelector"
                    #after-agent
                  >
                    <HubFamiliarSelector
                      v-model="selectedFamiliarId"
                      :familiars="mentionFamiliars"
                      :disabled="convReadOnly"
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
                          convReadOnly ||
                          convIsStreaming ||
                          dictation.state.status === 'transcribing' ||
                          dictation.state.status === 'installing'
                        "
                        size="sm"
                        :aria-label="micTitle"
                        @click="dictation.toggle()"
                      />
                    </UTooltip>
                    <UTooltip
                      v-if="convIsStreaming"
                      text="Stop generation"
                    >
                      <UButton
                        icon="i-tabler-square"
                        color="error"
                        variant="ghost"
                        size="sm"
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
                        :icon="convIsStreaming ? 'i-tabler-playlist-add' : undefined"
                        :color="convIsStreaming ? 'neutral' : 'primary'"
                        :variant="convIsStreaming ? 'soft' : 'solid'"
                        :aria-label="submitTooltip"
                        :disabled="!canSubmit"
                        @click="onSubmit()"
                      />
                    </UTooltip>
                  </template>
                </AgentSelectorBar>
              </div>
            </template>
          </UChatPrompt>
        </div>
      </DefineComposer>

      <!-- Shared Chats trigger (integrated into chat headers when present, or floating over the top fade) -->
      <DefineSidebarTrigger v-slot="{ integrated }">
        <UChip
          :show="sidebarChipShow"
          :color="sidebarNeedsInputCount > 0 ? 'warning' : 'primary'"
          :text="sidebarChipText"
          size="3xl"
          position="top-right"
          :ui="{
            base:
              sidebarNeedsInputCount === 0 && sidebarRunningCount > 0
                ? 'animate-pulse tabular-nums'
                : 'tabular-nums'
          }"
        >
          <IconButton
            icon="i-tabler-messages"
            :label="sidebarTriggerLabel"
            :variant="integrated ? 'ghost' : 'outline'"
            color="neutral"
            size="sm"
            data-chat-sidebar-trigger
            :class="integrated ? '' : 'bg-default/85 backdrop-blur-sm shadow-sm hover:bg-elevated'"
            @click="chatStore.toggleSidebar()"
          />
        </UChip>
      </DefineSidebarTrigger>

      <!-- Pinned hairline Mission top bar for active Hub Mission threads and pending drafts. -->
      <Transition
        enter-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 -translate-y-1.5"
        leave-active-class="transition-[opacity,transform] duration-150 ease-in motion-reduce:transition-none"
        leave-to-class="opacity-0 -translate-y-1.5"
      >
        <MissionTopBar
          v-if="showMissionTopBar"
          :mission="activeMission"
          :pending-draft="activeMissionDraft"
        >
          <template
            v-if="showSidebar"
            #leading
          >
            <ReuseSidebarTrigger :integrated="true" />
          </template>
        </MissionTopBar>
      </Transition>

      <!-- A Familiar's Hub thread owns its full-width tab/action bar and identity strip, hosting the
           Chats trigger on the leading edge of the tab bar. -->
      <SquadThreadHeader
        v-if="!showMissionTopBar && hasSquadThreadHeader && threadFamiliar"
        :key="threadFamiliar.id"
        v-model:tab="threadTab"
        :familiar="threadFamiliar"
      >
        <template
          v-if="showSidebar"
          #leading
        >
          <ReuseSidebarTrigger :integrated="true" />
        </template>
      </SquadThreadHeader>

      <!-- Optional single-row chat header strip: integrates the Chats trigger at its leading edge. -->
      <div
        v-else-if="!showMissionTopBar && hasCustomHeader"
        class="flex shrink-0 items-center border-b border-default"
        :class="hasTintedHeader && 'bg-elevated/30'"
      >
        <div
          v-if="showSidebar"
          class="flex shrink-0 items-center ps-2.5 pe-1"
        >
          <ReuseSidebarTrigger :integrated="true" />
        </div>
        <div class="min-w-0 flex-1 [&>*]:border-b-0 [&>*]:bg-transparent">
          <!-- A squad job's chat says whose job it is. -->
          <SquadJobHeader
            v-if="jobChat"
            :key="jobChat.jobId"
            :job-chat="jobChat"
          />
          <!-- Stage 2 isolated Bug Diagnosis / Fix session header. -->
          <BugDiagnosisSessionHeader
            v-else-if="bugDiagnosisOrigin"
            :key="`${bugDiagnosisOrigin.issueNumber}:${bugDiagnosisOrigin.workspacePath}`"
            :origin="bugDiagnosisOrigin"
            :streaming="convIsStreaming"
          />
          <!-- Stage 1 & Stage 2 opt-in actions for Bug Report chats. -->
          <BugReportDiagnosisBar
            v-else-if="bugReportHeader && effectiveConvId"
            :conversation-id="effectiveConvId"
            :repo="bugReportHeader.repo"
            :streaming="convIsStreaming"
          />
          <!-- A spin-off links back to the chat it came from. -->
          <ChatSpinOffHeader
            v-else-if="spinOffParent"
            :parent="spinOffParent"
          />
          <!-- Quiet 1-line backlink when an In-Space chat belongs to a Hub Mission. -->
          <div
            v-else-if="inSpaceMissionLink"
            data-mission-inspace-header
            class="flex min-w-0 items-center gap-1.5 px-4 py-1.5"
          >
            <UIcon
              name="i-tabler-target-arrow"
              class="size-3.5 shrink-0 text-primary"
            />
            <UButton
              :label="`Part of Mission: ${inSpaceMissionLink.title}`"
              trailing-icon="i-tabler-arrow-up-right"
              size="xs"
              variant="ghost"
              color="neutral"
              class="min-w-0"
              :ui="{ label: 'truncate' }"
              data-mission-backlink
              @click="openHubMission(inSpaceMissionLink.conversationId)"
            />
          </div>
        </div>
      </div>

      <!-- Familiar Library tab in Hub Familiar thread view. -->
      <FamiliarLibraryView
        v-if="showThreadLibrary && threadFamiliar"
        :familiar="threadFamiliar"
        class="min-h-0 flex-1"
        @ask-update="threadTab = 'chat'"
      />

      <template v-else>
        <!-- Message thread wrapper: floats the Chats trigger over the deepened top fade
           when there is no custom header bar. -->
        <div class="relative z-[1] flex flex-1 min-h-0 flex-col">
          <div
            v-if="showSidebar && !hasCustomHeader"
            class="absolute top-2.5 z-10"
            :class="showRolodex ? 'start-5' : 'start-3'"
          >
            <ReuseSidebarTrigger />
          </div>

          <!-- Size containment stops the column's flex pass from measuring the whole thread on every
               layout: each composer keystroke cost ~25 ms per layout on a 17k-node chat (×3 with
               autoresize), now <1 ms. -->
          <!-- Chat Radar: jump-to dots along the left edge (clear of the right scrollbar). -->
          <ChatRolodex
            v-if="showRolodex"
            class="absolute inset-y-0 start-0 z-10"
            :marks="rolodex.marks.value"
            :in-view="rolodex.inView.value"
            :current="rolodex.currentKey.value"
            :has-more-older="convHasMoreOlder"
            :loading-older="convLoadingOlder"
            @reveal="jumpToMark"
            @load-earlier="showEarlierMessages"
          />
          <div
            ref="scrollContainerRef"
            class="flex-1 min-h-0 overflow-y-auto [contain:size_layout]"
            :class="[
              showHubWelcome
                ? ''
                : scrollEdgeFadeMask(scrolledFromTop, scrolledFromBottom, {
                    bottom: showPerchedCompanion ? 'deep' : 'default'
                  }),
              showRolodex ? 'ms-4' : ''
            ]"
          >
            <!-- Stable wrapper so one ResizeObserver can watch the whole thread's
             height (see the auto-scroll block in <script>). -->
            <div
              ref="scrollContentRef"
              :class="[
                showHubWelcome ? 'flex min-h-full flex-col' : '',
                showPerchedCompanion ? 'pb-24' : ''
              ]"
            >
              <!-- Centered Calm Pulse empty state with the real opaque Hub composer inline. -->
              <Transition
                mode="out-in"
                enter-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
                enter-from-class="opacity-0 translate-y-1"
                leave-active-class="transition-[opacity,transform] duration-150 ease-in motion-reduce:transition-none"
                leave-to-class="opacity-0 -translate-y-1"
              >
                <HubChatWelcome
                  v-if="showHubWelcome"
                  key="hub-welcome"
                  @pick="applySuggestion"
                  @start-mission="onStartMission"
                  @start-project="onStartProject"
                >
                  <template #composer>
                    <div
                      class="w-full"
                      data-tour-id="chat-bar"
                      @paste="onPaste"
                    >
                      <ReuseComposer :inline="true" />
                    </div>
                  </template>
                </HubChatWelcome>

                <div
                  v-else
                  :key="embedded && !popover ? (effectiveConvId ?? 'hub-thread') : 'thread'"
                  :class="embedded && !popover ? 'min-h-full' : ''"
                >
                  <div
                    :class="
                      embedded && !popover ? 'mx-auto min-h-full w-full max-w-5xl px-8 py-4' : ''
                    "
                    :data-hub-reading-column="embedded && !popover ? '' : undefined"
                  >
                    <!-- Only the tail window is mounted; older pages load on demand, anchored so the
                       viewport doesn't jump. -->
                    <div
                      v-if="convHasMoreOlder"
                      class="flex justify-center py-2"
                    >
                      <UButton
                        :loading="convLoadingOlder"
                        :label="
                          convLoadingOlder ? 'Loading earlier messages…' : 'Show earlier messages'
                        "
                        icon="i-tabler-chevron-up"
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
                      :compact="false"
                      :spacing-offset="densitySpacingOffset"
                      :ui="{ root: densityMessagesRootClass }"
                      :data-chat-density="chatDensity"
                    >
                      <template
                        v-if="convMessages.length === 0"
                        #default
                      >
                        <!-- Cold hydrate in flight: paint the already-loaded summary (title + last
                           preview) plus shimmer bubbles so the panel is never a dead void. Cached
                           conversations never turn the flag on (hydrated short-circuit), so no skeleton
                           flash. -->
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
                              :name="hydratingSummary.agentIcon || 'i-tabler-robot'"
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
                            v-if="!hideFamiliarAvatars"
                            :look="squadLook(threadFamiliar)"
                            expression="idle"
                            :size="56"
                            :badge="false"
                          />
                          <p class="type-item-title text-highlighted">
                            Your thread with {{ threadFamiliar.name }}
                          </p>
                          <p class="type-supporting max-w-sm text-muted">
                            Ask it anything. Work that changes code becomes a job, and the job's
                            progress shows up here.
                          </p>
                        </div>
                        <div
                          v-else-if="!embedded"
                          class="flex flex-1 flex-col items-center justify-center py-16 text-center"
                        >
                          <UIcon
                            name="i-tabler-message"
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
                          :familiar="threadFamiliar"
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
                    <!-- Mission pre-start confirmation gate and live collapsible milestone JobRows. -->
                    <div
                      v-if="
                        activeMissionDraft || (activeMission && activeMission.milestones.length > 0)
                      "
                      :class="
                        embedded && !popover ? 'w-full pb-2' : 'mx-auto w-full max-w-3xl px-8 pb-4'
                      "
                    >
                      <MissionDraftGate
                        v-if="activeMissionDraft"
                        :draft="activeMissionDraft"
                        :starting="startingMission"
                        @confirm="onConfirmStartMission"
                        @cancel="onCancelMissionDraft"
                      />
                      <template v-if="activeMission && activeMission.milestones.length > 0">
                        <USeparator
                          :label="missionStreamLabel"
                          class="my-4"
                          data-mission-stream-separator
                        />
                        <div
                          class="divide-y divide-default overflow-hidden rounded-xl border border-default bg-default"
                          data-mission-job-list
                        >
                          <MissionJobRow
                            v-for="ms in activeMission.milestones"
                            :key="ms.id"
                            :mission="activeMission"
                            :milestone="ms"
                          />
                        </div>
                      </template>
                    </div>
                    <!-- A stuck job ends with its ways out. -->
                    <SquadJobStuck
                      v-if="jobChat?.current.value && jobChat.job.value?.state === 'stuck'"
                      :job="jobChat.job.value"
                      :familiar="jobChat.familiar.value"
                    />
                  </div>
                </div>
              </Transition>
            </div>
          </div>
        </div>

        <div
          v-if="!showHubWelcome"
          class="relative z-[2] shrink-0 w-full"
          data-tour-id="chat-bar"
          @paste="onPaste"
        >
          <!-- Perched Familiar companion + generous soft fade anchored to the dock's top edge -->
          <div
            v-if="showPerchedCompanion && threadFamiliar"
            class="pointer-events-none absolute inset-x-0 bottom-full z-10 flex justify-center"
            data-familiar-perched-companion
          >
            <div
              class="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-default via-default/85 to-transparent"
              aria-hidden="true"
            />
            <FamiliarAvatar
              class="relative z-10 -mb-6"
              :look="squadLook(threadFamiliar)"
              :expression="perchedExpression"
              :size="88"
              :badge="false"
              :gaze="320"
              :seed="threadFamiliar.id"
            />
          </div>

          <UButton
            v-if="showJumpToLatest"
            icon="i-tabler-arrow-down"
            color="neutral"
            variant="outline"
            aria-label="Jump to latest"
            class="absolute bottom-full z-20 mb-2 rounded-full bg-default shadow-sm"
            :class="showPerchedCompanion ? 'right-4' : 'left-1/2 -translate-x-1/2'"
            @click="followThread({ smooth: true })"
          />

          <div
            class="relative z-10 w-full"
            :class="
              showPerchedCompanion
                ? 'border-t border-default/60 bg-default px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
                : embedded && !popover
                  ? 'mx-auto max-w-5xl px-6 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]'
                  : embedded
                    ? 'px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
                    : 'border-t border-default bg-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
            "
          >
            <ReuseComposer :inline="false" />
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script lang="ts">
// Record `chat.mount` only once during initial startup so later chat panel mounts do not evict
// cold-startup spans from the 32-entry ring buffer.
let firstChatMountSpanRecorded = false
</script>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { scrollEdgeFadeMask } from '@renderer/composables/useScrollFade'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { useContextCardsStore, type ImageSerializeOpts } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  adapterOf,
  useAgentConfig,
  usesStreamSession,
  supportsInlineImages
} from '@renderer/composables/useAgentConfig'
import { EFFORT_ORDER } from '@renderer/composables/useComposerTuning'
import { compactUnsupportedReason, useChatSend } from '@renderer/composables/useChatSend'
import { useChatRetry } from '@renderer/composables/useChatRetry'
import { useChatScroll } from '@renderer/composables/useChatScroll'
import {
  ROLODEX_KIND_TONE,
  useChatRolodex,
  type RolodexMark
} from '@renderer/composables/useChatRolodex'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { squadExpression, squadLook } from '@renderer/composables/useSquadCard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import SquadThreadHeader from '@renderer/components/chat/squad/SquadThreadHeader.vue'
import FamiliarLibraryView from '@renderer/components/chat/squad/FamiliarLibraryView.vue'
import SquadJobHeader from '@renderer/components/chat/squad/SquadJobHeader.vue'
import SquadJobStuck from '@renderer/components/chat/squad/SquadJobStuck.vue'
import BugReportDiagnosisBar from '@renderer/components/chat/bugReport/BugReportDiagnosisBar.vue'
import ChatSpinOffHeader from '@renderer/components/chat/ChatSpinOffHeader.vue'
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'
import BugDiagnosisSessionHeader from '@renderer/components/chat/bugReport/BugDiagnosisSessionHeader.vue'
import { provideSquadJobChat } from '@renderer/composables/useSquadJobChat'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { atHub } from '@renderer/composables/hubState'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubVault } from '@renderer/composables/useHubVault'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { buildMissionKickoffPrompt, useMissionsStore } from '@renderer/stores/missions'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { canCyclePromptHistory, usePromptHistory } from '@renderer/composables/usePromptHistory'
import {
  useChatTypeaheads,
  type HubMentionItem,
  type MentionItem
} from '@renderer/composables/useChatTypeaheads'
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
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { storeToRefs } from 'pinia'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import { startStartupSpan } from '@renderer/diagnostics/install'
import ChatMessageList from '@renderer/components/chat/ChatMessageList.vue'
import ChatRolodex from '@renderer/components/chat/ChatRolodex.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import AttachPicker from '@renderer/components/chat/AttachPicker.vue'
import AgentSelectorBar from '@renderer/components/chat/AgentSelectorBar.vue'
import { createReusableTemplate } from '@vueuse/core'
import ChatSidebar from '@renderer/components/chat/ChatSidebar.vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useChatHandoff } from '@renderer/composables/useChatHandoff'
import { detectPendingHandoff } from '@renderer/utils/handoff'
import SkillSuggestionBar from '@renderer/components/chat/SkillSuggestionBar.vue'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import ChatTaskChecklist from '@renderer/components/chat/ChatTaskChecklist.vue'
import ChatWaitingBar from '@renderer/components/chat/ChatWaitingBar.vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import ChatQueueBar from '@renderer/components/chat/ChatQueueBar.vue'
import ChatChangesCard from '@renderer/components/chat/ChatChangesCard.vue'
import HubChatWelcome from '@renderer/components/hub/HubChatWelcome.vue'
import HubFamiliarSelector from '@renderer/components/hub/HubFamiliarSelector.vue'
import MidChatNeedsBar from '@renderer/components/hub/MidChatNeedsBar.vue'
import type { FamiliarId } from '@shared/familiar/squad'
import MissionDraftGate from '@renderer/components/hub/MissionDraftGate.vue'
import MissionJobRow from '@renderer/components/hub/MissionJobRow.vue'
import MissionTopBar from '@renderer/components/hub/MissionTopBar.vue'
import type { ChatMessage, ChatMessagePart } from '../../../types'
import type { ContextCard } from '@shared/contextCards'
import { isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { inlineImageBlocks, type AgentImageBlock } from '@shared/agentImages'
import { imageCardToPart } from '@renderer/utils/imageScale'
import { kanbanContextCardToPart } from '@renderer/utils/kanbanContextCard'
import { contextCardToPart } from '@renderer/utils/contextCardDisplay'
import { perfSpanUntilPaint } from '@renderer/utils/perfMarks'
import type { ChatDensity } from '@shared/settings/schema'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'

const props = defineProps<{
  conversationId?: string | null
  showSidebar?: boolean
}>()

// Setup to mounted duration, so startup perf bursts can attribute time to a chat transcript's
// first mount (recorded once per app boot).
const endMountSpan = firstChatMountSpanRecorded
  ? null
  : ((firstChatMountSpanRecorded = true), startStartupSpan('chat.mount'))

const chatStore = useChatStore()
const squadStatus = useSquadStatusStore()
const missionsStore = useMissionsStore()
missionsStore.ensureLoaded()
const layoutStore = useLayoutStore()
const { workspaceMode } = storeToRefs(layoutStore)
const contextCardsStore = useContextCardsStore()
const appStore = useAppStore()
const settingsStore = useSettingsStore()
const projectGit = useProjectGitStore()
// When embedded (the Hub's chat), render a streamlined chrome.
const {
  embedded,
  popover = false,
  hideFamiliarAvatars = false,
  familiarExpression
} = useChatEmbed()

/** Global chat spacing density (tight = 1×, cozy = 1.5×, spacious = 2×). */
const chatDensity = computed(() => (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy')
const densitySpacingOffset = computed(() => {
  switch (chatDensity.value) {
    case 'spacious':
      return 32
    case 'cozy':
      return 24
    default:
      return 16
  }
})
const densityMessagesRootClass = computed(() => {
  // A popover's narrow column keeps the density's gaps but not its side air;
  // Hub reading columns provide their own padding inside `.hub-reading-scrim`;
  // custom headers replace the floating Chats trigger so less top air is needed.
  const pad = (wide: string, withHeader: string): string =>
    popover ? 'px-4 pt-4' : embedded ? 'px-0 pt-2' : hasCustomHeader.value ? withHeader : wide
  switch (chatDensity.value) {
    case 'spacious':
      return `${pad('px-8 pt-12', 'px-8 pt-6')} gap-7 chat-density-spacious`
    case 'cozy':
      return `${pad('px-8 pt-10', 'px-8 pt-5')} gap-4 chat-density-cozy`
    default:
      return `${pad('px-8 pt-8', 'px-8 pt-4')} gap-2 chat-density-tight`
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

/** The squad job this chat is, if it is one: its header, brief and stuck ending. */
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

const convMessages = computed<ChatMessage[]>(() => chatStore.getMessagesFor(effectiveConvId.value))
const convIsStreaming = computed(() => chatStore.isStreamingFor(effectiveConvId.value))
// The polite live text above the thread. Switching to another conversation
// resets it quietly, so only a real turn start or end is spoken.
const turnAnnouncement = ref('')
watch([convIsStreaming, effectiveConvId], ([streaming, conv], [wasStreaming, prevConv]) => {
  if (conv !== prevConv) turnAnnouncement.value = ''
  else if (streaming !== wasStreaming)
    turnAnnouncement.value = streaming ? 'Agent is responding' : 'Agent finished responding'
})
// Cold-hydrate loading state for THIS panel's conversation (per-conv projection: a background
// panel's load must not skeleton this one).
const convIsHydrating = computed(() => chatStore.isHydratingFor(effectiveConvId.value))
// Windowed rendering: is there an older page to reveal, and is one loading?
const convHasMoreOlder = computed(() => chatStore.hasMoreOlderFor(effectiveConvId.value))
const convLoadingOlder = computed(() => chatStore.loadingOlderFor(effectiveConvId.value))
// Perceived speed: the summaries list is loaded at init, so the title + last
// message preview can render instantly while the full thread hydrates.
const hydratingSummary = computed(() =>
  effectiveConvId.value ? (chatStore.summaryOf(effectiveConvId.value) ?? null) : null
)
const bugDiagnosisOrigin = computed(() => {
  const origin = hydratingSummary.value?.origin
  return origin?.kind === 'bug-diagnosis' ? origin : null
})
const bugReportHeader = computed<{ repo?: string } | null>(() => {
  const origin = hydratingSummary.value?.origin
  if (origin?.kind === 'bug-report') return { repo: origin.repo }
  const hasBugReportCard = convMessages.value.some((m) =>
    m.parts?.some((p) => p.type === 'context-card' && p.cardType === 'bug-report')
  )
  return hasBugReportCard ? {} : null
})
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
// The bar above the composer lists background work: parked on it (`turn:waiting` snapshot) or live
// with subagents or commands in flight (running-only registry). Claude's foreground `Agent` calls
// never park the turn, so without the live list they only show as transcript cards.
const backgroundTasksStore = useBackgroundTasksStore()
const convRunningTasks = computed(() => backgroundTasksStore.tasksFor(effectiveConvId.value))
const convQueue = computed(() => chatStore.getQueueFor(effectiveConvId.value))
const convSkillSuggestions = computed(() => chatStore.getSkillSuggestionsFor(effectiveConvId.value))
const convQueueHold = computed<'none' | 'stopped' | 'manual' | 'parked'>(() => {
  if (chatStore.isQueuePaused(effectiveConvId.value)) return 'stopped'
  if (!settingsStore.get('chat.queue.autoSend')) return 'manual'
  return convWaitingTasks.value.length ? 'parked' : 'none'
})
const convSessionStatus = computed(() =>
  effectiveConvId.value ? chatStore.getSessionStatus(effectiveConvId.value) : null
)

// Message-list first-paint perf harness, dev builds only (dead code in production): opens a span
// when a thread's messages become visible (boot hydrate or conversation switch) and closes it
// after a double rAF, once the frame is committed. Streaming appends don't retrigger.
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

// The message subtree (ChatMessageList → AgentMessage → MessageParts) is too deep to pass a prop
// through, yet its retry and choice/plan affordances must answer 'is THIS panel's thread
// streaming?', not the focused one's. Provided once here; injected where needed.
provideChatConversation(effectiveConvId)

const activeMission = computed(() =>
  embedded && !popover && effectiveConvId.value
    ? missionsStore.missionForConversation(effectiveConvId.value)
    : null
)
const activeMissionDraft = computed(() =>
  embedded && !popover ? missionsStore.pendingDraftFor(effectiveConvId.value) : null
)
const isMissionDraftActive = computed(() =>
  Boolean(embedded && !popover && missionsStore.missionDraftMode)
)
const showMissionTopBar = computed(() =>
  Boolean(embedded && !popover && (activeMission.value || activeMissionDraft.value))
)
const missionChildChatIds = computed(() =>
  activeMission.value
    ? activeMission.value.milestones
        .map((ms) => ms.childChatId)
        .filter((id): id is string => Boolean(id))
    : []
)
const missionStreamLabel = computed(() => {
  const m = activeMission.value
  if (!m) return ''
  const done = m.milestones.filter((ms) => ms.status === 'done').length
  return `Milestones · ${done} of ${m.milestones.length} complete`
})
const inSpaceMissionLink = computed<{
  missionId: string
  conversationId: string
  title: string
} | null>(() => {
  if (embedded) return null
  const origin = hydratingSummary.value?.origin
  if (origin?.kind === 'hub' && origin.missionId) {
    const mission = missionsStore.missionById(origin.missionId)
    return {
      missionId: origin.missionId,
      conversationId: mission?.conversationId ?? origin.conversationId,
      title: mission?.title ?? 'Mission'
    }
  }
  const child = missionsStore.missionForChildChat(effectiveConvId.value)
  if (!child) return null
  return {
    missionId: child.mission.id,
    conversationId: child.mission.conversationId,
    title: child.mission.title
  }
})

// The Hub chat's centered Calm Pulse hero hosts the composer inline until messages, streaming,
// a Familiar thread, or a Mission draft/active Mission takes over.
const showHubWelcome = computed(
  () =>
    embedded &&
    !popover &&
    convMessages.value.length === 0 &&
    !convIsStreaming.value &&
    !convIsHydrating.value &&
    !threadFamiliar.value &&
    !activeMissionDraft.value &&
    !activeMission.value
)

const composerPromptUi = computed(() => {
  if (!embedded) return undefined
  return {
    root: isMissionDraftActive.value ? 'bg-default ring-primary/45' : 'bg-default'
  }
})

// A Hub starter fills the composer; the user can edit before sending.
function applySuggestion(prompt: string): void {
  input.value = prompt
  void nextTick(() => promptRef.value?.textareaRef?.focus())
}

function onStartMission(): void {
  missionsStore.enterMissionDraftMode()
  void nextTick(() => promptRef.value?.textareaRef?.focus())
}

const startingMission = ref(false)
async function onConfirmStartMission(): Promise<void> {
  const draft = activeMissionDraft.value
  if (!draft || startingMission.value) return
  startingMission.value = true
  try {
    const convId = effectiveConvId.value ?? (await chatStore.ensureConversation(draft.goal))
    const mission = await missionsStore.confirmStartMission({
      ...draft,
      conversationId: convId
    })
    if (!mission) return
    await onSubmit(buildMissionKickoffPrompt(mission))
  } catch (err) {
    notifyError({ title: "Couldn't start the Mission", error: err })
  } finally {
    startingMission.value = false
  }
}

function onCancelMissionDraft(): void {
  missionsStore.dismissMissionDraft()
}

function openHubMission(conversationId: string): void {
  useSpacesStrip().goHub()
  useHubNewProject().close()
  chatStore
    .switchConversation(conversationId)
    .catch((err) => notifyError({ title: "Couldn't open the Mission thread", error: err }))
}

function onStartProject(): void {
  useHubNewProject().open()
}

defineExpose({
  startProject: onStartProject
})

const scrollContainerRef = ref<HTMLDivElement | null>(null)
const scrollContentRef = ref<HTMLDivElement | null>(null)
const messageListRef = ref<InstanceType<typeof ChatMessageList> | null>(null)
const { agents } = useAgentConfig()
const { sendMessage, drainQueue, compactConversation } = useChatSend()
const squadThreads = useSquadThreads()
const { resolve: resolveShortcut } = useShortcuts()
const promptHistory = usePromptHistory(() => effectiveConvId.value)

const input = computed({
  get: () => chatStore.draftFor(effectiveConvId.value),
  set: (v: string) => chatStore.setDraftFor(effectiveConvId.value, v)
})
const { retryLastMessage } = useChatRetry({ convId: effectiveConvId, composerAgent })
/**
 * Nuxt UI autoresize lays out the draft twice per keystroke, so a held key fell ~2 s behind on a
 * large paste. Past COMPOSER_AUTORESIZE_MAX_CHARS the box is already at `maxrows`, so autoresize
 * is off and `rows` pins the full height, so a long draft never sits in a one-row box.
 */
const COMPOSER_MAX_ROWS = 12
const COMPOSER_AUTORESIZE_MAX_CHARS = 4000
const composerAutoresize = computed(() => input.value.length < COMPOSER_AUTORESIZE_MAX_CHARS)
const projectFiles = ref<string[]>([])

const [DefineComposer, ReuseComposer] = createReusableTemplate<{
  inline?: boolean
}>()
const [DefineSidebarTrigger, ReuseSidebarTrigger] = createReusableTemplate<{
  integrated?: boolean
}>()
const agentRunsStore = useAgentRunsStore()
const isSidebarVisible = computed(() => chatStore.sidebarOpen && showSidebar.value)
const hasTintedHeader = computed(
  () => !!bugDiagnosisOrigin.value || !!(bugReportHeader.value && effectiveConvId.value)
)
const hasSquadThreadHeader = computed(() => !!(threadFamiliar.value && !popover))
const { parentOf } = useChatSpinOff()
const spinOffParent = computed(() => parentOf(hydratingSummary.value ?? undefined))
const hasCustomHeader = computed(
  () =>
    showMissionTopBar.value ||
    hasSquadThreadHeader.value ||
    !!jobChat.value ||
    hasTintedHeader.value ||
    !!spinOffParent.value ||
    !!inSpaceMissionLink.value
)

// A spin-off (or anything else) can ask this panel's composer for focus.
// Immediate: a freshly opened panel takes the request made as it opened.
const promptRef = ref<{ textareaRef?: HTMLTextAreaElement | null } | null>(null)
watch(isMissionDraftActive, (active) => {
  if (active) void nextTick(() => promptRef.value?.textareaRef?.focus())
})
watch(
  () => chatStore.composerFocusRequest,
  (req) => {
    if (!req.nonce || req.key !== effectiveConvId.value) return
    void nextTick(() => promptRef.value?.textareaRef?.focus())
  },
  { immediate: true }
)

const sidebarScopedConvIds = computed(() => {
  const list = embedded ? chatStore.hubConversations : chatStore.conversations
  return new Set(list.map((c) => c.id))
})

const sidebarNeedsInputCount = computed(() => {
  const ids = sidebarScopedConvIds.value
  return chatStore.conversationsNeedingInput.filter((id) => ids.has(id)).length
})

const sidebarRunningCount = computed(() => {
  const running = new Set<string>()
  for (const id of sidebarScopedConvIds.value) {
    if (
      chatStore.getSessionStatus(id) === 'streaming' ||
      agentRunsStore.byConversationId(id)?.status === 'running'
    ) {
      running.add(id)
    }
  }
  return running.size
})

const sidebarChipShow = computed(
  () => sidebarNeedsInputCount.value > 0 || sidebarRunningCount.value > 0
)

const sidebarChipText = computed(() =>
  sidebarNeedsInputCount.value > 0 ? sidebarNeedsInputCount.value : sidebarRunningCount.value
)

const sidebarTriggerLabel = computed(() => {
  const parts: string[] = []
  if (sidebarNeedsInputCount.value > 0) {
    parts.push(`${sidebarNeedsInputCount.value} needs input`)
  }
  if (sidebarRunningCount.value > 0) {
    parts.push(`${sidebarRunningCount.value} running`)
  }
  return parts.length > 0 ? `Chats · ${parts.join(', ')}` : 'Chats'
})
const sidebarDrawerRef = ref<HTMLElement | null>(null)
let sidebarReturnFocusEl: HTMLElement | null = null

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusableInDrawer(): HTMLElement[] {
  const root = sidebarDrawerRef.value
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
}

watch(isSidebarVisible, async (open) => {
  if (open) {
    sidebarReturnFocusEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    const searchInput = sidebarDrawerRef.value?.querySelector<HTMLElement>(
      'input[data-chat-sidebar-search]'
    )
    const target = searchInput ?? focusableInDrawer()[0]
    target?.focus()
  } else {
    const returnTo = sidebarReturnFocusEl
    sidebarReturnFocusEl = null
    if (returnTo?.isConnected) returnTo.focus()
  }
})

function onSidebarDrawerKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !e.defaultPrevented) {
    e.preventDefault()
    e.stopPropagation()
    chatStore.setSidebarOpen(false)
    return
  }
  if (e.key !== 'Tab') return
  const focusables = focusableInDrawer()
  if (focusables.length === 0) {
    e.preventDefault()
    return
  }
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (e.shiftKey) {
    if (!active || active === first || !sidebarDrawerRef.value?.contains(active)) {
      e.preventDefault()
      last.focus()
    }
  } else if (!active || active === last || !sidebarDrawerRef.value?.contains(active)) {
    e.preventDefault()
    first.focus()
  }
}

const convPinnedCards = computed(() => contextCardsStore.pinnedCardsFor(effectiveConvId.value))
const convCardCount = computed(() => convPinnedCards.value.length)

/** Empty composer is enough when pins carry the prompt. */
const canSubmitWithoutText = computed(() => convCardCount.value > 0)
const convReadOnly = computed(() => chatStore.isReadOnlyFor(effectiveConvId.value))
const canSend = computed(() => !convReadOnly.value && !projectGit.isolationBlocked)
const canSubmit = computed(
  () => canSend.value && (!!input.value.trim() || canSubmitWithoutText.value)
)
const promptPlaceholder = computed(() => {
  if (convReadOnly.value) return 'This chat is read-only (project closed)...'
  if (isMissionDraftActive.value) return "What should be true when it's done?"
  if (selectedFamiliar.value) {
    return `Message ${selectedFamiliar.value.name}…`
  }
  if (threadFamiliar.value && !convIsStreaming.value) {
    const other = mentionFamiliars.value.find((f) => f.id !== threadFamiliar.value?.id)
    return `Message ${threadFamiliar.value.name}…${other ? `  (!${other.id} to ask ${other.name})` : ''}`
  }
  // Typing into a running job steers it: it lands at the turn's end.
  if (jobChat.value?.running.value) {
    return `Steer ${jobChat.value.name.value}… it reads this at its next step`
  }
  if (convIsStreaming.value) return 'Type to queue a message for the next turn...'
  if (convCardCount.value > 0 && !input.value.trim()) {
    return 'Pinned — press Send, or type to add to the prompt...'
  }
  if (embedded) {
    return 'Ask across spaces, start a project, or message a Familiar…'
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

const { previewHandoff } = useChatHandoff()
const pendingHandoff = computed(() => {
  if (!effectiveConvId.value || convReadOnly.value) return null
  const agent = composerAgent.value
  const mode = settingsStore.get('chat.handoff.mode')
  return detectPendingHandoff({
    messages: convMessages.value,
    selectedAgent: agent,
    sessionIds: convChatSession.value.sessionIds,
    handoffEnabled: settingsStore.get('chat.handoff.enabled') !== false,
    handoffMode: mode === 'auto' || mode === 'verbatim' || mode === 'summary' ? mode : 'auto',
    supportsResumeAcrossModels: agent
      ? Boolean(adapterOf(agent)?.capabilities.resumeAcrossModels)
      : false
  })
})

function openHandoffPreview(): void {
  const convId = effectiveConvId.value
  if (!convId) return
  previewHandoff(convId).catch((err) =>
    notifyError({ title: "Couldn't preview handoff context", error: err })
  )
}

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

const {
  isFileDragOver,
  onFileDragEnter,
  onFileDragOver,
  onFileDragLeave,
  onFileDrop,
  onPaste,
  openFilePicker
} = useFileDrop({ conversationId: () => effectiveConvId.value })

/** The Familiar whose thread this is, or null for any other chat. */
const threadFamiliar = computed(() => {
  const id = squadThreads.familiarOfThread(effectiveConvId.value)
  return id ? (squadThreads.entry(id) ?? null) : null
})
const threadTab = ref<'chat' | 'library'>('chat')
const showThreadLibrary = computed(() =>
  Boolean(threadFamiliar.value && !popover && threadTab.value === 'library')
)
const showPerchedCompanion = computed(() => Boolean(embedded && threadFamiliar.value))
const perchedExpression = computed<FamiliarExpression>(() => {
  if (convIsStreaming.value) return 'working'
  if (familiarExpression?.value) return familiarExpression.value
  const f = threadFamiliar.value
  if (!f) return 'idle'
  const status = squadStatus.statusFor(f.id)
  return squadExpression(status?.state ?? (f.on ? 'idle' : 'off'))
})
watch(
  () => threadFamiliar.value?.id,
  (id) => {
    threadTab.value = 'chat'
    if (id) squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const hubVault = useHubVault()

const isHubChat = computed(() => {
  const id = effectiveConvId.value
  return id ? chatStore.inHub(id) : atHub.value
})

/** Familiars `!name` / `@name` can address: the switched-on ones, in a Hub chat. */
const mentionFamiliars = computed(() =>
  isHubChat.value ? squadThreads.roster.value.filter((f) => f.on) : []
)

const selectedFamiliarId = ref<FamiliarId | null>(null)
const selectedFamiliar = computed(() =>
  selectedFamiliarId.value
    ? (mentionFamiliars.value.find((f) => f.id === selectedFamiliarId.value) ?? null)
    : null
)
const showHubFamiliarSelector = computed(
  () => embedded && !threadFamiliar.value && mentionFamiliars.value.length > 0
)

watch(isMissionDraftActive, (active) => {
  if (active) selectedFamiliarId.value = null
})
watch(selectedFamiliarId, (id) => {
  if (id && isMissionDraftActive.value) missionsStore.cancelMissionDraftMode()
})
watch(effectiveConvId, () => {
  selectedFamiliarId.value = null
})
watch(
  isHubChat,
  (hub) => {
    if (hub) void hubVault.ensureLoaded()
  },
  { immediate: true }
)

const hubMentionItems = computed<HubMentionItem[]>(() => {
  if (!isHubChat.value) return []
  return [
    ...hubVault.files.value.map((f) => ({
      kind: 'hub-file' as const,
      relPath: f.relPath,
      fullPath: f.fullPath,
      name: f.name
    })),
    ...hubVault.wiki.value.map((w) => ({
      kind: 'hub-wiki' as const,
      name: w.name,
      title: w.title,
      filePath: w.filePath
    })),
    ...hubVault.artifacts.value.map((a) => ({
      kind: 'hub-artifact' as const,
      id: a.id,
      title: a.title,
      artifactType: a.type
    }))
  ]
})

function onSelectHubMention(item: HubMentionItem): void {
  if (item.kind === 'hub-file') {
    const entry = hubVault.files.value.find((f) => f.relPath === item.relPath)
    if (entry) hubVault.pinFile(entry, effectiveConvId.value)
    return
  }
  if (item.kind === 'hub-wiki') {
    const entry = hubVault.wiki.value.find((w) => w.name === item.name)
    if (entry) hubVault.pinWiki(entry, effectiveConvId.value)
    return
  }
  const meta = hubVault.artifacts.value.find((a) => a.id === item.id)
  if (meta) void hubVault.pinArtifact(meta, effectiveConvId.value)
}

function mentionItemKey(item: MentionItem): string {
  switch (item.kind) {
    case 'familiar':
      return `familiar:${item.familiar.id}`
    case 'file':
      return `file:${item.path}`
    case 'hub-file':
      return `hub-file:${item.relPath}`
    case 'hub-wiki':
      return `hub-wiki:${item.name}`
    case 'hub-artifact':
      return `hub-artifact:${item.id}`
  }
}

const composerEffortOptions = computed(() => {
  const agent = composerAgent.value
  if (!agent || agent.brand === 'ollama' || !agent.supportsEffort) return []
  if (settingsStore.get('chat.showEffortPicker') === false) return []
  const offered = chatStore.effortOptionsFor(agent)
  return EFFORT_ORDER.filter((o) => offered.includes(o.value))
})

const {
  slashMenu,
  mentionMenu,
  resolveDisplayContent,
  commandIcon,
  fileDisplayName,
  fileDisplayDir,
  onTypeaheadKeydown
} = useChatTypeaheads({
  input,
  projectFiles,
  isHub: isHubChat,
  hubItems: hubMentionItems,
  onSelectHubItem: onSelectHubMention,
  familiars: mentionFamiliars,
  brand: computed(() => composerAgent.value?.brand),
  agentCommands: computed(() => {
    const advertised = chatStore.agentCommandsFor(effectiveConvId.value).map((command) => ({
      name: command.name,
      description: command.description.replace(/\s+/g, ' ').trim(),
      ...(command.hint ? { argumentHint: command.hint } : {}),
      source: command.kind === 'skill' ? 'agent-skill' : 'agent'
    }))
    const agent = composerAgent.value
    if (agent && adapterOf(agent)?.capabilities.nativeReview) {
      advertised.push({
        name: 'review',
        description: 'Review uncommitted changes, a branch, or custom target',
        argumentHint: '[--base <branch> | --commit <sha> | instructions]',
        source: 'agent'
      })
    }
    return advertised
  }),
  // Handled in onSubmit. Kleron owns controls that would otherwise clash with
  // agent CLIs (`/clear`, `/compact`, `/model`, `/effort`, `/rename`).
  builtinCommands: computed(() => [
    {
      name: 'clear',
      description: 'Start a fresh chat here; this one stays in the sidebar',
      source: 'kleron'
    },
    ...(effectiveConvId.value &&
    !compactUnsupportedReason(chatStore.agentConfigFor(effectiveConvId.value))
      ? [
          {
            name: 'compact',
            description: "Summarize older turns to free up the agent's context",
            argumentHint: '[focus]',
            source: 'kleron'
          }
        ]
      : []),
    {
      name: 'model',
      description: 'Open the model picker for this chat',
      source: 'kleron'
    },
    ...(composerEffortOptions.value.length > 0
      ? [
          {
            name: 'effort',
            description: 'Set or cycle the reasoning effort level',
            argumentHint: composerEffortOptions.value.map((o) => o.value ?? 'default').join(' | '),
            source: 'kleron'
          }
        ]
      : []),
    ...(effectiveConvId.value
      ? [
          {
            name: 'rename',
            description: 'Rename this chat',
            argumentHint: '<title>',
            source: 'kleron'
          }
        ]
      : [])
  ])
})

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

/**
 * UChatPrompt silently no-ops submit when the textarea is empty. Pin-only sends bypass that guard
 * via the type=button submit click and this Enter handler.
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

  const plainArrow = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing
  if (e.key === 'ArrowUp' && plainArrow) {
    if (canCyclePromptHistory('up', e.target, input.value)) {
      const entry = promptHistory.navigateUp(input.value)
      if (entry !== null) {
        e.preventDefault()
        input.value = entry
        return
      }
    }
  }
  if (e.key === 'ArrowDown' && plainArrow) {
    if (canCyclePromptHistory('down', e.target, input.value)) {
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

const spaceGrid = useSpaceGrid()
const {
  showJumpToLatest,
  scrolledFromTop,
  scrolledFromBottom,
  followThread,
  showEarlierMessages,
  onTranscriptBackfill,
  revealMessage
} = useChatScroll({
  container: scrollContainerRef,
  content: scrollContentRef,
  messageList: messageListRef,
  convId: effectiveConvId,
  hasMessages: computed(() => convMessages.value.length > 0),
  visible: computed(() => !(spaceGrid?.veiled.value ?? false))
})

const toast = useToast()
const rolodex = useChatRolodex({ messages: convMessages, container: scrollContainerRef })
// A popover's column is too narrow to spare the strip; one mark has nowhere to jump.
const showRolodex = computed(() => !popover && rolodex.marks.value.length > 1)

/** Reveal reports its own failures. */
function jumpToMark(mark: RolodexMark): void {
  rolodex.noteJump(mark)
  void revealMessage(mark.messageId, mark.seg, ROLODEX_KIND_TONE[mark.kind]).then(() =>
    rolodex.noteLanded(mark)
  )
}

/** Next/previous mark from the reader's place; false when there is none. */
function stepRolodex(dir: 1 | -1): boolean {
  if (!showRolodex.value) return false
  const mark = rolodex.neighbour(dir)
  if (!mark) return false
  jumpToMark(mark)
  return true
}

// The palette can't reach this panel's scroller, so it signals the store.
watch(
  () => chatStore.rolodexStepSignal,
  (sig) => {
    if (!sig || sig.convId !== effectiveConvId.value || stepRolodex(sig.dir)) return
    toast.add({
      title: !showRolodex.value
        ? 'No Chat Radar marks in this chat'
        : sig.dir === 1
          ? 'Already at the last mark'
          : 'Already at the first mark',
      icon: 'i-tabler-info-circle'
    })
  }
)

onMounted(() => {
  endMountSpan?.({ conversationId: props.conversationId ?? null })
  loadProjectFiles()
  unregisterDictation = dictation.registerSink(insertTranscript)
  if (props.conversationId) {
    void chatStore.hydrateConversation(props.conversationId)
  }
})

onUnmounted(() => {
  unregisterDictation?.()
})

watch(
  () => appStore.currentProject?.path,
  () => loadProjectFiles()
)

function onAgentChange(id: string): void {
  applyAgentSwitch(id)
}

function applyAgentSwitch(id: string): void {
  // Switching model mid-conversation ends the previous agent's live session: its run finalizes to
  // 'done' and the new model starts a fresh run on its next turn (see the agentRuns store). No-op
  // when nothing changed or there is no live session.
  const currentId = composerAgent.value?.id ?? null
  const convId = effectiveConvId.value
  if (convId && id !== currentId) {
    chatStore.endSession(convId, 'model-switch')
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

async function submitChoice(
  part: Extract<ChatMessagePart, { type: 'multiple-choice' }>,
  key: string
): Promise<void> {
  if (convIsStreaming.value) return
  part.selectedKey = key
  await onSubmit(key)
}

async function submitBinaryChoice(
  part: Extract<ChatMessagePart, { type: 'binary-choice' }>,
  key: 'yes' | 'no'
): Promise<void> {
  if (convIsStreaming.value) return
  part.selectedKey = key
  await onSubmit(key)
}

/**
 * Agent CLIs abandon an MCP tool call after 60s, shorter than anyone takes to answer a planning
 * question, so the answer travels as a plain user turn. It goes through onSubmit: that restarts a
 * reaped session, re-injects context, and queues if a turn is still running.
 */
async function resumeAfterInteraction(text: string): Promise<void> {
  await onSubmit(text)
}

async function approvePlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (convIsStreaming.value) return
  if (!chatStore.isPlanPartLive(effectiveConvId.value, part)) return
  part.status = 'approved'
  // A plain 'yes' in plan mode makes the agent re-plan. Release plan mode first (verified to
  // execute), then send the proceed message. The store toggle keeps the permission-mode indicator
  // in sync; the control request reaches stdin before the user message onSubmit sends.
  chatStore.setPermissionModeFor(effectiveConvId.value, 'auto')
  await onSubmit('Approved — proceed with the plan.')
}

async function rejectPlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (convIsStreaming.value) return
  if (!chatStore.isPlanPartLive(effectiveConvId.value, part)) return
  part.status = 'rejected'
  // Keep the session in plan mode so the agent revises and re-presents a plan
  // rather than executing.
  chatStore.setPermissionModeFor(effectiveConvId.value, 'plan')
  await onSubmit('Rejected — please revise the plan. Do not execute yet.')
}

async function openPlanInMarkdown(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  await useProsePanel().openPlan(part.content, part.filePath)
}

async function onConversationSelect(conversationId: string): Promise<void> {
  chatStore.setSidebarOpen(false)
  const leaving = effectiveConvId.value
  // Switching away with unapplied worktree changes prompts first.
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
  chatStore.setSidebarOpen(false)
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
  // A running job's stop is the job's: it ends stuck, not 'done' with half the work, so the card
  // isn't sent to review.
  const job = jobChat.value
  if (job?.running.value) {
    job.stop().catch((err) => notifyError({ title: "Couldn't stop the job", error: err }))
    return
  }
  // The store hands the prompt back to an empty composer (never over text the
  // user is already typing) and marks the cancelled or stopped turn.
  chatStore.stopCurrentTurn(effectiveConvId.value ?? undefined, { reason: 'user' })
}

const ROLODEX_STEP_KEYS = [
  ['chat.rolodex.next', 1],
  ['chat.rolodex.previous', -1]
] as const

/**
 * Alt+↑/↓ step this panel's Rolodex and pass the key on when there is no mark. Escape stops the
 * turn only while this panel's conversation streams; otherwise it keeps its dismiss meaning. Bound
 * via `chat.stopTurn` in the shortcut map, so it can be rebound or cleared.
 */
function onPanelKeydown(e: KeyboardEvent): void {
  if (isSidebarVisible.value && e.key === 'Escape' && !e.defaultPrevented) {
    e.preventDefault()
    e.stopPropagation()
    chatStore.setSidebarOpen(false)
    return
  }
  if (!e.defaultPrevented) {
    for (const [action, dir] of ROLODEX_STEP_KEYS) {
      const step = resolveShortcut(action)
      if (step && matchesNuxtShortcut(e, step) && stepRolodex(dir)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
    }
  }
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
  // Clear detaches to a fresh conversation and the worktree stays with the old one, so unapplied
  // changes get the leave prompt first.
  if (!(await confirmLeaveChat(oldId))) return

  // An empty / fresh thread is already "cleared" — nothing to preserve and no
  // live session worth detaching from. Keep the cheap in-place reset (which also
  // returns the focused draft panel to blank).
  if (!oldId || chatStore.getMessagesFor(oldId).length === 0) {
    chatStore.clearChat(oldId)
    return
  }

  // Clear must give a fresh session with zero carryover. Panels bind a fixed conversation id, so
  // blanking it in place would reuse the old CLI (it counts as alive during a graceful kill) or
  // resume its claudeSessionId. Instead, end that process and move the panel to a new conversation.
  chatStore.endSession(oldId, 'cleared')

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
  onSubmit(command)
}

function onContextCardAction(action: string, card: ContextCard): void {
  const cardContent =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  onSubmit(`${action} the following:\n${cardContent}`)
}

/**
 * Resolve the composer's state into a sendable message. Pinned cards and a retry payload are baked
 * in here, at Enter, so a queued message carries what was on screen when typed, not what the tray
 * holds when the queue drains. Consumes the cards; the caller clears the input.
 */
/** User-bubble / title label when sending with pins and no typed text. */
function pinOnlyLabel(): string {
  // A hint the user wrote names the message best; then each card's own title
  // (a paste's first line), since every card of a type shares its default hint.
  const cards = convPinnedCards.value
  const custom = cards
    .filter(isCustomCardHint)
    .map((c) => resolveCardHint(c).trim())
    .filter(Boolean)
  if (custom.length) return custom.join(' · ')
  const titles = cards.map((c) => c.title.trim()).filter(Boolean)
  if (titles.length) return titles.join(' · ')
  const hints = cards.map((c) => resolveCardHint(c).trim()).filter(Boolean)
  return hints.join(' · ') || 'Pinned context'
}

async function composeQueued(typedText: string): Promise<QueuedChatMessage> {
  // Capture before auto-dismiss clears the tray (pin-only send).
  const uiText = typedText || (convCardCount.value > 0 ? pinOnlyLabel() : '')
  if (typedText) promptHistory.addEntry(typedText)

  // Resolve how pinned images reach the agent. Vision-capable Claude and Codex stream sessions
  // take them as inline content blocks; every other transport gets a persisted temp-file path
  // baked into the prompt text and Reads it.
  const agent = composerAgent.value
  const imageCards = convPinnedCards.value.filter((c) => c.type === 'image')
  const useNativeImages =
    !!agent && usesStreamSession(agent, settingsStore) && supportsInlineImages(agent)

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
    imageBlocks = inlineImageBlocks(imageCards.map((c) => c.content))
    serializeOpts = { imageMode: 'native' }
  } else if (imageCards.length > 0) {
    serializeOpts = {
      imageMode: 'file',
      imagePaths: await contextCardsStore.imagePathsFor(effectiveConvId.value)
    }
  }

  // Serialize pinned context cards and prepend them to the agent prompt (`content` for Ollama,
  // `prompt` for CLI agents); the UI shows only the original text. Default intents stay silent in
  // the context blocks; only user-customized hints become an explicit instruction line.
  const convKey = effectiveConvId.value
  const contextPrefix = contextCardsStore.serialize(serializeOpts, convKey)
  const customHintPrefix = contextCardsStore.customHintPrefix(convKey)
  // Nothing typed and no custom hint: the pins' intents become the request, so
  // the turn ends on an ask rather than on pinned context. Ending on context has
  // had Opus 5.5 continue the turn in the user's voice and act on what it wrote.
  const pinOnlyRequest =
    contextPrefix && !customHintPrefix && !typedText ? contextCardsStore.intentRequest(convKey) : ''
  const agentPrompt = [contextPrefix, customHintPrefix, typedText, pinOnlyRequest]
    .filter(Boolean)
    .join('\n\n')

  if (settingsStore.get('contextCards.autoDismissOnSend')) {
    contextCardsStore.clearAll(convKey)
  }

  return {
    id: crypto.randomUUID(),
    agentPrompt,
    text: uiText,
    displayContent: resolveDisplayContent(typedText) ?? (pinsSpeakForThemselves ? '' : uiText),
    imageBlocks,
    parts: transcriptParts.length ? transcriptParts : undefined,
    queuedAt: new Date().toISOString()
  }
}

/** A card's or button's reply. The pins stay with the draft they were added to. */
function replyMessage(text: string): QueuedChatMessage {
  promptHistory.addEntry(text)
  return {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: resolveDisplayContent(text) ?? text,
    queuedAt: new Date().toISOString()
  }
}

/** Retry the last turn from a message's Retry or the error toast's, reporting a failed retry. */
function retryReported(confirmed = false): void {
  retryLastMessage({ confirmed }).catch((retryErr) =>
    notifyError({ title: 'Retry failed', error: retryErr })
  )
}

/**
 * Send a message typed in this composer right now, into the conversation it was
 * typed in. A queued message never comes through here (see
 * `useChatSend().drainQueue`).
 */
async function dispatchNow(convId: string | null, queued: QueuedChatMessage): Promise<void> {
  await sendMessage(convId, queued, { onRetry: retryReported })
}

function addToDraft(text: string): void {
  input.value = input.value.trim() ? `${input.value}\n\n${text}` : text
}

// Submit fires `onSubmit` twice: UChatPromptSubmit forces type="submit" whatever it is passed, so
// the form's submit follows the click handler. Keep the click handler: the form skips an empty
// prompt, and a pin-only send has one. The second call must not re-queue the message being sent.
let composing = false

/** `reply` is sent in place of the composer's text, for a card or button: the draft stays. */
async function onSubmit(reply?: string): Promise<void> {
  if (composing || !(reply ? canSend.value : canSubmit.value)) {
    if (reply) addToDraft(reply)
    return
  }

  const text = (reply ?? input.value).trim()

  if (text === '/clear') {
    void clearChatThread()
    if (!reply) input.value = ''
    return
  }

  // `/compact [focus]` compacts the agent's context instead of sending a turn. The welcome draft
  // has no session to compact.
  const compact = /^\/compact(?:\s+([\s\S]*))?$/.exec(text)
  if (compact && effectiveConvId.value) {
    if (!reply) input.value = ''
    compactConversation(effectiveConvId.value, compact[1]).catch((err) =>
      notifyError({ title: "Couldn't compact context", error: err })
    )
    return
  }

  // `/model` opens Kleron's model picker so the composer and CLI never disagree.
  if (/^\/model(?:\s+[\s\S]*)?$/.test(text)) {
    if (!reply) input.value = ''
    chatStore.requestAgentPicker(composerKey.value)
    return
  }

  // `/effort [level]` sets or cycles the composer's reasoning effort.
  const effortMatch = /^\/effort(?:\s+([\s\S]*))?$/.exec(text)
  if (effortMatch) {
    if (!reply) input.value = ''
    const options = composerEffortOptions.value
    if (options.length === 0) {
      notifyError({
        title: 'Effort not available',
        description: 'The current model does not expose adjustable reasoning effort.'
      })
      return
    }
    const rawArg = (effortMatch[1] ?? '').trim().toLowerCase()
    if (!rawArg) {
      const current = chatStore.effectiveEffortFor(composerKey.value)
      const idx = options.findIndex((o) => o.value === current)
      const next = options[(idx + 1) % options.length]
      chatStore.setComposerEffort(composerKey.value, next.value)
      toast.add({ title: `Effort set to ${next.label}`, color: 'neutral' })
      return
    }
    const matched = options.find(
      (o) => (o.value ?? 'default') === rawArg || o.label.toLowerCase() === rawArg
    )
    if (!matched) {
      const valid = options.map((o) => o.value ?? 'default').join(', ')
      notifyError({
        title: `Unknown effort "${effortMatch[1]!.trim()}"`,
        description: `Choose one of: ${valid}.`
      })
      return
    }
    chatStore.setComposerEffort(composerKey.value, matched.value)
    toast.add({ title: `Effort set to ${matched.label}`, color: 'neutral' })
    return
  }

  // `/rename <title>` renames the active conversation in Kleron's store.
  const renameMatch = /^\/rename(?:\s+([\s\S]*))?$/.exec(text)
  if (renameMatch) {
    const title = (renameMatch[1] ?? '').trim()
    if (!effectiveConvId.value) {
      notifyError({
        title: 'Nothing to rename yet',
        description: 'Send a message first to create the conversation.'
      })
      return
    }
    if (!title) {
      toast.add({
        title: 'Include a name after /rename',
        description: 'Example: /rename Fix login redirect',
        color: 'neutral'
      })
      return
    }
    if (!reply) input.value = ''
    void chatStore.renameConversation(effectiveConvId.value, title)
    return
  }

  // Mission draft mode: capture the goal into the confirmation gate first so nothing runs until
  // the user explicitly approves.
  if (!reply && isMissionDraftActive.value) {
    if (!text) return
    input.value = ''
    missionsStore.submitMissionDraft(effectiveConvId.value ?? '', text)
    return
  }

  // Empty typed text is allowed when pins carry the prompt.
  composing = true
  let queued: QueuedChatMessage
  try {
    queued = reply ? replyMessage(text) : await composeQueued(text)
    if (!reply) input.value = ''
  } catch (err) {
    if (reply) addToDraft(reply)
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

  // A Familiar's thread with a running job steers that job, and `!name …`, `@name …`, or a
  // dropdown-selected Familiar in a Hub chat goes to that Familiar: neither runs this chat's turn.
  const convKey = effectiveConvId.value
  const targetFamiliar = selectedFamiliarId.value
  if (targetFamiliar) selectedFamiliarId.value = null
  try {
    if (await squadThreads.intercept(convKey, queued, { targetFamiliar })) return
  } catch (err) {
    if (targetFamiliar) selectedFamiliarId.value = targetFamiliar
    addToDraft(text)
    notifyError({ title: "Couldn't send it to your Familiars", error: err })
    return
  }

  // The composer never disables: a submit mid-turn or mid-dispatch queues, and holding the claim
  // stops an immediate send racing the drain. The welcome draft never claims: it has no queue, and
  // its state, claim included, moves into the conversation `ensureConversation` creates.
  if (!convKey) {
    await dispatchNow(convKey, queued)
    return
  }
  if (
    chatStore.isStreamingFor(convKey) ||
    chatStore.awaitingReplyFor(convKey) ||
    !chatStore.beginQueueDispatch(convKey)
  ) {
    chatStore.enqueueMessage(convKey, queued)
    return
  }
  try {
    await dispatchNow(convKey, queued)
  } finally {
    chatStore.endQueueDispatch(convKey)
  }
}

/**
 * Promote a queued message past the running turn. Text can't be injected into a turn in flight, so
 * this interrupts it and sends the message to the same session. Claude's interrupt is in-band and
 * keeps the session; other brands abort and resume on the next prompt.
 */
async function pushQueued(id: string): Promise<void> {
  // Read once: the Hub can show another chat before the send returns.
  const convId = effectiveConvId.value
  if (!chatStore.beginQueueDispatch(convId)) return
  try {
    const target = chatStore.takeQueued(convId, id)
    if (!target) return

    if (convIsStreaming.value) {
      chatStore.stopCurrentTurn(convId ?? undefined, {
        pauseQueue: false,
        endCommands: false,
        reason: 'push'
      })
      // Let the interrupt settle so the kickoff below sees a turn-free session
      // rather than racing the streaming flags it is about to clear.
      await nextTick()
    }

    await sendMessage(convId, target, { onRetry: retryReported })
  } finally {
    chatStore.endQueueDispatch(convId)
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
