<template>
  <SettingsSection section="familiar">
    <div class="space-y-6">
      <UFormField
        v-show="vis('familiar.enabled')"
        :label="label('familiar.enabled')"
        description="Run Familiar, the always-on agent that works your directives in the background, inside its own worktrees, and asks before any outward action. Turning it off parks running runs and keeps everything it has stored."
      >
        <template #hint>
          <SettingTierBadge setting-key="familiar.enabled" />
        </template>
        <div class="flex items-center gap-3">
          <USwitch v-model="familiarEnabled" />
          <UBadge
            v-if="status"
            :label="status.running ? 'Running' : 'Off'"
            :color="status.running ? 'success' : 'neutral'"
            variant="subtle"
          />
        </div>
      </UFormField>

      <UAlert
        v-if="status?.error"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Familiar couldn't start"
        :description="`${status.error}. Turn it off and on again to retry.`"
      />

      <UFormField
        v-show="vis('familiar.name')"
        :label="label('familiar.name')"
        description="The name you gave your Familiar. It shows on its runs, chips and notices."
      >
        <UInput
          :model-value="familiarName"
          placeholder="Name"
          class="w-64"
          @change="setText('familiar.name', $event)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.role')"
        :label="label('familiar.role')"
        description="One line on what your Familiar is for. It opens every run prompt, ahead of the directive's brief."
      >
        <UTextarea
          :model-value="familiarRole"
          placeholder="Keeps my side projects moving while I'm at work"
          :rows="2"
          :maxrows="6"
          autoresize
          class="w-full"
          @change="setText('familiar.role', $event)"
        />
      </UFormField>

      <!-- Not a settings key: the look is identity, kept in Familiar's store (spec-familiar-avatar §9) -->
      <UFormField
        v-show="!filter"
        id="familiar-avatar"
        label="Avatar"
        description="What your Familiar looks like in its panel, the Summary feed and its name colour. Pick an animal, then its fur, tone and accent: the eyes on a cat or fox, another part on the rest. The menu under the preview shows it in each mood."
        class="scroll-mt-4"
      >
        <FamiliarAvatarPicker />
      </UFormField>

      <UFormField
        v-show="vis('familiar.maxConcurrentRuns')"
        :label="label('familiar.maxConcurrentRuns')"
        description="The most runs Familiar works at once across all project accesses. A project still gets one writer at a time. Default: 2"
      >
        <UInput
          :model-value="maxConcurrentRuns"
          type="number"
          :min="1"
          :max="8"
          :step="1"
          class="w-32"
          @update:model-value="setNumber('familiar.maxConcurrentRuns', $event, 1, 8, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.defaultDailyCapUsd')"
        :label="label('familiar.defaultDailyCapUsd')"
        description="Paid HTTP spend each project access may draw per day unless its allowance says otherwise. Going over asks you first. Subscription brands follow their quota reserve instead. Default: $1.00"
      >
        <UInput
          :model-value="defaultDailyCapUsd"
          type="number"
          :min="0"
          :max="100"
          :step="0.5"
          class="w-32"
          @update:model-value="setNumber('familiar.defaultDailyCapUsd', $event, 0, 100, false)"
        >
          <template #leading>
            <span class="text-muted text-sm">$</span>
          </template>
        </UInput>
      </UFormField>

      <UFormField
        v-show="vis('familiar.runTimeoutMinutes')"
        :label="label('familiar.runTimeoutMinutes')"
        description="Wall-clock limit for one run unless its project access says otherwise. A run that hits it gets one safe retry. Default: 10"
      >
        <UInput
          :model-value="runTimeoutMinutes"
          type="number"
          :min="1"
          :max="120"
          :step="1"
          class="w-32"
          @update:model-value="setNumber('familiar.runTimeoutMinutes', $event, 1, 120, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.approvalExpiryHours')"
        :label="label('familiar.approvalExpiryHours')"
        description="How long an approval waits for you. After that it expires, and its run stays waiting until you resume or discard it. Default: 48"
      >
        <UInput
          :model-value="approvalExpiryHours"
          type="number"
          :min="1"
          :max="336"
          :step="1"
          class="w-32"
          @update:model-value="setNumber('familiar.approvalExpiryHours', $event, 1, 336, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.maxApprovalResumes')"
        :label="label('familiar.maxApprovalResumes')"
        description="How many times in a row approving a run may resume it on its own. A run that asks for approval again on every resume parks after this, keeping what you approved, until you resume it. Default: 3"
      >
        <UInput
          :model-value="maxApprovalResumes"
          type="number"
          :min="1"
          :max="20"
          :step="1"
          class="w-32"
          @update:model-value="setNumber('familiar.maxApprovalResumes', $event, 1, 20, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('notifications.os.familiar')"
        :label="label('notifications.os.familiar')"
        description="While no Kleron window is focused, raise an OS notification for Familiar's other notices, such as the brief being ready. Approvals and blocked runs follow Desktop: Needs Your Input. While Kleron is focused, these show as toasts either way."
      >
        <USwitch v-model="desktopNotifications" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.closeToTray')"
        :label="label('familiar.closeToTray')"
        description="Closing the window hides it to the tray (the menu bar on macOS), so Familiar keeps working. Quit from the tray menu. Off: closing the window quits, as it does with Familiar off."
      >
        <USwitch v-model="closeToTray" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.startAtLogin')"
        :label="label('familiar.startAtLogin')"
        description="Start Kleron hidden when you log in, so Familiar runs without you opening it. Turning Familiar off removes the login item."
      >
        <div class="space-y-3">
          <USwitch v-model="startAtLogin" />
          <UAlert
            v-if="startAtLogin && loginItem?.error"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            title="Kleron isn't set to start at login"
            :description="loginItem.error"
          />
          <UAlert
            v-else-if="startAtLogin && loginItem?.hint"
            color="neutral"
            variant="subtle"
            icon="i-lucide-info"
            title="Your session may skip XDG autostart"
            :actions="[{ label: 'Copy line', icon: 'i-lucide-copy', onClick: copyHint }]"
          >
            <template #description>
              Kleron added an autostart entry, but this session doesn't look like it runs them.
              Hyprland or Sway started without uwsm don't. Start them through uwsm, or add this line
              to your compositor config:
              <code class="mt-1 block font-mono break-all">{{ loginItem.hint }}</code>
            </template>
          </UAlert>
        </div>
      </UFormField>

      <UFormField
        v-show="vis('familiar.keepAwake')"
        :label="label('familiar.keepAwake')"
        description="Stop the machine idling to sleep while it's plugged in, and on battery while a run is active or a schedule is due within 5 minutes. The display can still sleep, and closing the lid or choosing Sleep always works: missed schedules catch up when it wakes."
      >
        <USwitch v-model="keepAwake" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.brief.enabled')"
        id="familiar-brief"
        class="scroll-mt-4"
        :label="label('familiar.brief.enabled')"
        description="Write one page each morning on what Familiar did, what waits on you, and what it found. It lives in the Brief tab and never lands in a repo unless you export it. Off: missed briefs are skipped, not caught up."
      >
        <USwitch v-model="briefEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.brief.time')"
        :label="label('familiar.brief.time')"
        description="When the brief is written, in this machine's timezone. A brief missed while the machine slept or Kleron was closed is written once when it's back. Default: 08:00"
      >
        <UInput
          :model-value="briefTime"
          type="time"
          class="w-32"
          :disabled="!briefEnabled"
          @change="setBriefTime"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.brief.weekdays')"
        :label="label('familiar.brief.weekdays')"
        description="The days a brief is written. Default: Monday to Friday"
      >
        <UCheckboxGroup
          v-model="briefWeekdays"
          :items="WEEKDAY_ITEMS"
          orientation="horizontal"
          :disabled="!briefEnabled"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.catalogRefresh.enabled')"
        id="familiar-catalog-refresh"
        class="scroll-mt-4"
        :label="label('familiar.catalogRefresh.enabled')"
        description="Each Monday at 07:30, re-read the OpenRouter, Vercel AI Gateway, Ollama and Kiro model lists and put new, retired and repriced models in the brief. A notice says when a model your routing profiles, directives or cards use is retired or moves 20% or more in price. It never changes your settings: the fix stays yours. A missed refresh runs once when the machine is back."
      >
        <USwitch v-model="catalogRefresh" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.linkPreviews.enabled')"
        :label="label('familiar.linkPreviews.enabled')"
        description="Show the title and thumbnail of each link on Familiar's cards. Kleron fetches the page once per link and keeps the thumbnail with Familiar's card images. The page's text is only shown to you, never given to an agent. Off, links stay plain rows and nothing is fetched."
      >
        <USwitch v-model="linkPreviews" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.timeline.liveDefault')"
        :label="label('familiar.timeline.liveDefault')"
        description="While a run is working, its timeline in the Runs tab adds new events as they arrive. Off starts each timeline paused: new events are counted, and you show them with a click. The Live switch on the timeline changes it for that run."
      >
        <USwitch v-model="timelineLive" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.summary.hostFallback')"
        :label="label('familiar.summary.hostFallback')"
        description="When a run's agent doesn't explain itself, a cheap model writes the card for it from the run's goal and recent activity: an approval queued with no why, a run that stopped without a report, or one that's been quiet too long. The card shows it was summarized. Its spend counts against the daily cap; with no model reachable, the card keeps Familiar's own plain text."
      >
        <USwitch v-model="hostFallback" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.summary.quietMinutes')"
        :label="label('familiar.summary.quietMinutes')"
        description="How long a working run may go without a report before a fallback summary is written. Another one follows only after new activity and another quiet spell. Default: 15"
      >
        <UInput
          :model-value="quietMinutes"
          type="number"
          :min="5"
          :max="240"
          :step="5"
          :disabled="!hostFallback"
          class="w-32"
          @update:model-value="setNumber('familiar.summary.quietMinutes', $event, 5, 240, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.filing.timeoutMs')"
        :label="label('familiar.filing.timeoutMs')"
        description="A request you don't pin to a directive is filed by Familiar's supervisor, your directives' match rules, or Jev. This is how long it waits for Jev's pick, in milliseconds, before the default directive takes the request. Without Jev keys the default takes it at once. Default: 8000"
      >
        <UInput
          :model-value="filingTimeoutMs"
          type="number"
          :min="1000"
          :max="30000"
          :step="500"
          class="w-32"
          @update:model-value="setNumber('familiar.filing.timeoutMs', $event, 1000, 30000, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.events.dailyCap')"
        :label="label('familiar.events.dailyCap')"
        description='Event sources, such as CI failures on Familiar&apos;s PRs, are switched on per project access. Each may open this many requests a day per access; past it, the rest fold into one "N more" request for the day. Default: 10'
      >
        <UInput
          :model-value="eventsDailyCap"
          type="number"
          :min="1"
          :max="100"
          :step="1"
          class="w-32"
          @update:model-value="setNumber('familiar.events.dailyCap', $event, 1, 100, true)"
        />
      </UFormField>

      <UFormField
        v-show="vis('familiar.githubToken')"
        :label="label('familiar.githubToken')"
        description="Used by Familiar's own GitHub checks when `gh auth token` has none. It's never given to the agent: approved pushes and PRs use your own git and gh sign-in, and a run that may push is blocked until `gh auth status` passes. Never shown back after save."
      >
        <SecretInput secret-key="familiar.githubToken" />
      </UFormField>
    </div>

    <!-- Workstreams Familiar owns (spec-familiar-chains) -->
    <div v-show="anyVis(...CHAIN_KEYS)">
      <USeparator class="my-6" />
      <p class="type-section-label text-muted mb-4">Chains</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('familiar.chain.checkTimeoutMinutes')"
          :label="label('familiar.chain.checkTimeoutMinutes')"
          description="How long each of a project access's checks may run when Familiar verifies a workstream step. A check that runs longer is stopped and fails the step. Default: 15"
        >
          <UInput
            :model-value="checkTimeoutMinutes"
            type="number"
            :min="1"
            :max="120"
            :step="1"
            class="w-32"
            @update:model-value="
              setNumber('familiar.chain.checkTimeoutMinutes', $event, 1, 120, true)
            "
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.chain.retries')"
          :label="label('familiar.chain.retries')"
          description="How many fresh attempts a failed workstream step gets, each told why the last one failed. After that the chain stops and waits for you in the inbox. Default: 1"
        >
          <UInput
            :model-value="chainRetries"
            type="number"
            :min="0"
            :max="3"
            :step="1"
            class="w-32"
            @update:model-value="setNumber('familiar.chain.retries', $event, 0, 3, true)"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.chain.maxCoordinatorTurns')"
          :label="label('familiar.chain.maxCoordinatorTurns')"
          description="How many short coordinator turns one landing may spend deciding what to do after a step fails twice or landing hits a conflict. After that the chain stops and waits for you in the inbox. Default: 3"
        >
          <UInput
            :model-value="maxCoordinatorTurns"
            type="number"
            :min="0"
            :max="10"
            :step="1"
            class="w-32"
            @update:model-value="
              setNumber('familiar.chain.maxCoordinatorTurns', $event, 0, 10, true)
            "
          />
        </UFormField>
      </div>
    </div>

    <!-- The ntfy push relay (spec-familiar-p3 P9) -->
    <div v-show="anyVis(...PUSH_KEYS)">
      <USeparator class="my-6" />
      <p class="type-section-label text-muted mb-4">Push</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('familiar.push.enabled')"
          :label="label('familiar.push.enabled')"
          description="Send Familiar's notices to your phone through ntfy or a relay that speaks its API, whether the window is open or not. Pushes carry a title and a count of what waits on you, never bodies, diffs or file names. Approving still happens in Kleron. A project access can opt out in its form."
        >
          <USwitch v-model="pushEnabled" />
        </UFormField>

        <UFormField
          v-show="anyVis(...PUSH_EVENT_KEYS)"
          label="Send"
          description="Which notices push. Approvals arrive at high priority."
        >
          <div class="mt-1 flex flex-col gap-3">
            <USwitch
              v-for="item in PUSH_EVENT_ITEMS"
              v-show="vis(item.key)"
              :key="item.key"
              :model-value="settingsStore.get(item.key) as boolean"
              :label="item.label"
              :disabled="!pushEnabled"
              @update:model-value="(on: boolean) => save(item.key, on).catch(() => {})"
            />
          </div>
        </UFormField>

        <UFormField
          v-show="vis('familiar.push.server')"
          :label="label('familiar.push.server')"
          description="The relay to publish to. Leave it empty for https://ntfy.sh, or give your own ntfy server's address. Never shown back after save."
        >
          <SecretInput
            secret-key="familiar.push.server"
            placeholder="https://ntfy.sh"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.push.topic')"
          :label="label('familiar.push.topic')"
          description="The topic your phone's ntfy app subscribes to. On a public server anyone who knows it can read it, so pick one that's hard to guess. Never shown back after save."
        >
          <SecretInput
            secret-key="familiar.push.topic"
            placeholder="kleron-a-long-random-name"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.push.token')"
          :label="label('familiar.push.token')"
          description="Only for a relay that needs one: sent as a bearer token. Never shown back after save."
        >
          <SecretInput
            secret-key="familiar.push.token"
            placeholder="Paste access token"
          />
        </UFormField>

        <UFormField
          v-show="!filter"
          label="Test"
          description="Send one push with the saved server and topic, even while push is off, to check your phone gets it."
        >
          <UButton
            label="Send test"
            icon="i-lucide-send"
            color="neutral"
            variant="subtle"
            :loading="testing"
            @click="sendTest"
          />
        </UFormField>
      </div>
    </div>

    <!-- The chat app connector (spec-familiar-connectors §3.5, §5) -->
    <div
      v-show="anyVis(...CHAT_KEYS)"
      :id="CHAT_APP_ANCHOR"
      class="scroll-mt-4"
    >
      <USeparator class="my-6" />
      <p class="type-section-label text-muted mb-4">Chat app</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('familiar.connector.enabled')"
          :label="label('familiar.connector.enabled')"
          description="Post Familiar's notices to a private Discord channel, and answer approvals, replies and Tells from there. Once the test message's buttons work, you can turn Push off."
        >
          <USwitch v-model="chatEnabled" />
        </UFormField>

        <UFormField
          v-show="vis('familiar.connector.provider')"
          :label="label('familiar.connector.provider')"
          description="Telegram comes in a later release."
        >
          <USelect
            v-model="chatProvider"
            :items="CHAT_PROVIDER_ITEMS"
            class="w-48"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.connector.discord.token') && chatProvider === 'discord'"
          :label="label('familiar.connector.discord.token')"
          description="From the Discord Developer Portal: New Application, then Bot → Reset Token. Turn on the Message Content intent on the same page. A new token unpairs. Never shown back after save."
        >
          <SecretInput
            secret-key="familiar.connector.discord.token"
            placeholder="Paste bot token"
          />
        </UFormField>

        <UFormField
          v-show="!filter"
          label="Connection"
          description="Invite the bot to a server only you are in: a new free one works (Create My Own → For me and my friends). Give it a #familiar channel."
        >
          <div class="flex flex-wrap items-center gap-2">
            <UBadge
              :label="chatBadge.label"
              :color="chatBadge.color"
              :icon="chatBadge.icon"
              variant="subtle"
            />
            <span
              v-if="chat?.bot"
              class="text-sm text-muted"
            >
              as {{ chat.bot.name }}
            </span>
            <UButton
              v-if="chat?.bot"
              label="Invite bot"
              icon="i-lucide-user-plus"
              color="neutral"
              variant="subtle"
              size="sm"
              @click="openInvite"
            />
          </div>
          <p
            v-if="chatProblem"
            class="text-xs text-error mt-1"
          >
            {{ chatProblem }}
          </p>
        </UFormField>

        <UFormField
          v-show="!filter"
          label="Pairing"
          :description="
            chat?.paired
              ? 'Only you, in the paired channel, can act. Everyone and everywhere else is ignored.'
              : 'Press Pair, then run the command it shows in the channel Familiar should use.'
          "
        >
          <div
            v-if="chat?.paired"
            class="flex flex-wrap items-center gap-2"
          >
            <UBadge
              label="Paired"
              color="success"
              variant="subtle"
              icon="i-lucide-link"
            />
            <span class="text-sm text-muted">since {{ pairedSince }}</span>
            <UButton
              label="Send test"
              icon="i-lucide-send"
              color="neutral"
              variant="subtle"
              size="sm"
              :loading="chatBusy === 'test'"
              @click="chatTest"
            />
            <UButton
              label="Unpair"
              icon="i-lucide-unlink"
              color="error"
              variant="ghost"
              size="sm"
              :loading="chatBusy === 'unpair'"
              @click="chatUnpair"
            />
          </div>
          <div
            v-else-if="chat?.pending"
            class="space-y-2"
          >
            <div class="flex flex-wrap items-center gap-2">
              <UInput
                :model-value="pairCommand"
                readonly
                class="w-64 font-mono"
              />
              <UButton
                label="Copy"
                icon="i-lucide-copy"
                color="neutral"
                variant="subtle"
                size="sm"
                @click="copyPairCommand"
              />
              <UButton
                label="New code"
                icon="i-lucide-refresh-cw"
                color="neutral"
                variant="ghost"
                size="sm"
                :loading="chatBusy === 'pair'"
                @click="chatPair"
              />
            </div>
            <p class="text-xs text-muted">
              Run it in your Familiar channel. The code works once, for {{ pendingLeft }}.
            </p>
          </div>
          <UButton
            v-else
            label="Pair"
            icon="i-lucide-link"
            color="neutral"
            variant="subtle"
            :loading="chatBusy === 'pair'"
            :disabled="chat?.state !== 'connected'"
            @click="chatPair"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.connector.detail')"
          :label="label('familiar.connector.detail')"
          description="Summaries carry a short line per notice; Counts send titles and counts only, like Push. Discord and Telegram bot chats are not end-to-end encrypted: Discord can read what Familiar posts."
        >
          <USelect
            v-model="chatDetail"
            :items="CHAT_DETAIL_ITEMS"
            class="w-48"
          />
        </UFormField>

        <UFormField
          v-show="vis('familiar.connector.allowApprove')"
          :label="label('familiar.connector.allowApprove')"
          description="Let Approve and Deny in the chat app decide approvals. Off, they only point back to Kleron."
        >
          <USwitch v-model="chatAllowApprove" />
        </UFormField>

        <UFormField
          v-show="anyVis(...CHAT_EVENT_KEYS)"
          label="Post"
          description="Which notices reach the chat app. Approvals and parked runs mention you, so your phone pings."
        >
          <div class="mt-1 flex flex-col gap-3">
            <USwitch
              v-for="item in CHAT_EVENT_ITEMS"
              v-show="vis(item.key)"
              :key="item.key"
              :model-value="settingsStore.get(item.key) as boolean"
              :label="item.label"
              :disabled="!chatEnabled"
              @update:model-value="(on: boolean) => save(item.key, on).catch(() => {})"
            />
          </div>
        </UFormField>
      </div>
    </div>

    <UModal
      v-model:open="setupOpen"
      title="Meet your Familiar"
      description="Give it a name and a one-line role. You can change both later."
    >
      <template #body>
        <UForm
          id="familiar-setup"
          :state="setup"
          :validate="validateSetup"
          class="space-y-4"
          @submit="finishSetup"
        >
          <UFormField
            label="Name"
            name="name"
            required
          >
            <UInput
              v-model="setup.name"
              placeholder="Name"
              autofocus
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Role"
            name="role"
            required
          >
            <UTextarea
              v-model="setup.role"
              placeholder="Keeps my side projects moving while I'm at work"
              :rows="2"
              :maxrows="6"
              autoresize
              class="w-full"
            />
          </UFormField>
          <UCheckbox
            v-model="setup.startAtLogin"
            label="Start Kleron hidden at login"
            description="So Familiar runs without you opening Kleron. You can change this later."
          />
        </UForm>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            label="Cancel"
            @click="setupOpen = false"
          />
          <UButton
            type="submit"
            form="familiar-setup"
            label="Turn on Familiar"
          />
        </div>
      </template>
    </UModal>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { FormError } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import {
  CHAT_APP_ANCHOR,
  pairChatApp,
  reportPairingTimeout,
  sendChatAppTest,
  unpairChatApp
} from '@renderer/composables/useFamiliarConnector'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import {
  BRIEF_WEEKDAYS,
  type BriefWeekday,
  type FamiliarConnectorStatus,
  type FamiliarLoginItem,
  type FamiliarStatus
} from '@shared/familiar/types'
import { parseWallTime } from '@shared/familiar/wallClock'
import type { SettingsSchema } from '@shared/settings/schema'
import FamiliarAvatarPicker from '../panels/familiar/avatar/FamiliarAvatarPicker.vue'
import SecretInput from './SecretInput.vue'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

