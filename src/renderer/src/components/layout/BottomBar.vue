<template>
  <!-- The window's footer landmark (role contentinfo): plan usage, waiting
       chats and the widget triggers. -->
  <footer
    class="fx-footer fixed bottom-0 inset-x-0 z-20 flex h-6 min-h-6 items-center gap-1 border-t border-default bg-canvas px-3 spaced:border-t-0 spaced:bg-transparent text-xs text-muted"
  >
    <!-- Left: always-visible plan usage per signed-in provider. -->
    <BottomBarPlanUsage />
    <div class="ml-auto" />
    <!-- Active Mission targeting this space: opens floating SideChat on its milestone or jumps to Hub. -->
    <UTooltip
      v-if="primarySpaceMission"
      :text="`Active Mission: ${primarySpaceMission.title}`"
    >
      <UButton
        icon="i-tabler-target-arrow"
        :label="`Mission · ${primarySpaceMission.title}`"
        size="2xs"
        variant="ghost"
        color="primary"
        class="max-w-52"
        :ui="{ label: 'truncate' }"
        data-bottom-bar-mission-chip
        @click="openSpaceMission(primarySpaceMission)"
      />
    </UTooltip>
    <!-- The active repo's newest check run; opens Checks. -->
    <CheckRunChip
      v-if="checks.activeRepoRun"
      :run="checks.activeRepoRun"
      size="xs"
    />
    <!-- Global attention: background conversations awaiting a permission or question. Reuses the
         run-card focus path, a single indicator, not a second notification center. -->
    <UTooltip
      v-if="needsInputCount > 0"
      :text="`${needsInputCount} conversation${needsInputCount === 1 ? '' : 's'} waiting for your response`"
    >
      <button
        type="button"
        class="flex items-center gap-1.5 rounded px-1.5 text-warning hover:bg-warning/10 transition-colors cursor-pointer"
        :aria-label="`${needsInputCount} waiting — conversations waiting for your response`"
        @click="focusNeedsInput"
      >
        <span class="relative flex size-2 shrink-0">
          <span
            class="absolute inline-flex size-full rounded-full bg-warning opacity-75 animate-ping"
          />
          <span class="relative inline-flex size-2 rounded-full bg-warning" />
        </span>
        <span class="tabular-nums font-medium">{{ needsInputCount }} waiting</span>
      </button>
    </UTooltip>
    <!-- Global attention: agent accounts that are signed out, with a sign-in
         shortcut per brand. -->
    <UPopover v-if="signedOut.length > 0">
      <UTooltip :text="signedOutTitle">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded px-1.5 text-warning hover:bg-warning/10 transition-colors cursor-pointer"
          :aria-label="`${signedOutLabel} — signed-out agent accounts`"
        >
          <UIcon
            name="i-tabler-login"
            class="size-3.5"
          />
          <span class="font-medium">{{ signedOutLabel }}</span>
        </button>
      </UTooltip>
      <template #content>
        <div class="w-72 space-y-2 p-3 text-xs">
          <div
            v-for="account in signedOut"
            :key="account.brand"
            class="flex items-center gap-2"
          >
            <UIcon
              :name="account.icon"
              class="size-3.5 shrink-0"
            />
            <span class="flex-1 truncate font-medium">{{ account.label }}</span>
            <UButton
              :label="account.signIn.kind === 'api-key' ? 'Add key' : 'Sign in'"
              size="xs"
              color="warning"
              variant="subtle"
              @click="signIn(account.brand)"
            />
          </div>
          <div class="border-t border-default pt-2">
            <UButton
              label="All accounts"
              size="xs"
              variant="link"
              color="neutral"
              trailing-icon="i-tabler-arrow-right"
              @click="openSettingsAt({ section: 'providers' })"
            />
          </div>
        </div>
      </template>
    </UPopover>
    <WidgetHost />
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { isMilestoneActiveInSpace, useMissionsStore } from '@renderer/stores/missions'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { notifyError } from '@renderer/utils/notifyError'
import type { MissionWithMilestones } from '@shared/missions'
import WidgetHost from './WidgetHost.vue'
import BottomBarPlanUsage from './BottomBarPlanUsage.vue'
import CheckRunChip from '@renderer/components/shared/CheckRunChip.vue'
import { useChecksStore } from '@renderer/stores/checks'

const checks = useChecksStore()

const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const missionsStore = useMissionsStore()
missionsStore.ensureLoaded()
const sideChat = useHubSideChat()
const spacesStrip = useSpacesStrip()

const spaceMissions = computed(() => missionsStore.activeMissionsForSpace(shownSpaceId.value))
const primarySpaceMission = computed(() => spaceMissions.value[0] ?? null)

function openSpaceMission(mission: MissionWithMilestones): void {
  const spaceId = shownSpaceId.value
  const milestone = spaceId
    ? mission.milestones.find((ms) => isMilestoneActiveInSpace(ms, spaceId))
    : null
  if (spaceId && milestone) {
    sideChat.openSpace(spaceId, milestone.childChatId)
    return
  }
  spacesStrip.goHub()
  useHubNewProject().close()
  chatStore
    .switchConversation(mission.conversationId)
    .catch((err) => notifyError({ title: "Couldn't open the Mission thread", error: err }))
}
const needsInputCount = computed(() => chatStore.conversationsNeedingInput.length)
function focusNeedsInput(): void {
  const id = chatStore.conversationsNeedingInput[0]
  if (id) void layoutStore.showConversationPanel(id)
}

const { signedOut, signIn } = useProviderAccounts()
const signedOutLabel = computed(() =>
  signedOut.value.length === 1
    ? `${signedOut.value[0].label} signed out`
    : `${signedOut.value.length} signed out`
)
const signedOutTitle = computed(
  () => `Signed out of ${signedOut.value.map((a) => a.label).join(', ')} — click to sign in`
)
</script>
