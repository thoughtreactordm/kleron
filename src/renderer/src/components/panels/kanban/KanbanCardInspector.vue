<template>
  <div
    ref="inspectorRootRef"
    tabindex="-1"
    class="flex h-full min-h-0 flex-col overflow-hidden bg-default focus:outline-none"
    data-kanban-card-inspector
    :data-inspector-mode="docked ? 'docked' : mode"
  >
    <!-- Inspector header -->
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-default bg-elevated/30 px-3 py-1.5"
    >
      <!-- Left: Back (Canvas Push), Workstream Peek breadcrumb, Card ID -->
      <div class="flex min-w-0 items-center gap-1.5">
        <UButton
          v-if="!docked && mode === 'push'"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-left"
          label="Back to board"
          class="shrink-0"
          data-kanban-inspector-back
          @click="emit('close')"
        >
          <template #trailing>
            <UKbd
              value="Esc"
              size="sm"
            />
          </template>
        </UButton>

        <USeparator
          v-if="!docked && mode === 'push' && (cardWorkstream || card.workstreamId)"
          orientation="vertical"
          class="h-4 shrink-0"
        />

        <KanbanWorkstreamPeek
          v-if="workstreamsEnabled && cardWorkstream"
          :workstream="cardWorkstream"
          :docked="docked"
          @scope-changed="emit('scope-changed', $event)"
          @edit-workstream="emit('edit-workstream', $event)"
        />

        <UBadge
          v-if="card.workstreamId"
          :label="card.workstreamId"
          variant="subtle"
          color="neutral"
          size="xs"
          class="shrink-0 font-mono"
        />
        <span
          v-else-if="!cardWorkstream"
          class="type-micro text-dimmed font-mono truncate max-w-32"
        >
          {{ card.taskId }}
        </span>
      </div>

      <!-- Right: Card steppers, Dock tab, Push/Split toggle, File/Pin/Menu, Close -->
      <div class="flex shrink-0 items-center gap-1">
        <!-- Card steppers (`[` / `]`) -->
        <div
          v-if="!docked && cardTotal > 0"
          class="flex items-center gap-0.5"
          data-kanban-inspector-stepper
        >
          <IconButton
            label="Previous card ([)"
            icon="i-lucide-chevron-left"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="cardTotal <= 1"
            data-kanban-inspector-prev
            @click="emit('step', -1)"
          />
          <span class="px-1 type-micro text-muted tabular-nums select-none">
            {{ cardIndex >= 0 ? cardIndex + 1 : '—' }} / {{ cardTotal }}
          </span>
          <IconButton
            label="Next card (])"
            icon="i-lucide-chevron-right"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="cardTotal <= 1"
            data-kanban-inspector-next
            @click="emit('step', 1)"
          />
        </div>

        <USeparator
          v-if="!docked && cardTotal > 0"
          orientation="vertical"
          class="h-4 mx-0.5"
        />

        <UTooltip
          v-if="!docked"
          text="Open card in its own Dockview tab"
        >
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-panel-top-open"
            label="Dock tab"
            data-kanban-inspector-dock-tab
            @click="emit('dock-tab', card)"
          />
        </UTooltip>

        <IconButton
          v-if="!docked"
          :label="mode === 'push' ? 'Dock to bottom split' : 'Expand to full canvas'"
          :icon="mode === 'push' ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          size="xs"
          variant="ghost"
          color="neutral"
          data-kanban-inspector-toggle-mode
          @click="emit('toggle-mode')"
        />

        <IconButton
          label="Open markdown file"
          icon="i-lucide-external-link"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="emit('open-file', card)"
        />

        <IconButton
          label="Pin to chat"
          icon="i-lucide-pin"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="emit('pin-to-chat', card)"
        />

        <KanbanCardPopover
          :card="card"
          :actions="cardMenu"
          always-show-trigger
        />

        <IconButton
          v-if="!docked"
          label="Close inspector"
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          data-kanban-inspector-close
          @click="emit('close')"
        />
      </div>
    </div>

    <!-- Nested horizontal USplitter: Editorial (~66%) | Properties (~34%) -->
    <USplitter
      orientation="horizontal"
      :items="horizontalItems"
      :hit-area-margins="{ coarse: 8, fine: 4 }"
      class="flex-1 min-h-0"
      :ui="{
        handle:
          'w-px bg-(--ui-border) hover:bg-primary data-[resize-handle-state=drag]:bg-primary transition-colors'
      }"
      @layout="onHorizontalLayout"
    >
      <!-- Left Pane: Editorial (inline title, execution/kickoff bar, description) -->
      <template #editorial>
        <div
          class="flex h-full min-h-0 flex-col overflow-hidden bg-default"
          data-kanban-inspector-editorial
        >
          <!-- Title + Execution Bar -->
          <div class="shrink-0 space-y-2.5 px-4 pt-3 pb-2.5">
            <UInput
              ref="titleInputRef"
              v-model="titleDraft"
              variant="none"
              size="lg"
              aria-label="Card title"
              placeholder="Card title"
              class="w-full"
              :ui="{
                base: 'px-2 py-1 -mx-2 rounded-md text-base font-semibold text-highlighted hover:bg-elevated/40 focus:bg-elevated/60 focus:ring-1 focus:ring-primary/50 transition-colors'
              }"
              data-kanban-inspector-title
              @focus="titleFocused = true"
              @blur="onTitleBlur"
              @keydown.enter.prevent="commitTitle(true)"
              @keydown.escape.stop.prevent="revertTitle"
            />

            <!-- Direct Execution / Kickoff Bar -->
            <div
              class="flex flex-wrap items-center gap-2 rounded-lg border border-default bg-elevated/40 px-2.5 py-1.5"
              data-kanban-inspector-execution
            >
              <!-- Unbound: AgentSelector + Effort + Assign/Kick off -->
              <template v-if="cw.state.value === 'unbound'">
                <AgentSelector
                  :selected-id="kickoffAgentId"
                  variant="soft"
                  color="neutral"
                  size="xs"
                  @select="onSelectKickoffAgent"
                />
                <UDropdownMenu
                  v-if="kickoffAgent?.supportsEffort"
                  :items="kickoffEffortItems"
                  :modal="false"
                  :content="{ align: 'start' }"
                >
                  <UButton
                    icon="i-lucide-brain"
                    :label="kickoffEffortLabel"
                    trailing-icon="i-lucide-chevron-down"
                    variant="soft"
                    color="neutral"
                    size="xs"
                  />
                </UDropdownMenu>

                <div class="flex-1 min-w-2" />

                <UButton
                  v-if="chatStore.currentConversationId"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-user-round-check"
                  label="Assign to chat"
                  @click="void cardMenu.assignToChat(card)"
                />
                <UButton
                  size="xs"
                  color="primary"
                  icon="i-lucide-rocket"
                  label="Kick off"
                  :loading="cardMenu.kicking.value"
                  :disabled="!kickoffAgent"
                  data-kanban-inspector-kickoff
                  @click="void onKickoff()"
                />
              </template>

              <!-- Bound: Status badge + branch + Open chat / Preview / Merge / Discard -->
              <template v-else>
                <UBadge
                  v-if="cw.badge.value"
                  :icon="cw.badge.value.icon"
                  :label="cw.badge.value.label"
                  :color="cw.badge.value.color"
                  variant="soft"
                  size="sm"
                  :ui="{
                    leadingIcon: cw.isRunning.value ? 'animate-spin motion-reduce:animate-none' : ''
                  }"
                />
                <div
                  v-if="cw.worktree.value?.branch"
                  class="flex items-center gap-1 min-w-0 max-w-56 text-xs text-muted"
                >
                  <UIcon
                    name="i-lucide-git-branch"
                    class="size-3.5 shrink-0"
                  />
                  <span class="truncate font-mono">{{ cw.worktree.value.branch }}</span>
                </div>

                <div class="flex-1 min-w-2" />

                <div class="flex flex-wrap items-center gap-1">
                  <UButton
                    v-if="cw.binding.value?.conversationId"
                    size="xs"
                    variant="soft"
                    color="neutral"
                    icon="i-lucide-messages-square"
                    label="Open chat"
                    @click="cardMenu.focusChat(card)"
                  />
                  <template v-if="cw.binding.value?.worktreeId && !cw.isChatOnly.value">
                    <UButton
                      size="xs"
                      variant="soft"
                      color="neutral"
                      icon="i-lucide-play"
                      label="Preview"
                      :disabled="worktreeActionDisabled"
                      @click="void cardMenu.preview(card)"
                    />
                    <UButton
                      size="xs"
                      variant="soft"
                      :color="cw.isMergeReady.value ? 'success' : 'neutral'"
                      icon="i-lucide-git-merge"
                      label="Merge"
                      :disabled="worktreeActionDisabled"
                      @click="cardMenu.merge(card)"
                    />
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="error"
                      icon="i-lucide-trash-2"
                      label="Discard"
                      :loading="cw.worktree.value?.status === 'discarding'"
                      :disabled="worktreeActionDisabled"
                      @click="cardMenu.deleteWorktree(card)"
                    />
                  </template>
                  <UButton
                    v-else-if="cw.isChatOnly.value"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-user-round-x"
                    label="Unassign"
                    @click="void cardMenu.unassign(card)"
                  />
                </div>
              </template>
            </div>
          </div>

          <!-- Description sub-header -->
          <div
            class="flex shrink-0 items-center justify-between gap-2 border-y border-default px-4 py-1.5"
          >
            <div class="flex items-center gap-2">
              <span class="type-section-label text-muted">Description</span>
              <UBadge
                v-if="bodyDirty"
                label="Unsaved"
                color="warning"
                variant="subtle"
                size="xs"
                data-kanban-inspector-dirty-badge
              />
            </div>

            <div class="flex items-center gap-1">
              <template v-if="editingBody">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-file-text"
                  label="Insert template"
                  data-testid="insert-body-template-btn"
                  @click="insertBodyTemplate"
                />
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :label="bodyDirty ? 'Discard' : 'Done'"
                  data-kanban-inspector-body-cancel
                  @click="cancelBodyEdit"
                />
                <UButton
                  size="xs"
                  color="primary"
                  label="Save"
                  :disabled="!bodyDirty || savingBody"
                  :loading="savingBody"
                  data-kanban-inspector-body-save
                  @click="void saveBody()"
                />
              </template>
              <template v-else>
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-pencil"
                  label="Edit"
                  data-kanban-inspector-body-edit
                  @click="startBodyEdit()"
                />
              </template>
            </div>
          </div>

          <!-- Description body: MarkdownViewer or CodeMirror 6 MarkdownEditor -->
          <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <template v-if="editingBody">
              <div
                class="absolute inset-0"
                @keydown.escape="onBodyEditorEscape"
              >
                <MarkdownEditor
                  v-model="bodyDraft"
                  @save="void saveBody()"
                />
              </div>
            </template>
            <template v-else>
              <MarkdownViewer
                v-if="hasBody"
                :content="card.body"
                compact
                class="h-full"
                @wikilink-click="onWikilinkClick"
              />
              <div
                v-else
                class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
              >
                <p class="type-supporting text-dimmed">No description yet</p>
                <div class="flex items-center gap-2">
                  <UButton
                    size="xs"
                    variant="soft"
                    color="neutral"
                    icon="i-lucide-pencil"
                    label="Add description"
                    @click="startBodyEdit()"
                  />
                  <UButton
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-file-text"
                    label="Insert template"
                    data-testid="insert-body-template-btn"
                    @click="insertBodyTemplate"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>
      </template>

      <!-- Right Pane: Properties (100% Nuxt UI primitives) -->
      <template #properties>
        <div
          class="h-full min-h-0 overflow-y-auto bg-muted/20 px-3 py-3 space-y-3"
          data-kanban-inspector-properties
        >
          <!-- Status & Priority -->
          <div class="grid grid-cols-2 gap-2">
            <UFormField
              label="Status"
              size="xs"
            >
              <USelectMenu
                :model-value="card.status"
                :items="statusItems"
                value-key="value"
                :search-input="false"
                size="xs"
                class="w-full"
                data-kanban-prop-status
                @update:model-value="onStatus"
              >
                <template #leading>
                  <UIcon
                    :name="statusMeta(card.status).icon"
                    class="size-3.5"
                    :class="statusMeta(card.status).color"
                  />
                </template>
                <template #item-leading="{ item }">
                  <UIcon
                    :name="statusMeta(item.value).icon"
                    class="size-3.5"
                    :class="statusMeta(item.value).color"
                  />
                </template>
              </USelectMenu>
            </UFormField>

            <UFormField
              label="Priority"
              size="xs"
            >
              <USelectMenu
                :model-value="card.priority"
                :items="priorityItems"
                value-key="value"
                :search-input="false"
                size="xs"
                class="w-full"
                data-kanban-prop-priority
                @update:model-value="onPriority"
              >
                <template #leading>
                  <UIcon
                    :name="priorityMeta(card.priority).icon"
                    class="size-3.5"
                    :class="priorityMeta(card.priority).color"
                  />
                </template>
                <template #item-leading="{ item }">
                  <UIcon
                    :name="priorityMeta(item.value).icon"
                    class="size-3.5"
                    :class="priorityMeta(item.value).color"
                  />
                </template>
              </USelectMenu>
            </UFormField>
          </div>

          <!-- Workstream -->
          <UFormField
            v-if="workstreamsEnabled"
            :label="workstreamConfig.typeName"
            size="xs"
          >
            <USelectMenu
              :model-value="workstreamModel"
              :items="workstreamItems"
              value-key="value"
              :filter-fields="['label', 'description', 'value']"
              :search-input="{ placeholder: 'Search…' }"
              :ui="{ viewport: 'max-h-60' }"
              size="xs"
              class="w-full"
              data-kanban-prop-workstream
              @update:model-value="onWorkstream"
            >
              <template #leading>
                <span
                  class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(cardWorkstream?.color)"
                />
              </template>
              <template #item-leading="{ item }">
                <span
                  class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(item.color)"
                />
              </template>
            </USelectMenu>
          </UFormField>

          <!-- Wired #parent-ticket parent story strip -->
          <slot name="parent-ticket">
            <div
              v-if="
                workstreamsEnabled &&
                cardWorkstream &&
                (cardWorkstream.ticket || cardWorkstream.ticketKey)
              "
              class="rounded-md border border-default bg-elevated/40 px-2.5 py-2 space-y-1"
              data-kanban-parent-ticket
            >
              <div class="flex items-center justify-between gap-1.5">
                <span class="type-micro text-dimmed uppercase tracking-wide">Parent story</span>
                <UButton
                  v-if="cardWorkstream.ticket?.hasDrift"
                  size="xs"
                  variant="subtle"
                  color="warning"
                  icon="i-lucide-git-compare-arrows"
                  label="Updated"
                  class="h-5 px-1.5"
                  @click="kanban.openDriftModal(cardWorkstream.tag)"
                />
              </div>
              <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                <template v-if="cardWorkstream.ticket">
                  <UBadge
                    :color="providerBadgeColor(cardWorkstream.ticket.provider)"
                    :icon="providerIcon(cardWorkstream.ticket.provider)"
                    :label="providerLabel(cardWorkstream.ticket.provider)"
                    variant="subtle"
                    size="xs"
                    class="shrink-0"
                  />
                  <UButton
                    variant="link"
                    color="primary"
                    size="xs"
                    trailing-icon="i-lucide-external-link"
                    :label="cardWorkstream.ticket.key || cardWorkstream.ticket.url"
                    class="min-w-0 max-w-full px-0 font-mono"
                    :ui="{ label: 'truncate' }"
                    @click="void openExternal(cardWorkstream.ticket.url)"
                  />
                  <UBadge
                    v-if="parentTicketSnapshot?.statusName"
                    :color="statusBadgeColor(parentTicketSnapshot.statusCategory)"
                    :label="parentTicketSnapshot.statusName"
                    variant="soft"
                    size="xs"
                  />
                </template>
                <UBadge
                  v-else-if="cardWorkstream.ticketKey"
                  icon="i-lucide-ticket"
                  :label="cardWorkstream.ticketKey"
                  color="neutral"
                  variant="subtle"
                  size="xs"
                  class="font-mono"
                />
              </div>
              <p
                v-if="parentTicketSnapshot?.title"
                class="type-micro text-muted line-clamp-2 break-words"
              >
                {{ parentTicketSnapshot.title }}
              </p>
            </div>
          </slot>

          <!-- Blocked switch + conditional reason -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-default">Blocked</span>
              <USwitch
                :model-value="Boolean(card.blocked)"
                size="xs"
                color="error"
                aria-label="Flag card as blocked"
                data-kanban-prop-blocked
                @update:model-value="onToggleBlocked"
              />
            </div>
            <UInput
              v-if="card.blocked"
              v-model="blockedReasonDraft"
              size="xs"
              color="error"
              variant="outline"
              aria-label="Blocker reason"
              placeholder="What is blocking this card?"
              class="w-full"
              data-kanban-prop-blocked-reason
              @blur="commitBlockedReason"
              @keydown.enter.prevent="commitBlockedReason"
              @keydown.escape.stop.prevent="
                revertInlineField(() => (blockedReasonDraft = card.blockedReason ?? ''), $event)
              "
            />
          </div>

          <!-- Labels -->
          <UFormField
            label="Labels"
            size="xs"
          >
            <UInputTags
              :model-value="card.labels"
              placeholder="Add label…"
              icon="i-lucide-tag"
              :delimiter="LABEL_DELIMITER"
              add-on-blur
              size="xs"
              class="w-full"
              data-kanban-prop-labels
              @update:model-value="onLabels"
            />
          </UFormField>

          <!-- Agent & Effort -->
          <div class="grid grid-cols-2 gap-2">
            <UFormField
              label="Agent"
              size="xs"
              :class="effortEnabled ? '' : 'col-span-2'"
            >
              <USelectMenu
                :model-value="agentModel"
                :items="agentItems"
                value-key="value"
                :filter-fields="['label', 'description', 'value']"
                :search-input="{ placeholder: 'Search agents…' }"
                :ui="{ viewport: 'max-h-60' }"
                size="xs"
                class="w-full"
                data-kanban-prop-agent
                @update:model-value="onAgent"
              >
                <template #leading>
                  <UIcon
                    :name="agentLeadingIcon"
                    class="size-3.5 text-dimmed"
                  />
                </template>
              </USelectMenu>
            </UFormField>

            <UFormField
              v-if="effortEnabled"
              label="Effort"
              size="xs"
            >
              <USelectMenu
                :model-value="effortModel"
                :items="effortItems"
                value-key="value"
                :search-input="false"
                size="xs"
                class="w-full"
                data-kanban-prop-effort
                @update:model-value="onEffort"
              />
            </UFormField>
          </div>

          <!-- Repo (multi-root workspaces or pre-populated) -->
          <UFormField
            v-if="showRepoField"
            label="Repo"
            size="xs"
          >
            <USelectMenu
              :model-value="repoModel"
              :items="repoItems"
              value-key="value"
              icon="i-lucide-folder-git-2"
              :filter-fields="['label', 'description', 'value']"
              :search-input="{ placeholder: 'Search repos…' }"
              :ui="{ viewport: 'max-h-60' }"
              size="xs"
              class="w-full"
              data-kanban-prop-repo
              @update:model-value="onRepo"
            />
          </UFormField>

          <USeparator />

          <!-- Branch (inline input + Create + Copy) -->
          <UFormField
            label="Branch"
            size="xs"
          >
            <div class="flex items-center gap-1">
              <UInput
                v-model="branchDraft"
                icon="i-lucide-git-branch"
                placeholder="feat/branch-name"
                size="xs"
                class="flex-1 min-w-0 font-mono"
                data-kanban-prop-branch
                @blur="commitBranch"
                @keydown.enter.prevent="commitBranch"
                @keydown.escape.stop.prevent="
                  revertInlineField(() => (branchDraft = card.branch ?? ''), $event)
                "
              />
              <UTooltip text="Create git branch…">
                <IconButton
                  label="Create branch"
                  icon="i-lucide-git-branch-plus"
                  size="xs"
                  variant="soft"
                  color="neutral"
                  @click="void cardMenu.createBranch(card)"
                />
              </UTooltip>
              <UTooltip :text="card.branch ? 'Copy branch name' : 'Copy suggested branch name'">
                <IconButton
                  label="Copy branch name"
                  icon="i-lucide-copy"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click="void cardMenu.copyBranchName(card)"
                />
              </UTooltip>
            </div>
          </UFormField>

          <!-- Pull Request (inline input + Open pill + Copy meta) -->
          <UFormField
            label="Pull request"
            size="xs"
            :error="prUrlError"
          >
            <div class="space-y-1.5">
              <div class="flex items-center gap-1">
                <UInput
                  v-model="prUrlDraft"
                  type="url"
                  icon="i-lucide-git-pull-request"
                  :placeholder="PR_URL_PLACEHOLDER"
                  size="xs"
                  class="flex-1 min-w-0"
                  data-kanban-prop-pr
                  @blur="commitPrUrl"
                  @keydown.enter.prevent="commitPrUrl"
                  @keydown.escape.stop.prevent="
                    revertInlineField(() => (prUrlDraft = card.prUrl ?? ''), $event)
                  "
                />
                <UTooltip text="Copy PR title & footer">
                  <IconButton
                    label="Copy PR title and footer"
                    icon="i-lucide-copy"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    @click="void cardMenu.copyPrMeta(card)"
                  />
                </UTooltip>
              </div>
              <UTooltip
                v-if="card.prUrl"
                :text="card.prUrl"
              >
                <UButton
                  :label="prLabel"
                  icon="i-lucide-git-pull-request"
                  trailing-icon="i-lucide-external-link"
                  color="primary"
                  variant="soft"
                  size="xs"
                  class="max-w-full"
                  :ui="{ label: 'truncate' }"
                  @click="openPr"
                />
              </UTooltip>
            </div>
          </UFormField>

          <!-- Wave & Ticket key -->
          <div class="grid grid-cols-2 gap-2">
            <UFormField
              label="Wave"
              size="xs"
            >
              <UInput
                v-model="waveDraft"
                icon="i-lucide-layers"
                placeholder="e.g. Wave 1"
                size="xs"
                class="w-full"
                data-kanban-prop-wave
                @blur="commitWave"
                @keydown.enter.prevent="commitWave"
                @keydown.escape.stop.prevent="
                  revertInlineField(() => (waveDraft = card.wave ?? ''), $event)
                "
              />
            </UFormField>

            <UFormField
              label="Ticket key"
              size="xs"
            >
              <UInput
                v-model="ticketKeyDraft"
                icon="i-lucide-ticket"
                placeholder="e.g. PROJ-124"
                size="xs"
                class="w-full font-mono"
                data-kanban-prop-ticket
                @blur="commitTicketKey"
                @keydown.enter.prevent="commitTicketKey"
                @keydown.escape.stop.prevent="
                  revertInlineField(() => (ticketKeyDraft = card.ticketKey ?? ''), $event)
                "
              />
            </UFormField>
          </div>

          <USeparator />

          <!-- Card Dependencies -->
          <UFormField
            label="Depends on cards"
            size="xs"
          >
            <div class="space-y-1.5">
              <USelectMenu
                :model-value="validCardDependsOn"
                :items="cardDependsOnItems"
                value-key="value"
                :filter-fields="['label', 'wsId', 'description', 'value']"
                multiple
                icon="i-lucide-link"
                :search-input="{ placeholder: 'Search cards…' }"
                :ui="{ viewport: 'max-h-60' }"
                placeholder="None"
                size="xs"
                class="w-full"
                data-kanban-prop-depends-on
                @update:model-value="onCardDependsOn"
              >
                <template #item-leading="{ item }">
                  <UBadge
                    v-if="item.wsId"
                    :color="workstreamBadgeColor(item.wsColor)"
                    variant="subtle"
                    size="xs"
                    :label="item.wsId"
                    class="shrink-0 rounded-sm"
                  />
                  <UIcon
                    v-else
                    name="i-lucide-square-dashed"
                    class="size-3.5 text-dimmed"
                  />
                </template>
              </USelectMenu>

              <div
                v-if="dependencies.length"
                class="flex flex-wrap gap-1"
              >
                <template
                  v-for="dep in dependencies"
                  :key="dep.taskId"
                >
                  <UButton
                    v-if="dep.exists"
                    size="xs"
                    variant="soft"
                    color="neutral"
                    icon="i-lucide-corner-down-right"
                    :label="dep.label"
                    class="max-w-full"
                    :ui="{ label: 'truncate' }"
                    data-kanban-dep-link
                    @click="emit('open-card', dep.taskId)"
                  />
                  <UBadge
                    v-else
                    :label="dep.label"
                    variant="subtle"
                    color="neutral"
                    size="xs"
                    class="font-mono text-dimmed"
                  />
                </template>
              </div>
            </div>
          </UFormField>

          <!-- Workstream Dependencies -->
          <UFormField
            v-if="workstreamsEnabled && dependsOnItems.length > 0"
            :label="`Depends on ${pluralTypeName}`"
            size="xs"
          >
            <USelectMenu
              :model-value="card.workstreamDependsOn ?? []"
              :items="dependsOnItems"
              value-key="value"
              :filter-fields="['label', 'description', 'value']"
              multiple
              :search-input="{ placeholder: 'Search…' }"
              :ui="{ viewport: 'max-h-60' }"
              placeholder="None"
              size="xs"
              class="w-full"
              @update:model-value="onWorkstreamDependsOn"
            >
              <template #item-leading="{ item }">
                <span
                  class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(item.color)"
                />
              </template>
            </USelectMenu>
          </UFormField>

          <USeparator />

          <!-- Timestamps & ID -->
          <dl class="space-y-1 text-xs text-dimmed">
            <div class="flex min-w-0 items-baseline gap-2">
              <dt class="w-16 shrink-0">ID</dt>
              <dd class="min-w-0 flex-1">
                <UTooltip :text="card.taskId">
                  <span class="block truncate font-mono">{{ card.taskId }}</span>
                </UTooltip>
              </dd>
            </div>
            <div
              v-if="card.workstreamId"
              class="flex min-w-0 items-baseline gap-2"
            >
              <dt class="w-16 shrink-0">Key</dt>
              <dd class="min-w-0 font-mono text-muted">{{ card.workstreamId }}</dd>
            </div>
            <div class="flex items-baseline gap-2">
              <dt class="w-16 shrink-0">Created</dt>
              <dd class="tabular-nums">{{ createdLabel }}</dd>
            </div>
            <div class="flex items-baseline gap-2">
              <dt class="w-16 shrink-0">Updated</dt>
              <dd class="tabular-nums">{{ updatedLabel }}</dd>
            </div>
          </dl>
        </div>
      </template>
    </USplitter>

    <!-- Local discard confirm modal for standalone docked tabs -->
    <UModal
      v-if="docked"
      v-model:open="localDiscardOpen"
      title="Discard changes?"
    >
      <template #body>
        <p class="text-sm text-default">You have unsaved changes in this card. Discard them?</p>
      </template>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <UButton
            variant="ghost"
            label="Keep editing"
            @click="localDiscardOpen = false"
          />
          <UButton
            color="error"
            label="Discard"
            @click="confirmLocalDiscard"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, toRef, watch } from 'vue'