type FamiliarTextKey = 'familiar.name' | 'familiar.role'
type FamiliarNumberKey =
  | 'familiar.maxConcurrentRuns'
  | 'familiar.defaultDailyCapUsd'
  | 'familiar.runTimeoutMinutes'
  | 'familiar.approvalExpiryHours'
  | 'familiar.maxApprovalResumes'
  | 'familiar.chain.checkTimeoutMinutes'
  | 'familiar.chain.retries'
  | 'familiar.chain.maxCoordinatorTurns'
  | 'familiar.summary.quietMinutes'
  | 'familiar.filing.timeoutMs'
  | 'familiar.events.dailyCap'

type PushEventKey =
  | 'familiar.push.approval'
  | 'familiar.push.parked'
  | 'familiar.push.finished'
  | 'familiar.push.brief'

const PUSH_EVENT_ITEMS: { key: PushEventKey; label: string }[] = [
  { key: 'familiar.push.approval', label: 'Approval needed' },
  { key: 'familiar.push.parked', label: 'Run parked or failed' },
  { key: 'familiar.push.finished', label: 'Request finished' },
  { key: 'familiar.push.brief', label: 'Brief ready' }
]

const PUSH_EVENT_KEYS = PUSH_EVENT_ITEMS.map((i) => i.key)

