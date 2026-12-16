<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div
      v-if="loading"
      class="flex flex-1 items-center justify-center"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-5 animate-spin text-muted"
      />
    </div>

    <div
      v-else
      class="flex-1 overflow-y-auto"
    >
      <!-- What is waiting on you, oldest first: the reason to open the phone. -->
      <section v-if="asks.length > 0">
        <h2
          class="flex items-center gap-2 border-b border-default bg-elevated/50 px-4 py-2 text-xs font-semibold text-warning"
        >
          <UIcon
            name="i-lucide-circle-alert"
            class="size-4"
          />
          Needs you
          <span class="ms-auto font-normal text-dimmed">{{ asks.length }}</span>
        </h2>
        <article
          v-for="ask in asks"
          :key="ask.id"
          class="border-b border-default px-4 py-3"
        >
          <p class="text-xs text-muted">{{ ask.familiar?.name ?? 'Kleron' }}</p>
          <p class="mt-0.5 text-sm">{{ ask.label }}</p>
          <p
            v-if="ask.error"
            class="mt-1 text-xs text-error"
          >
            {{ ask.error }}
          </p>

          <p
            v-if="!canAct"
            class="mt-2 text-xs text-dimmed"
          >
            Answer this at the desk — this phone is paired to read.
          </p>

          <!-- A routing ask offers two Familiars; anything else is do or not. -->
          <div
            v-else-if="ask.options.length > 0"
            class="mt-2 flex flex-wrap gap-2"
          >
            <UButton
              v-for="option in ask.options"
              :key="option.id"
              size="xs"
              color="neutral"
              variant="subtle"
              :loading="busy === ask.id"
              @click="route(ask, option.id)"
            >
              {{ option.name }}
            </UButton>
          </div>
          <div
            v-else
            class="mt-2 flex gap-2"
          >
            <UButton
              size="xs"
              :loading="busy === ask.id"
              @click="act(ask, 'do')"
            >
              Do it
            </UButton>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              :loading="busy === ask.id"
              @click="act(ask, 'dismiss')"
            >
              Dismiss
            </UButton>
          </div>
        </article>
      </section>

      <!-- The roster, so the phone answers "what is everyone doing?" -->
      <section>
        <h2
          class="border-b border-default bg-elevated/50 px-4 py-2 text-xs font-semibold text-muted"
        >
          Familiars
        </h2>
        <UAlert
          v-if="squad.listError"
          class="m-4"
          icon="i-lucide-triangle-alert"
          color="error"
          variant="subtle"
          title="Could not load your Familiars"
          :description="squad.listError"
        />
        <p
          v-else-if="roster.length === 0"
          class="p-8 text-center text-sm text-muted"
        >
          No Familiars are set up on this desktop.
        </p>
        <article
          v-for="entry in roster"
          :key="entry.familiar.id"
          class="flex items-center gap-3 border-b border-default px-4 py-3"
        >
          <FamiliarAvatar
            :look="squadLook(entry.familiar)"
            :expression="expressionOf(entry.status?.state)"
            :size="28"
          />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium">{{ entry.familiar.name }}</p>
            <p class="truncate text-xs text-muted">{{ statusLine(entry.status) }}</p>
          </div>
          <UButton
            v-if="entry.status?.job?.chatId"
            icon="i-lucide-message-square"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Open ${entry.familiar.name}'s thread`"
            @click="$emit('open-thread', entry.status.job.chatId, entry.familiar.name)"
          />
        </article>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Familiars on a phone (spec-kleron-remote §3.6, D10).
 *
 * This is the half of Kleron Remote that justifies the feature: a Familiar
 * raises a **Needs you**, ntfy pushes it (which already ships, WS37-25), and
 * answering it is a tap rather than a walk to the desk.
 *
 * It uses `useSquadStatusStore` rather than a second aggregator — the store
 * already folds `squad:status`, `squad:asks`, `squad:summary`, `squad:list` and
 * `squad:list-parked`, every one of them on the read allowlist, and already
 * refreshes on `squad:changed`.
 *
 * What it does *not* reuse is `HubNeedsYou`: that component reads
 * `useSpacesStrip` and `useLayoutStore` to name a space and open a panel, and
 * `space:`/`spaces:` are denied to a device. Its decision logic isn't here
 * either — acting goes through the same `squad:act-ask` call the desktop makes.
 */
import { computed, onMounted, ref, watch } from 'vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { squadLook } from '@renderer/composables/useSquadCard'
import type {
  SquadAskView,
  SquadFamiliarState,
  SquadFamiliarStatus
} from '@shared/familiar/squadThread'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { notifyError } from '@renderer/utils/notifyError'

defineEmits<{ 'open-thread': [conversationId: string, title: string] }>()

defineProps<{
  /**
   * Whether this device is paired with `control` scope. Pairing hands out
   * `read` (D11), and on a read device every button here would be a 403 with
   * a toast, so they are replaced by a line saying why.
   */
  canAct: boolean
}>()

const squad = useSquadStatusStore()

/**
 * True until the squad's first read lands. `ensureLoaded` is synchronous and
 * fires its reads with `void`, so there is nothing to await — the store's own
 * first answer (a list, or the error it records instead) is the signal.
 */
const loading = ref(true)
const busy = ref<string | null>(null)

/** Oldest first: the order they were asked in is the order to answer them. */
const asks = computed(() =>
  [...squad.asks].sort((a: SquadAskView, b: SquadAskView) => a.createdAt - b.createdAt)
)
/**
 * The roster, each entry paired with its live status.
 *
 * The two come from different reads on purpose: `squad:list` carries the names
 * and looks (and lists a Familiar that is switched off), `squad:status` carries
 * what each is doing right now and is keyed by id.
 */
const roster = computed(() =>
  (squad.list?.familiars ?? []).map((familiar) => ({
    familiar,
    status: squad.statuses.get(familiar.id) ?? null
  }))
)

function statusLine(status: SquadFamiliarStatus | null): string {
  if (!status) return 'Off'
  if (status.job) return status.job.title
  if (status.waitReason) return status.waitReason
  if (status.paused || status.squadPaused) return 'Paused'
  return status.state === 'off' ? 'Off' : 'Idle'
}

/** The avatar's face, from the same state the desktop's strip tile reads. */
function expressionOf(state: SquadFamiliarState | undefined): FamiliarExpression {
  if (state === 'needs-you') return 'needs'
  if (state === 'working') return 'working'
  return 'idle'
}

async function act(ask: SquadAskView, action: 'do' | 'dismiss'): Promise<void> {
  busy.value = ask.id
  try {
    await window.api.squadActAsk({ id: ask.id, action })
  } catch (err) {
    notifyError({ title: `Couldn't ${action === 'do' ? 'run' : 'dismiss'} that`, error: err })
  } finally {
    busy.value = null
  }
}

async function route(ask: SquadAskView, familiar: string): Promise<void> {
  busy.value = ask.id
  try {
    await window.api.squadAnswerRoute({ askId: ask.id, familiar })
  } catch (err) {
    notifyError({ title: "Couldn't route that", error: err })
  } finally {
    busy.value = null
  }
}

onMounted(() => {
  watch(
    () => squad.list !== null || squad.listError !== null,
    (settled) => {
      if (settled) loading.value = false
    },
    { immediate: true }
  )
  squad.ensureLoaded()
})
</script>