import type { ContextMenuItem, DropdownMenuItem, SplitterItem } from '@nuxt/ui'
import type {
  KanbanCard,
  KanbanCardUpdate,
  KanbanColumn,
  KanbanInspectorMode,
  KanbanPriority
} from '@shared/kanban'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type { EffortLevel } from '@renderer/types'
import { errorMessage } from '@shared/errorStrategy'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { KANBAN_CARD_MENU } from '@renderer/composables/useKanbanCardMenu'
import { useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import type { WikilinkClickMeta } from '@renderer/utils/markdownWikilink'
import {
  NO_AGENT,
  NO_EFFORT,
  NO_REPO,
  NO_WORKSTREAM,
  formatKanbanTimestamp,
  useKanbanCardFields
} from '@renderer/composables/useKanbanCardFields'
import { isValidPrUrl, prPillLabel } from '@renderer/utils/kanbanMeta'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import {
  providerBadgeColor,
  providerIcon,
  providerLabel,
  statusBadgeColor
} from '@renderer/utils/trackerUi'
import { openExternal } from '@renderer/utils/openExternal'
import { notifyError } from '@renderer/utils/notifyError'
import IconButton from '@renderer/components/shared/IconButton.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import KanbanCardPopover from './KanbanCardPopover.vue'
import KanbanWorkstreamPeek from './KanbanWorkstreamPeek.vue'

const LABEL_DELIMITER = /[,\n]/
const PR_URL_PLACEHOLDER = 'https://github.com/org/repo/pull/412'
const CARD_BODY_TEMPLATE = [
  '## Business case',
  '',
  '## Acceptance criteria',
  '- [ ] ',
  '',
  '## Notes',
  ''
].join('\n')

const MIN_EDITORIAL_SIZE = 35
const MAX_EDITORIAL_SIZE = 80

const props = withDefaults(
  defineProps<{
    card: KanbanCard
    columns: KanbanColumn[]
    mode?: KanbanInspectorMode
    /** True when mounted in a standalone Dockview card tab. */
    docked?: boolean
    cardIndex?: number
    cardTotal?: number
    initialEditBody?: boolean
  }>(),
  {
    mode: 'bottom',
    docked: false,
    cardIndex: -1,
    cardTotal: 0,
    initialEditBody: false
  }
)

const emit = defineEmits<{
  close: []
  'toggle-mode': []
  step: [delta: -1 | 1]
  'dock-tab': [card: KanbanCard]
  'open-card': [taskId: string]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  'scope-changed': [scope: string]
  'edit-workstream': [tag: string]
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()
const layout = useLayoutStore()
const sidePanel = useKanbanSidePanel()
const cardMenu = inject(KANBAN_CARD_MENU)!
const { openDoc } = useWikiPanel()
const toast = useToast()

// ── Horizontal USplitter sizing (persisted, percentage-only) ───────────────
function clampEditorialSize(value: number): number {
  return Math.min(MAX_EDITORIAL_SIZE, Math.max(MIN_EDITORIAL_SIZE, Math.round(value)))
}

const storedEditorialSize = clampEditorialSize(
  Number(settingsStore.get('kanban.inspectorBodySplitSize')) || 66
)

const horizontalItems: SplitterItem[] = [
  {
    id: 'editorial',
    slot: 'editorial',
    order: 1,
    defaultSize: storedEditorialSize,
    minSize: MIN_EDITORIAL_SIZE,
    maxSize: MAX_EDITORIAL_SIZE,
    class: 'flex flex-col min-w-0 min-h-0 overflow-hidden'
  },
  {
    id: 'properties',
    slot: 'properties',
    order: 2,
    defaultSize: 100 - storedEditorialSize,
    minSize: 100 - MAX_EDITORIAL_SIZE,
    maxSize: 100 - MIN_EDITORIAL_SIZE,
    class: 'flex flex-col min-w-0 min-h-0 overflow-hidden'
  }
]

let splitSaveTimer: ReturnType<typeof setTimeout> | null = null
let lastPersistedSplit = storedEditorialSize

function onHorizontalLayout(sizes: number[]): void {
  const left = sizes[0]
  if (typeof left !== 'number' || !Number.isFinite(left)) return
  const next = clampEditorialSize(left)
  if (next === lastPersistedSplit) return
  if (splitSaveTimer) clearTimeout(splitSaveTimer)
  splitSaveTimer = setTimeout(() => {
    splitSaveTimer = null
    lastPersistedSplit = next
    void settingsStore.set('kanban.inspectorBodySplitSize', next)
  }, 200)
}

onUnmounted(() => {
  if (splitSaveTimer) clearTimeout(splitSaveTimer)
})

// ── Shared card fields composable ──────────────────────────────────────────
const {
  statusItems,
  statusMeta,
  priorityItems,
  priorityMeta,
  workstreamsEnabled,
  workstreamConfig,
  pluralTypeName,
  workstreamItems,
  dependsOnItems,
  cardDependsOnItems,
  agentItems,
  agentLeadingIcon,
  effortItems,
  effortEnabled,
  isMultiRoot,
  repoItems,
  acceptsStoredEffort
} = useKanbanCardFields({
  columns: () => props.columns,
  taskId: () => props.card.taskId,
  workstream: () => props.card.workstream ?? '',
  agentId: () => props.card.agent ?? '',
  repo: () => props.card.repo ?? ''
})

// ── Worktree / Kickoff bar ─────────────────────────────────────────────────
const cw = useCardWorktree(toRef(() => props.card.taskId))
const worktreeActionDisabled = computed(
  () => !cw.worktree.value || cw.worktree.value.status === 'discarding'
)

const kickoffAgentId = ref<string | null>(props.card.agent ?? chatStore.selectedAgent?.id ?? null)
const kickoffEffort = ref<EffortLevel | null>(props.card.effort ?? chatStore.selectedEffort ?? null)

const kickoffAgent = computed(() => cardMenu.resolveKickoffAgent(kickoffAgentId.value))
const kickoffEffortLabel = computed(() => cardMenu.effortLabelFor(kickoffEffort.value))

function asDropdown(items: ContextMenuItem[][]): DropdownMenuItem[][] {
  return items as DropdownMenuItem[][]
}

const kickoffEffortItems = computed(() =>
  asDropdown(
    cardMenu.effortPickerItems(kickoffAgent.value, kickoffEffort.value, (value) => {
      kickoffEffort.value = value
    })
  )
)

function onSelectKickoffAgent(id: string): void {
  kickoffAgentId.value = id
  const agent = cardMenu.resolveKickoffAgent(id)
  if (
    kickoffEffort.value &&
    (!agent?.supportsEffort ||
      (agent.brand !== 'claude' &&
        (kickoffEffort.value === 'max' || kickoffEffort.value === 'ultracode')))
  ) {
    kickoffEffort.value = null
  }
}

async function onKickoff(): Promise<void> {
  const agent = kickoffAgent.value
  if (!agent) return
  await cardMenu.kickoff(props.card, {
    agent,
    effort: kickoffEffort.value,
    force: false
  })
}

watch(
  () => [props.card.taskId, props.card.agent, props.card.effort] as const,
  () => {
    kickoffAgentId.value = props.card.agent ?? chatStore.selectedAgent?.id ?? null
    kickoffEffort.value = props.card.effort ?? chatStore.selectedEffort ?? null
  }
)

// ── Serialized inline commit helper ────────────────────────────────────────
let queue: Promise<void> = Promise.resolve()

function commit(title: string, run: () => Promise<unknown>): void {
  queue = queue.then(async () => {
    try {
      await run()
    } catch (error) {
      notifyError({
        title,
        error,
        description: `${errorMessage(error)} Try again.`
      })
    }
  })
}

// ── Inline Title editing ───────────────────────────────────────────────────
const titleDraft = ref(props.card.title)
const titleFocused = ref(false)
const titleInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

watch(
  () => [props.card.taskId, props.card.title] as const,
  ([, nextTitle], prev) => {
    const cardChanged = !prev || prev[0] !== props.card.taskId
    if (cardChanged || !titleFocused.value) {
      titleDraft.value = nextTitle
    }
  }
)

function commitTitle(blurAfter = false): void {
  const trimmed = titleDraft.value.trim()
  if (!trimmed) {
    titleDraft.value = props.card.title
  } else if (trimmed !== props.card.title) {
    const taskId = props.card.taskId
    commit('Could not update title', () => kanban.updateCard(taskId, { title: trimmed }))
  }
  if (blurAfter) {
    titleInputRef.value?.inputRef?.blur()
  }
}

function onTitleBlur(): void {
  titleFocused.value = false
  commitTitle(false)
}

const inspectorRootRef = ref<HTMLElement | null>(null)

function blurToInspector(target?: EventTarget | HTMLElement | null): void {
  if (target instanceof HTMLElement) {
    target.blur()
  }
  inspectorRootRef.value?.focus({ preventScroll: true })
}

function revertInlineField(reset: () => void, e: KeyboardEvent): void {
  reset()
  blurToInspector(e.target)
}

function revertTitle(): void {
  titleDraft.value = props.card.title
  blurToInspector(titleInputRef.value?.inputRef)
}

// ── Description: MarkdownViewer ↔ CodeMirror MarkdownEditor + Dirty Guard ──
const editingBody = ref(Boolean(props.initialEditBody))
const bodyDraft = ref(props.card.body)
const savingBody = ref(false)
const localDiscardOpen = ref(false)

const hasBody = computed(() => props.card.body.trim().length > 0)
const bodyDirty = computed(() => editingBody.value && bodyDraft.value !== props.card.body)

watch(
  () => props.card.taskId,
  () => {
    editingBody.value = Boolean(props.initialEditBody)
    bodyDraft.value = props.card.body
  }
)

watch(
  () => props.card.body,
  (nextBody) => {
    if (!bodyDirty.value) {
      bodyDraft.value = nextBody
    }
  }
)

function startBodyEdit(): void {
  bodyDraft.value = props.card.body
  editingBody.value = true
}

function insertBodyTemplate(): void {
  if (!editingBody.value) {
    bodyDraft.value = props.card.body
    editingBody.value = true
  }
  if (!bodyDraft.value.trim()) {
    bodyDraft.value = CARD_BODY_TEMPLATE
  } else {
    bodyDraft.value = `${bodyDraft.value.trimEnd()}\n\n${CARD_BODY_TEMPLATE}`
  }
}

async function saveBody(): Promise<void> {
  if (!bodyDirty.value || savingBody.value) return
  savingBody.value = true
  const taskId = props.card.taskId
  const nextBody = bodyDraft.value
  try {
    await kanban.updateCard(taskId, { body: nextBody })
    editingBody.value = false
    toast.add({
      title: 'Card saved',
      icon: 'i-lucide-check',
      color: 'success'
    })
  } catch (error) {
    notifyError({ title: 'Could not save description', error })
  } finally {
    savingBody.value = false
  }
}

function confirmLocalDiscard(): void {
  localDiscardOpen.value = false
  bodyDraft.value = props.card.body
  editingBody.value = false
}

function onBodyEditorEscape(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  e.preventDefault()
  e.stopPropagation()
  cancelBodyEdit()
  if (!editingBody.value) {
    inspectorRootRef.value?.focus({ preventScroll: true })
  }
}

function cancelBodyEdit(): void {
  if (!bodyDirty.value) {
    editingBody.value = false
    return
  }
  if (props.docked) {
    localDiscardOpen.value = true
    return
  }
  sidePanel.guardDirty(() => {
    bodyDraft.value = props.card.body
    editingBody.value = false
  })
}

function onWikilinkClick(target: string, meta?: WikilinkClickMeta): void {
  const byId =
    kanban.cardByTaskId(target) ??
    kanban.allCards.find((c) => c.workstreamId?.toLowerCase() === target.toLowerCase())
  if (byId) {
    // Middle-click (Q5) opens the card as its own tab instead of swapping this one.
    if (meta?.aux) layout.openKanbanCardPanel(byId.taskId, byId.title)
    else emit('open-card', byId.taskId)
    return
  }
  openDoc(target, { newPanel: meta?.aux?.newPanel })
}

onMounted(() => {
  if (!props.docked) {
    sidePanel.registerDirty(bodyDirty)
  }
})

onUnmounted(() => {
  if (!props.docked) {
    sidePanel.registerDirty(ref(false))
  }
})

defineExpose({
  startBodyEdit,
  isDirty: bodyDirty
})

// ── Properties state & handlers ────────────────────────────────────────────
const cardWorkstream = computed(() => kanban.workstreamByTag(props.card.workstream))
const parentTicketSnapshot = computed(() =>
  cardWorkstream.value ? kanban.ticketSnapshotFor(cardWorkstream.value.tag)?.current : undefined
)

const workstreamModel = computed(() => props.card.workstream || NO_WORKSTREAM)
const agentModel = computed(() => props.card.agent || NO_AGENT)
const effortModel = computed(() => props.card.effort || NO_EFFORT)
const showRepoField = computed(() => isMultiRoot.value || !!props.card.repo)
const repoModel = computed(() => props.card.repo || NO_REPO)
const prLabel = computed(() => (props.card.prUrl ? prPillLabel(props.card.prUrl) : ''))
const createdLabel = computed(() => formatKanbanTimestamp(props.card.created))
const updatedLabel = computed(() => formatKanbanTimestamp(props.card.updated))

const blockedReasonDraft = ref(props.card.blockedReason ?? '')
const branchDraft = ref(props.card.branch ?? '')
const prUrlDraft = ref(props.card.prUrl ?? '')
const waveDraft = ref(props.card.wave ?? '')
const ticketKeyDraft = ref(props.card.ticketKey ?? '')

watch(
  () => [
    props.card.taskId,
    props.card.blockedReason,
    props.card.branch,
    props.card.prUrl,
    props.card.wave,
    props.card.ticketKey
  ],
  () => {
    blockedReasonDraft.value = props.card.blockedReason ?? ''
    branchDraft.value = props.card.branch ?? ''
    prUrlDraft.value = props.card.prUrl ?? ''
    waveDraft.value = props.card.wave ?? ''
    ticketKeyDraft.value = props.card.ticketKey ?? ''
  }
)

const prUrlError = computed(() => {
  const raw = prUrlDraft.value.trim()
  if (!raw) return undefined
  return isValidPrUrl(raw) ? undefined : 'Enter a valid http:// or https:// URL'
})

const validCardDependsOn = computed(() =>
  (props.card.dependsOn ?? []).filter(
    (id) => id !== props.card.taskId && Boolean(kanban.cardByTaskId(id))
  )
)

const dependencies = computed(() =>
  (props.card.dependsOn ?? []).map((id) => {
    const dep = kanban.cardByTaskId(id)
    if (!dep) return { taskId: id, label: id, exists: false }
    const label = dep.workstreamId ? `${dep.workstreamId} · ${dep.title}` : dep.title
    return { taskId: id, label, exists: true }
  })
)

function onStatus(value: unknown): void {
  if (typeof value !== 'string' || !value || value === props.card.status) return
  const taskId = props.card.taskId
  commit('Could not update status', () => kanban.moveCard(taskId, value))
}

function onPriority(value: unknown): void {
  const match = priorityItems.find((item) => item.value === value)
  if (!match || match.value === props.card.priority) return
  const taskId = props.card.taskId
  const priority: KanbanPriority = match.value
  commit('Could not update priority', () => kanban.updateCard(taskId, { priority }))
}

function onWorkstream(value: unknown): void {
  if (typeof value !== 'string') return
  const tag = value === NO_WORKSTREAM ? '' : value
  if (tag === (props.card.workstream ?? '')) return
  const patch: KanbanCardUpdate = { workstream: tag }
  if (tag && props.card.workstreamDependsOn?.includes(tag)) {
    patch.workstreamDependsOn = props.card.workstreamDependsOn.filter((entry) => entry !== tag)
  }
  const taskId = props.card.taskId
  const typeName = workstreamConfig.value.typeName.toLowerCase()
  commit(`Could not update ${typeName}`, async () => {
    await kanban.updateCard(taskId, patch)
    if (tag) kanban.setLastUsedWorkstream(tag)
  })
}

function onToggleBlocked(next: boolean): void {
  if (next === Boolean(props.card.blocked)) return
  const taskId = props.card.taskId
  const patch: KanbanCardUpdate = next ? { blocked: true } : { blocked: false, blockedReason: '' }
  commit(next ? 'Could not flag card as blocked' : 'Could not unblock card', () =>
    kanban.updateCard(taskId, patch)
  )
}

function commitBlockedReason(): void {
  const next = blockedReasonDraft.value.trim()
  if (next === (props.card.blockedReason ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update blocker reason', () =>
    kanban.updateCard(taskId, { blockedReason: next })
  )
}

function onLabels(value: unknown): void {
  const raw = Array.isArray(value) ? value : []
  const seen = new Set<string>()
  const labels: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    labels.push(trimmed)
  }
  const prev = props.card.labels
  if (labels.length === prev.length && labels.every((l, i) => l === prev[i])) return
  const taskId = props.card.taskId
  commit('Could not update labels', () => kanban.updateCard(taskId, { labels }))
}

function onAgent(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_AGENT ? '' : value
  if (next === (props.card.agent ?? '')) return
  const patch: KanbanCardUpdate = { agent: next }
  if (props.card.effort && !acceptsStoredEffort(next, props.card.effort)) {
    patch.effort = '' as ReasoningEffort
  }
  const taskId = props.card.taskId
  commit('Could not update agent', () => kanban.updateCard(taskId, patch))
}

function onEffort(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_EFFORT ? '' : value
  if (next === (props.card.effort ?? '')) return
  if (next && !effortItems.value.some((item) => item.value === next)) return
  const taskId = props.card.taskId
  commit('Could not update effort', () =>
    kanban.updateCard(taskId, { effort: (next || '') as ReasoningEffort })
  )
}

function onRepo(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_REPO ? '' : value
  if (next === (props.card.repo ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update repo', () => kanban.updateCard(taskId, { repo: next }))
}

function commitBranch(): void {
  const next = branchDraft.value.trim()
  if (next === (props.card.branch ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update branch', () => kanban.updateCard(taskId, { branch: next }))
}

function commitPrUrl(): void {
  const next = prUrlDraft.value.trim()
  if (next && !isValidPrUrl(next)) return
  if (next === (props.card.prUrl ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update pull request URL', () => kanban.updateCard(taskId, { prUrl: next }))
}

function openPr(): void {
  if (props.card.prUrl) void openExternal(props.card.prUrl)
}

function commitWave(): void {
  const next = waveDraft.value.trim()
  if (next === (props.card.wave ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update wave', () => kanban.updateCard(taskId, { wave: next }))
}

function commitTicketKey(): void {
  const next = ticketKeyDraft.value.trim()
  if (next === (props.card.ticketKey ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update ticket key', () => kanban.updateCard(taskId, { ticketKey: next }))
}

function onCardDependsOn(value: unknown): void {
  const raw = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  const next = [...new Set(raw)].filter((id) => id !== props.card.taskId)
  const prev = props.card.dependsOn ?? []
  if (next.length === prev.length && next.every((id, i) => id === prev[i])) return
  const taskId = props.card.taskId
  commit('Could not update dependencies', () => kanban.updateCard(taskId, { dependsOn: next }))
}

function onWorkstreamDependsOn(value: unknown): void {
  const raw = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  const next = [...new Set(raw)].filter((tag) => tag !== props.card.workstream)
  const prev = props.card.workstreamDependsOn ?? []
  if (next.length === prev.length && next.every((t, i) => t === prev[i])) return
  const taskId = props.card.taskId
  commit(`Could not update ${pluralTypeName.value}`, () =>
    kanban.updateCard(taskId, { workstreamDependsOn: next })
  )
}
</script>