/** The Push group's rows, so its heading hides with them under a search. */
const PUSH_KEYS = [
  'familiar.push.enabled',
  ...PUSH_EVENT_KEYS,
  'familiar.push.server',
  'familiar.push.topic',
  'familiar.push.token'
]

type ChatProvider = SettingsSchema['familiar.connector.provider']
type ChatDetail = SettingsSchema['familiar.connector.detail']

type ChatEventKey =
  | 'familiar.connector.approval'
  | 'familiar.connector.parked'
  | 'familiar.connector.finished'
  | 'familiar.connector.brief'

const CHAT_EVENT_ITEMS: { key: ChatEventKey; label: string }[] = [
  { key: 'familiar.connector.approval', label: 'Approval needed' },
  { key: 'familiar.connector.parked', label: 'Run parked or failed' },
  { key: 'familiar.connector.finished', label: 'Request finished' },
  { key: 'familiar.connector.brief', label: 'Brief ready' }
]

const CHAT_EVENT_KEYS = CHAT_EVENT_ITEMS.map((i) => i.key)

/** Telegram's adapter lands in WS32-9. */
const CHAT_PROVIDER_ITEMS: { label: string; value: ChatProvider; disabled?: boolean }[] = [
  { label: 'Discord', value: 'discord' },
  { label: 'Telegram (soon)', value: 'telegram', disabled: true }
]

const CHAT_DETAIL_ITEMS: { label: string; value: ChatDetail }[] = [
  { label: 'Summaries', value: 'summaries' },
  { label: 'Counts only', value: 'counts' }
]

/** The Chat app group's rows, so its heading hides with them under a search. */
const CHAT_KEYS = [
  'familiar.connector.enabled',
  'familiar.connector.provider',
  'familiar.connector.discord.token',
  'familiar.connector.detail',
  'familiar.connector.allowApprove',
  ...CHAT_EVENT_KEYS
]

/** The Chains group's rows, so its heading hides with them under a search. */
const CHAIN_KEYS = [
  'familiar.chain.checkTimeoutMinutes',
  'familiar.chain.retries',
  'familiar.chain.maxCoordinatorTurns'
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const familiarName = computed(() => settingsStore.get('familiar.name') as string)
const familiarRole = computed(() => settingsStore.get('familiar.role') as string)
const maxConcurrentRuns = computed(() => settingsStore.get('familiar.maxConcurrentRuns') as number)
const defaultDailyCapUsd = computed(
  () => settingsStore.get('familiar.defaultDailyCapUsd') as number
)
const runTimeoutMinutes = computed(() => settingsStore.get('familiar.runTimeoutMinutes') as number)
const approvalExpiryHours = computed(
  () => settingsStore.get('familiar.approvalExpiryHours') as number
)
const maxApprovalResumes = computed(
  () => settingsStore.get('familiar.maxApprovalResumes') as number
)
const checkTimeoutMinutes = computed(
  () => settingsStore.get('familiar.chain.checkTimeoutMinutes') as number
)
const chainRetries = computed(() => settingsStore.get('familiar.chain.retries') as number)
const maxCoordinatorTurns = computed(
  () => settingsStore.get('familiar.chain.maxCoordinatorTurns') as number
)
const desktopNotifications = computed({
  get: () => settingsStore.get('notifications.os.familiar') as boolean,
  set: (on: boolean) => {
    save('notifications.os.familiar', on).catch(() => {})
  }
})

const closeToTray = computed({
  get: () => settingsStore.get('familiar.closeToTray') as boolean,
  set: (on: boolean) => {
    save('familiar.closeToTray', on).catch(() => {})
  }
})

const keepAwake = computed({
  get: () => settingsStore.get('familiar.keepAwake') as boolean,
  set: (on: boolean) => {
    save('familiar.keepAwake', on).catch(() => {})
  }
})

const hostFallback = computed({
  get: () => settingsStore.get('familiar.summary.hostFallback') as boolean,
  set: (on: boolean) => {
    save('familiar.summary.hostFallback', on).catch(() => {})
  }
})

const quietMinutes = computed(() => settingsStore.get('familiar.summary.quietMinutes') as number)

const filingTimeoutMs = computed(() => settingsStore.get('familiar.filing.timeoutMs') as number)

const eventsDailyCap = computed(() => settingsStore.get('familiar.events.dailyCap') as number)

const timelineLive = computed({
  get: () => settingsStore.get('familiar.timeline.liveDefault') as boolean,
  set: (on: boolean) => {
    save('familiar.timeline.liveDefault', on).catch(() => {})
  }
})

// ── The brief (WS31-19) ──────────────────────────────────────────────────────

/** Monday first, as a week reads; stored by name in `familiar.brief.weekdays`. */
const WEEKDAY_ITEMS = [1, 2, 3, 4, 5, 6, 0].map((i) => {
  const value = BRIEF_WEEKDAYS[i]
  return { label: value.charAt(0).toUpperCase() + value.slice(1), value }
})

const briefEnabled = computed({
  get: () => settingsStore.get('familiar.brief.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.brief.enabled', on).catch(() => {})
  }
})

const briefTime = computed(() => settingsStore.get('familiar.brief.time') as string)

function setBriefTime(event: Event): void {
  const value = (event.target as HTMLInputElement).value.slice(0, 5)
  if (value === briefTime.value || parseWallTime(value) === null) return
  save('familiar.brief.time', value).catch(() => {})
}

const briefWeekdays = computed<BriefWeekday[]>({
  get: () => settingsStore.get('familiar.brief.weekdays') as BriefWeekday[],
  set: (days: BriefWeekday[]) => {
    // Kept in week order, so settings.json reads mon, tue, … whatever was ticked first.
    const ordered = BRIEF_WEEKDAYS.filter((d) => days.includes(d))
    save('familiar.brief.weekdays', [...ordered]).catch(() => {})
  }
})

const catalogRefresh = computed({
  get: () => settingsStore.get('familiar.catalogRefresh.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.catalogRefresh.enabled', on).catch(() => {})
  }
})

const linkPreviews = computed({
  get: () => settingsStore.get('familiar.linkPreviews.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.linkPreviews.enabled', on).catch(() => {})
  }
})

// ── Push relay (spec-familiar-p3 P9) ─────────────────────────────────────────

const pushEnabled = computed({
  get: () => settingsStore.get('familiar.push.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.push.enabled', on).catch(() => {})
  }
})

const testing = ref(false)

async function sendTest(): Promise<void> {
  testing.value = true
  try {
    await window.api.familiarPushTest()
    useToast().add({
      title: 'Test push sent',
      description: 'It should reach your phone within a few seconds.',
      icon: 'i-lucide-send',
      color: 'success'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't send the test push",
      error,
      description: 'Check the server and topic, and the token if your relay needs one.'
    })
  } finally {
    testing.value = false
  }
}

// ── Chat app (spec-familiar-connectors §3.5, §5) ─────────────────────────────

const chatEnabled = computed({
  get: () => settingsStore.get('familiar.connector.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.connector.enabled', on)
      .then(refreshChat)
      .catch(() => {})
  }
})

const chatProvider = computed({
  get: () => settingsStore.get('familiar.connector.provider') as ChatProvider,
  set: (provider: ChatProvider) => {
    save('familiar.connector.provider', provider)
      .then(refreshChat)
      .catch(() => {})
  }
})

const chatDetail = computed({
  get: () => settingsStore.get('familiar.connector.detail') as ChatDetail,
  set: (detail: ChatDetail) => {
    save('familiar.connector.detail', detail).catch(() => {})
  }
})

const chatAllowApprove = computed({
  get: () => settingsStore.get('familiar.connector.allowApprove') as boolean,
  set: (on: boolean) => {
    save('familiar.connector.allowApprove', on).catch(() => {})
  }
})

const chat = ref<FamiliarConnectorStatus | null>(null)
const chatBusy = ref<'pair' | 'test' | 'unpair' | null>(null)
const clock = ref(Date.now())

const CHAT_BADGES: Record<
  FamiliarConnectorStatus['state'],
  { label: string; color: 'neutral' | 'warning' | 'success' | 'error'; icon: string }
> = {
  off: { label: 'Off', color: 'neutral', icon: 'i-lucide-circle-off' },
  connecting: { label: 'Connecting', color: 'warning', icon: 'i-lucide-loader' },
  connected: { label: 'Connected', color: 'success', icon: 'i-lucide-circle-check' },
  error: { label: 'Error', color: 'error', icon: 'i-lucide-circle-alert' }
}

const chatBadge = computed(() => CHAT_BADGES[chat.value?.state ?? 'off'])

const chatProblem = computed(
  () => chat.value?.tokenError ?? (chat.value?.state === 'error' ? chat.value.message : undefined)
)

const pairCommand = computed(() => `/pair code:${chat.value?.pending?.code ?? ''}`)

const pendingLeft = computed(() => {
  const ms = Math.max(0, (chat.value?.pending?.expiresAt ?? 0) - clock.value)
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
})

const pairedSince = computed(() =>
  chat.value?.paired ? new Date(chat.value.paired.pairedAt).toLocaleString() : ''
)

/** Read the chat app's state. Quiet on failure: it's a poll, and Familiar may be off. */
async function refreshChat(): Promise<void> {
  if (!familiarEnabled.value) {
    chat.value = null
    return
  }
  const before = chat.value?.pending ?? null
  try {
    chat.value = await window.api.familiarConnectorStatus()
  } catch {
    chat.value = null
    return
  }
  const after = chat.value
  if (before && !after.pending && !after.paired && Date.now() >= before.expiresAt) {
    reportPairingTimeout()
  }
}

async function chatPair(): Promise<void> {
  chatBusy.value = 'pair'
  try {
    if (await pairChatApp()) await refreshChat()
  } finally {
    chatBusy.value = null
  }
}

async function chatTest(): Promise<void> {
  chatBusy.value = 'test'
  try {
    await sendChatAppTest()
  } finally {
    chatBusy.value = null
  }
}

async function chatUnpair(): Promise<void> {
  chatBusy.value = 'unpair'
  try {
    if (await unpairChatApp()) await refreshChat()
  } finally {
    chatBusy.value = null
  }
}

async function copyPairCommand(): Promise<void> {
  if (!(await copyToClipboard(pairCommand.value))) {
    notifyError({
      title: "Couldn't copy the command",
      description: 'The clipboard refused the write. Type it in Discord by hand.'
    })
  }
}

async function openInvite(): Promise<void> {
  const url = chat.value?.bot?.inviteUrl
  if (!url) return
  try {
    await window.api.openExternal(url)
  } catch (error) {
    notifyError({
      title: "Couldn't open the invite link",
      error,
      description: 'Your browser did not open. Try again, or check the default browser setting.'
    })
  }
}

// A new token reconnects in main; read the state again once it's saved.
const secrets = useSecretsStatus()
watch(
  () => secrets.value?.configured['familiar.connector.discord.token'],
  () => void refreshChat()
)

// Connecting, and an open code, change without a broadcast: poll while either lasts.
let chatTimer: ReturnType<typeof setInterval> | null = null
let chatTicks = 0
function tickChat(): void {
  clock.value = Date.now()
  const c = chat.value
  if (!c || (c.state !== 'connecting' && !c.pending)) return
  const expired = !!c.pending && clock.value >= c.pending.expiresAt
  if (expired || ++chatTicks % 3 === 0) void refreshChat()
}

// ── Start at login (D10) ─────────────────────────────────────────────────────

const loginItem = ref<FamiliarLoginItem | null>(null)

const startAtLogin = computed({
  get: () => settingsStore.get('familiar.startAtLogin') as boolean,
  set: (on: boolean) => {
    save('familiar.startAtLogin', on)
      .then(refreshLoginItem)
      .catch(() => {})
  }
})

async function refreshLoginItem(): Promise<void> {
  try {
    loginItem.value = await window.api.familiarLoginItem()
  } catch (error) {
    notifyError({
      title: "Couldn't read Kleron's login item",
      error,
      description: 'The main process did not answer. Reopen Settings to try again.'
    })
  }
}

async function copyHint(): Promise<void> {
  const line = loginItem.value?.hint
  if (line && !(await copyToClipboard(line))) {
    notifyError({
      title: "Couldn't copy the line",
      description: 'The clipboard refused the write. Select the line and copy it by hand.'
    })
  }
}

function save<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
  return settingsStore.set(key, value).catch((error) => {
    notifyError({ title: `Couldn't save ${label(key)}`, error })
    throw error
  })
}

function setText(key: FamiliarTextKey, event: Event): void {
  const value = (event.target as HTMLInputElement).value.trim()
  if (value === settingsStore.get(key)) return
  save(key, value).catch(() => {})
}

function setNumber(
  key: FamiliarNumberKey,
  value: string | number,
  min: number,
  max: number,
  integer: boolean
): void {
  const raw = Number(value)
  if (!Number.isFinite(raw)) return
  const n = integer ? Math.round(raw) : Math.round(raw * 100) / 100
  save(key, Math.min(max, Math.max(min, n))).catch(() => {})
}

// ── Enable, with first-run setup (spec-familiar §8) ──────────────────────────

const setupOpen = ref(false)
const setup = reactive({ name: '', role: '', startAtLogin: false })

const familiarEnabled = computed({
  get: () => settingsStore.get('familiar.enabled') as boolean,
  set: (on: boolean) => {
    if (on && (!familiarName.value || !familiarRole.value)) {
      setup.name = familiarName.value
      setup.role = familiarRole.value
      setup.startAtLogin = startAtLogin.value
      setupOpen.value = true
      return
    }
    save('familiar.enabled', on).catch(() => {})
  }
})

function validateSetup(state: Partial<typeof setup>): FormError[] {
  const errors: FormError[] = []
  if (!state.name?.trim()) errors.push({ name: 'name', message: 'Give your Familiar a name' })
  if (!state.role?.trim()) errors.push({ name: 'role', message: 'Give it a one-line role' })
  return errors
}

async function finishSetup(): Promise<void> {
  try {
    await save('familiar.name', setup.name.trim())
    await save('familiar.role', setup.role.trim())
    await save('familiar.startAtLogin', setup.startAtLogin)
    await save('familiar.enabled', true)
    setupOpen.value = false
  } catch {
    // save() already reported it; keep the dialog open to retry.
  }
}

// ── Host status ──────────────────────────────────────────────────────────────

const status = ref<FamiliarStatus | null>(null)

async function refreshStatus(): Promise<void> {
  try {
    status.value = await window.api.familiarStatus()
  } catch (error) {
    notifyError({
      title: "Couldn't read Familiar's status",
      error,
      description: 'The main process did not answer. Reopen Settings to try again.'
    })
  }
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  void refreshStatus()
  void refreshLoginItem()
  void refreshChat()
  chatTimer = setInterval(tickChat, 1000)
  // Turning Familiar on or off adds or removes the login item.
  unsubscribe = window.api.onFamiliarChanged((change) => {
    if (change.topic === 'connector') return void refreshChat()
    if (change.topic !== 'status') return
    void refreshStatus()
    void refreshLoginItem()
    void refreshChat()
  })
})

onBeforeUnmount(() => {
  unsubscribe?.()
  if (chatTimer) clearInterval(chatTimer)
})
</script>
