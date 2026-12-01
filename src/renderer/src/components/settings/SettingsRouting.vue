<template>
  <!-- Smart Routing (spec-settings-routing): the switch, the profile list, then the decision
       transports (RS12); a profile opens in place through the drill shell (RS3, RS6). -->
  <SettingsDrill
    v-model="openId"
    section="routing"
    :item-label="openProfile?.profile.name"
    fallback-label="Untitled profile"
    :filter="filter"
  >
    <template #list="{ glowId, open }">
      <UAlert
        v-if="!delegatorEnabled"
        class="mb-6"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="The Delegator is off"
        description="Smart routing picks models for kleron_delegate calls, so it does nothing until the Delegator is on."
        :actions="[
          {
            label: 'Open Delegation',
            color: 'warning',
            variant: 'outline',
            onClick: () => settingsNavigation.requestSection('delegation')
          }
        ]"
      />

      <UFormField
        v-show="vis('agents.delegator.router.enabled')"
        :id="settingRowId('agents.delegator.router.enabled')"
        :label="label('agents.delegator.router.enabled')"
        :description="desc('agents.delegator.router.enabled')"
      >
        <USwitch
          v-model="routerEnabled"
          :disabled="!delegatorEnabled"
        />
      </UFormField>

      <InventoryList
        v-show="rows.length"
        class="mt-8"
        title="Profiles"
        description="Each profile is a tier ladder plus the rules that walk it. Agents can name one; everything else uses the default."
        :groups="[{ id: 'profiles', items: rows }]"
        :columns="columns"
        drill
        :glow="glowId"
        :search-text="(r) => `${r.profile.name} ${r.profile.description}`"
        :empty="{ icon: 'i-lucide-route', title: 'No profiles' }"
        @open="(r) => openRow(r, open)"
      >
        <template #toolbar>
          <UButton
            icon="i-lucide-plus"
            label="New profile"
            size="sm"
            variant="subtle"
            @click="createProfile()"
          />
        </template>

        <!-- Profiles stay editable with routing off, so a ladder can be built first (RS15). -->
        <template
          v-if="delegatorEnabled && !routerEnabled"
          #notices
        >
          <UAlert
            color="neutral"
            variant="subtle"
            icon="i-lucide-info"
            title="Profiles have no effect while Smart Routing is off. You can still set them up."
          />
        </template>

        <template #star-cell="{ row }">
          <UTooltip :text="isDefault(row.original.id) ? 'Default profile' : 'Make default'">
            <UButton
              icon="i-lucide-star"
              variant="ghost"
              size="sm"
              :color="isDefault(row.original.id) ? 'warning' : 'neutral'"
              :class="
                isDefault(row.original.id)
                  ? '[&_svg_*]:fill-current'
                  : 'text-muted hover:text-default'
              "
              :aria-label="
                isDefault(row.original.id)
                  ? `${displayName(row.original.profile)} is the default profile`
                  : `Make ${displayName(row.original.profile)} the default profile`
              "
              @click.stop="activeProfile = row.original.id"
            />
          </UTooltip>
        </template>

        <template #name-cell="{ row }">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="type-item-title truncate">{{ displayName(row.original.profile) }}</span>
              <UBadge
                v-if="isDefault(row.original.id)"
                label="Default"
                size="sm"
                variant="subtle"
              />
            </div>
            <p class="text-xs text-muted truncate max-w-sm">
              {{ row.original.profile.description || 'No description' }}
            </p>
            <p
              v-if="row.original.notes.length"
              class="text-xs text-highlighted truncate max-w-sm"
            >
              {{ row.original.notes.join(' · ') }}
            </p>
          </div>
        </template>

        <template #ladder-cell="{ row }">
          <div class="flex items-center justify-end gap-1">
            <UTooltip
              v-for="t in TIERS"
              :key="t"
              :text="`${row.original.profile.ladder[t].length} ${TIER_LABEL[t]}`"
            >
              <UBadge
                :color="row.original.profile.ladder[t].length ? TIER_COLOR[t] : 'neutral'"
                :variant="row.original.profile.ladder[t].length ? 'subtle' : 'outline'"
                size="sm"
                class="tabular-nums justify-center min-w-6"
                :class="!row.original.profile.ladder[t].length && 'text-dimmed'"
                :label="String(row.original.profile.ladder[t].length)"
              />
            </UTooltip>
          </div>
        </template>

        <template #issues-cell="{ row }">
          <UTooltip
            v-if="row.original.problems.length"
            :text="row.original.problems.join(' ')"
          >
            <UBadge
              color="warning"
              variant="subtle"
              size="sm"
              icon="i-lucide-triangle-alert"
              :label="String(row.original.problems.length)"
            />
          </UTooltip>
        </template>
      </InventoryList>

      <RoutingDecisionTransports :filter="filter" />
    </template>

    <template #actions>
      <template v-if="openProfile">
        <UBadge
          v-if="isDefault(openProfile.id)"
          label="Default"
          icon="i-lucide-star"
          variant="subtle"
          class="[&_svg_*]:fill-current"
        />
        <UButton
          v-else
          label="Make default"
          icon="i-lucide-star"
          variant="ghost"
          color="neutral"
          size="sm"
          @click="activeProfile = openProfile.id"
        />
        <UDropdownMenu
          :items="profileMenu"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            variant="ghost"
            color="neutral"
            aria-label="Profile actions"
          />
        </UDropdownMenu>
      </template>
    </template>

    <template #detail>
      <div v-if="openProfile">
        <!-- Identity as ordinary settings rows, so validation has a home (RS6). -->
        <UFormField
          label="Name"
          description="Agents pick a profile by this name."
          :error="nameError"
        >
          <UInput
            ref="nameInput"
            :model-value="openProfile.profile.name"
            class="w-64"
            @update:model-value="(v) => update({ name: String(v) })"
          />
        </UFormField>
        <UFormField
          label="Description"
          description="Tell agents when to pick this profile. They only see it when there is more than one."
        >
          <UTextarea
            :model-value="openProfile.profile.description"
            :rows="2"
            autoresize
            placeholder="e.g. Private code: local models only, nothing leaves the machine."
            class="w-full"
            @update:model-value="(v) => update({ description: String(v) })"
          />
        </UFormField>

        <!-- Ladder first: it is what a profile is (RS7). One card grouped by tier; rows drag
             within and across tiers, and the row menu is the keyboard path (RS8, RS16). -->
        <div
          :id="settingRowId(profileFieldKey('ladder'))"
          class="mt-8 space-y-3"
        >
          <div class="flex items-end justify-between gap-4">
            <div>
              <p class="type-section-label">{{ field('ladder').label }}</p>
              <p class="text-xs text-muted">{{ field('ladder').description }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <UTooltip text="Recheck which models can run">
                <UButton
                  icon="i-lucide-refresh-cw"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  :loading="statusLoading"
                  aria-label="Recheck which models can run"
                  @click="recheck"
                />
              </UTooltip>
              <UButton
                icon="i-lucide-sparkles"
                label="Suggest from catalog"
                size="sm"
                variant="subtle"
                :loading="suggesting"
                @click="suggest"
              />
            </div>
          </div>

          <UCard :ui="{ body: 'p-0 sm:p-0 divide-y divide-default' }">
            <section
              v-for="tier in TIERS"
              :key="tier"
              class="py-1.5 transition-colors"
              :class="
                ladderDnd.dropGroup.value === tier &&
                ladderDnd.dropIndex.value === null &&
                'bg-primary/5'
              "
              @dragover="ladderDnd.onGroupOver($event, tier)"
              @drop="ladderDnd.onDrop"
            >
              <header class="flex items-center gap-2 px-3 py-1">
                <UBadge
                  :color="TIER_COLOR[tier]"
                  variant="subtle"
                  :label="TIER_LABEL[tier]"
                  class="w-20 justify-center"
                />
                <span class="text-xs text-muted flex-1 truncate">{{ TIER_HINT[tier] }}</span>
                <!-- Keyed on the tier's length so it remounts after an add: with a constant
                     undefined model-value it would keep showing the picked model. -->
                <USelectMenu
                  :key="ladder[tier].length"
                  :model-value="undefined"
                  :items="pickerItems(tier)"
                  value-key="value"
                  :filter-fields="['label', 'value']"
                  placeholder="Add"
                  icon="i-lucide-plus"
                  variant="ghost"
                  size="xs"
                  :search-input="{
                    placeholder:
                      tier === 'local' ? 'Search installed Ollama models…' : 'Search models…'
                  }"
                  :content="{ align: 'end' }"
                  :ui="{ content: 'min-w-80', base: 'w-auto' }"
                  :trailing="false"
                  :aria-label="`Add a model to the ${TIER_LABEL[tier]} tier`"
                  @update:model-value="(v) => v && add(tier, String(v))"
                />
              </header>

              <ol>
                <li
                  v-for="(id, i) in ladder[tier]"
                  :key="id"
                  draggable="true"
                  class="group flex items-center gap-2 pl-2 pr-1.5 py-1 hover:bg-elevated/50"
                  :class="[
                    ladderDnd.dropGroup.value === tier &&
                      ladderDnd.dropIndex.value === i &&
                      'shadow-[inset_0_2px_0_var(--ui-primary)]',
                    ladderDnd.dragging.value === id && 'opacity-40'
                  ]"
                  @dragstart="ladderDnd.onDragStart($event, id)"
                  @dragend="ladderDnd.endDrag"
                  @dragover="ladderDnd.onRowOver($event, tier, i)"
                  @drop="ladderDnd.onDrop"
                >
                  <UIcon
                    name="i-lucide-grip-vertical"
                    class="size-4 text-dimmed cursor-grab shrink-0"
                  />
                  <span class="w-4 text-xs text-dimmed tabular-nums shrink-0">{{ i + 1 }}</span>
                  <span
                    class="font-mono text-sm truncate"
                    :class="problemFor(tier, id)?.color === 'error' && 'text-muted'"
                    >{{ id }}</span
                  >
                  <!-- Only problems show on the row (RS9). -->
                  <UTooltip
                    v-if="problemFor(tier, id)"
                    :text="problemFor(tier, id)!.message"
                    :disabled="!problemFor(tier, id)!.message"
                  >
                    <UBadge
                      :color="problemFor(tier, id)!.color"
                      variant="subtle"
                      size="sm"
                      :label="problemFor(tier, id)!.label"
                      class="shrink-0"
                    />
                  </UTooltip>
                  <span class="flex-1" />
                  <UTooltip
                    v-if="detailFor(id)"
                    :text="detailFor(id)"
                  >
                    <UIcon
                      name="i-lucide-info"
                      class="size-4 text-dimmed opacity-0 group-hover:opacity-100 shrink-0"
                    />
                  </UTooltip>
                  <UDropdownMenu
                    :items="ladderDnd.rowMenu(tier, i)"
                    :content="{ align: 'end' }"
                  >
                    <UButton
                      icon="i-lucide-ellipsis"
                      variant="ghost"
                      color="neutral"
                      size="xs"
                      class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                      :aria-label="`Actions for ${id}`"
                    />
                  </UDropdownMenu>
                </li>
                <li
                  v-if="!ladder[tier].length"
                  class="px-3 py-1 text-xs text-dimmed"
                >
                  No models. Drop one here, or add one.
                </li>
              </ol>
            </section>
          </UCard>
        </div>

        <div class="mt-8 mb-3">
          <p class="type-section-label">Try a route</p>
          <p class="text-xs text-muted">
            See which model this profile picks for a task, and why. Follows your edits to the
            profile as you make them.
          </p>
        </div>
        <RoutingTryRoute
          :profile="openProfile.profile"
          :status="openStatus"
        />

        <p class="type-section-label mt-8 mb-1">Escalation</p>
        <UFormField
          :id="settingRowId(profileFieldKey('confidenceThreshold'))"
          :label="field('confidenceThreshold').label"
          :description="field('confidenceThreshold').description"
          :hint="openProfile.profile.confidenceThreshold.toFixed(2)"
        >
          <USlider
            :model-value="openProfile.profile.confidenceThreshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="w-64"
            @update:model-value="(v) => update({ confidenceThreshold: Number(v) })"
          />
        </UFormField>
        <UFormField
          :id="settingRowId(profileFieldKey('escalateOnFailure'))"
          :label="field('escalateOnFailure').label"
          :description="field('escalateOnFailure').description"
        >
          <USwitch
            :model-value="openProfile.profile.escalateOnFailure"
            @update:model-value="(v) => update({ escalateOnFailure: v })"
          />
        </UFormField>
        <UFormField
          :id="settingRowId(profileFieldKey('minTier'))"
          :label="field('minTier').label"
          :description="field('minTier').description"
        >
          <USelect
            :model-value="openProfile.profile.minTier"
            :items="floorItems"
            value-key="value"
            class="w-48"
            @update:model-value="(v) => update({ minTier: v as Tier })"
          />
        </UFormField>

        <p class="type-section-label mt-8 mb-1">Locality and cost</p>
        <UFormField
          :id="settingRowId(profileFieldKey('preferLocal'))"
          :label="field('preferLocal').label"
          :description="field('preferLocal').description"
        >
          <USwitch
            :model-value="openProfile.profile.preferLocal"
            @update:model-value="(v) => update({ preferLocal: v })"
          />
        </UFormField>
        <UFormField
          :id="settingRowId(profileFieldKey('familiarLocal'))"
          :label="field('familiarLocal').label"
          :description="field('familiarLocal').description"
        >
          <USwitch
            :model-value="openProfile.profile.familiarLocal"
            @update:model-value="(v) => update({ familiarLocal: v })"
          />
        </UFormField>
        <UFormField
          :id="settingRowId(profileFieldKey('peerCap'))"
          :label="field('peerCap').label"
          :description="field('peerCap').description"
        >
          <USwitch
            :model-value="openProfile.profile.peerCap"
            @update:model-value="(v) => update({ peerCap: v })"
          />
        </UFormField>
      </div>
    </template>
  </SettingsDrill>

  <UModal
    v-model:open="confirmOpen"
    :title="`Replace the ${displayName(openProfile?.profile)} ladder?`"
    description="Suggest from catalog replaces every tier with a fresh starting point."
  >
    <template #body>
      <div class="space-y-2 text-sm">
        <p
          v-for="tier in TIERS"
          :key="tier"
        >
          <UBadge
            :color="TIER_COLOR[tier]"
            variant="subtle"
            size="sm"
            :label="TIER_LABEL[tier]"
          />
          <span class="font-mono text-xs text-muted ml-2">{{
            pending?.[tier].join(', ') || '—'
          }}</span>
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="confirmOpen = false"
        />
        <UButton
          label="Replace"
          color="primary"
          @click="applyPending"
        />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="deleteOpen"
    :title="`Delete the ${displayName(openProfile?.profile)} profile?`"
    description="Its ladder and settings are removed. Agents that name it get an error listing the remaining profiles."
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="deleteOpen = false"
        />
        <UButton
          label="Delete"
          color="error"
          @click="deleteOpenProfile"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch, type WritableComputedRef } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { itemsMatching, settingRowId } from '@renderer/composables/useSettingsItems'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import type { SettingsSchema } from '@shared/settings/types'
import { swallowTransient } from '@shared/errorStrategy'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { TIER_COLOR, TIER_LABEL } from '@renderer/utils/delegateTier'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import {
  PROFILE_FIELDS,
  profileFieldKey,
  type ProfileField
} from '@renderer/utils/routingProfileFields'
import {
  DELEGATE_BRAND_OF_AGENT,
  TIERS,
  emptyLadder,
  listRoutingProfiles,
  newRoutingProfile,
  type LadderStatus,
  type RoutingProfile,
  type RoutingProfiles,
  type Tier,
  type TierLadder
} from '@shared/delegate/route'
import SettingsDrill from './SettingsDrill.vue'
import InventoryList from './InventoryList.vue'
import RoutingTryRoute from './RoutingTryRoute.vue'
import RoutingDecisionTransports from './RoutingDecisionTransports.vue'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()
const toast = useToast()

function setting<K extends keyof SettingsSchema>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settingsStore.get(key),
    set: (v) => void settingsStore.set(key, v)
  })
}

const delegatorEnabled = computed(() => settingsStore.get('agents.delegator.enabled') === true)
const routerEnabled = setting('agents.delegator.router.enabled')

const TIER_HINT: Record<Tier, string> = {
  local: 'Ollama only — free, private, small tasks',
  cheap: 'Fast, low-cost models',
  standard: 'Capable models for code and review',
  strong: 'Frontier models for the hardest work'
}

const FIELD_BY_NAME = new Map(PROFILE_FIELDS.map((f) => [f.field, f]))
const field = (name: ProfileField['field']): ProfileField => FIELD_BY_NAME.get(name)!

const floorItems = TIERS.map((t) => ({
  label: t === 'local' ? 'Local (no floor)' : TIER_LABEL[t],
  value: t
}))

// ── Profiles ──────────────────────────────────────────────────────────────

type ProfileEntry = { id: string; profile: RoutingProfile }

/**
 * Stored profiles, normalized (hand-edited JSON may omit fields). Never empty. The name
 * stays as typed: normalizing swaps an empty one for the id, which is right for agents
 * but would refill the Name field while you clear it and hide its error.
 */
const profiles = computed<ProfileEntry[]>(() => {
  const raw = settingsStore.get('agents.delegator.router.profiles') as Record<
    string,
    { name?: unknown } | undefined
  >
  return listRoutingProfiles(raw).map((e) => {
    const name = raw?.[e.id]?.name
    return typeof name === 'string' ? { id: e.id, profile: { ...e.profile, name } } : e
  })
})

/** The default profile's id, falling back to the first when the stored one is stale. */
const activeProfile = computed({
  get: () => {
    const id = settingsStore.get('agents.delegator.router.activeProfile')
    return profiles.value.some((e) => e.id === id) ? id : profiles.value[0].id
  },
  set: (id: string) => void settingsStore.set('agents.delegator.router.activeProfile', id)
})

const isDefault = (id: string): boolean => id === activeProfile.value
const displayName = (p: RoutingProfile | undefined): string => p?.name.trim() || 'Untitled profile'

function saveProfiles(list: ProfileEntry[]): void {
  const next: RoutingProfiles = Object.fromEntries(list.map((e) => [e.id, e.profile]))
  // Plain clone: the store's values are reactive proxies.
  void settingsStore.set('agents.delegator.router.profiles', JSON.parse(JSON.stringify(next)))
}

/** Empty or clashing names still save (instant save), but the row and the Name field say so. */
function nameProblem(e: ProfileEntry): string | false {
  const name = e.profile.name.trim().toLowerCase()
  if (!name) return 'A profile needs a name.'
  const clash = profiles.value.some(
    (o) => o.id !== e.id && o.profile.name.trim().toLowerCase() === name
  )
  return clash ? 'Another profile has this name, so agents cannot pick this one by name.' : false
}

// ── The open profile ──────────────────────────────────────────────────────

/** The profile drilled into; null shows the list. */
const openId = ref<string | null>(null)
const openProfile = computed(() => profiles.value.find((e) => e.id === openId.value) ?? null)

// A profile removed under us (hand-edited settings, another window) closes its page.
watch(openProfile, (p) => {
  if (!p && openId.value != null) openId.value = null
})

const nameError = computed(() => (openProfile.value ? nameProblem(openProfile.value) : false))

function update(patch: Partial<RoutingProfile>): void {
  const id = openId.value
  if (!id) return
  saveProfiles(
    profiles.value.map((e) => (e.id === id ? { id, profile: { ...e.profile, ...patch } } : e))
  )
}

// New profile: focus its Name with the text selected once the page slides in.
const nameInput = ref<{ inputRef?: HTMLInputElement } | null>(null)
let focusName = false
watch(nameInput, (c) => {
  if (!c?.inputRef || !focusName) return
  focusName = false
  c.inputRef.focus()
  c.inputRef.select()
})

/** A new profile: blank, or a copy of `from`. Drills into it. */
function createProfile(from?: RoutingProfile): void {
  const taken = new Set(profiles.value.map((e) => e.profile.name.trim().toLowerCase()))
  const base = from ? `${displayName(from)} copy` : 'New profile'
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`
  const profile: RoutingProfile = from
    ? { ...(JSON.parse(JSON.stringify(from)) as RoutingProfile), name }
    : newRoutingProfile(name)
  const id = `profile-${Date.now().toString(36)}`
  saveProfiles([...profiles.value, { id, profile }])
  focusName = !from
  openId.value = id
}

const deleteOpen = ref(false)

const profileMenu = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Duplicate',
      icon: 'i-lucide-copy',
      onSelect: () => openProfile.value && createProfile(openProfile.value.profile)
    }
  ],
  [
    {
      label: 'Delete',
      icon: 'i-lucide-trash-2',
      color: 'error',
      disabled: profiles.value.length === 1,
      onSelect: () => (deleteOpen.value = true)
    }
  ]
])

/** Back to the list; a deleted default hands the star to the first remaining profile. */
function deleteOpenProfile(): void {
  const id = openId.value
  const rest = profiles.value.filter((e) => e.id !== id)
  deleteOpen.value = false
  if (!id || !rest.length) return
  const wasDefault = isDefault(id)
  if (wasDefault) activeProfile.value = rest[0].id
  saveProfiles(rest)
  openId.value = null
  if (wasDefault) {
    toast.add({
      title: `${displayName(rest[0].profile)} is now the default profile`,
      icon: 'i-lucide-star',
      color: 'neutral'
    })
  }
}

// ── List rows and search (RS4, RS14) ──────────────────────────────────────

type ProfileRow = ProfileEntry & { notes: string[]; problems: string[] }

const matchedFields = computed(() =>
  props.filter ? PROFILE_FIELDS.filter((f) => props.filter!.has(profileFieldKey(f.field))) : []
)

const rows = computed<ProfileRow[]>(() => {
  const filter = props.filter
  // A name match lists that profile; a field or list-level match lists them all.
  const named = itemsMatching(filter, 'routing')
  const all =
    !filter ||
    matchedFields.value.length > 0 ||
    filter.has('agents.delegator.router.profiles') ||
    filter.has('agents.delegator.router.activeProfile')
  // A section-wide match hits every field: notes then say nothing, so leave them off.
  const noted = matchedFields.value.length < PROFILE_FIELDS.length ? matchedFields.value : []
  return profiles.value
    .filter((e) => all || named?.has(e.id))
    .map((e) => {
      const name = nameProblem(e)
      return {
        ...e,
        notes: noted.map((f) => `${f.label}: ${f.note(e.profile)}`),
        problems: [
          ...(name ? [name] : []),
          ...(statuses.value[e.id]?.issues.map((i) => i.message) ?? [])
        ]
      }
    })
})

const columns: TableColumn<ProfileRow>[] = [
  { id: 'star', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'ladder', meta: { class: { td: 'w-36' } } },
  { id: 'issues', meta: { class: { td: 'w-14 px-0' } } }
]

/**
 * In search, a row drills in right there and scrolls to the matched field (RS14), so the
 * view you searched in is the one that opens it.
 */
async function openRow(row: ProfileRow, open: (id: string) => Promise<void>): Promise<void> {
  const matched = props.filter ? matchedFields.value[0] : undefined
  await open(row.id)
  if (!matched) return
  document
    .getElementById(settingRowId(profileFieldKey(matched.field)))
    ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

// ── Ladder status (runnable + capabilities, from main), per profile ───────

const statuses = ref<Record<string, LadderStatus>>({})
const statusLoading = ref(false)
/** The ladder each status was read for, so an edit only rechecks its own profile. */
const checkedLadder = new Map<string, string>()

async function loadStatus(id: string, ladder: TierLadder): Promise<void> {
  // Plain clone: IPC can't carry the store's reactive proxy.
  const plain = JSON.parse(JSON.stringify(ladder)) as TierLadder
  checkedLadder.set(id, JSON.stringify(plain))
  const status = await window.api.delegatorLadderStatus(plain)
  statuses.value = { ...statuses.value, [id]: status }
}

// Background checks: a failure just leaves the badges off until the next edit or recheck.
watch(
  profiles,
  (list) => {
    for (const { id, profile } of list) {
      if (checkedLadder.get(id) === JSON.stringify(profile.ladder)) continue
      void loadStatus(id, profile.ladder).catch(
        swallowTransient(undefined, 'routing settings: ladder status')
      )
    }
  },
  { immediate: true, deep: true }
)

/** The refresh button: the user asked, so a failure says so. */
async function recheck(): Promise<void> {
  const p = openProfile.value
  if (!p) return
  statusLoading.value = true
  try {
    await loadStatus(p.id, p.profile.ladder)
  } catch (error) {
    notifyError({
      title: "Couldn't check which models can run",
      error,
      actions: [{ label: 'Retry', onClick: recheck }]
    })
  } finally {
    statusLoading.value = false
  }
}

const openStatus = computed(() => (openId.value ? statuses.value[openId.value] : undefined))
const statusById = computed(() => new Map(openStatus.value?.entries.map((e) => [e.id, e]) ?? []))

function formatPrice(n: number): string {
  return n < 1 ? n.toFixed(2).replace(/0$/, '') : String(Math.round(n * 100) / 100)
}

interface RowProblem {
  label: string
  color: 'error' | 'warning'
  /** The full explanation, for the badge tooltip. */
  message?: string
}

/**
 * The one problem a ladder row shows, if any (RS9). A structural issue (bad id, a cloud
 * model in Local, a duplicate) outranks "not runnable", which outranks "no tools".
 */
function problemFor(tier: Tier, id: string): RowProblem | null {
  const issue = openStatus.value?.issues.find((i) => i.tier === tier && i.id === id)
  if (issue) return { label: issue.note ?? 'invalid', color: 'error', message: issue.message }
  const e = statusById.value.get(id)
  if (!e) return null
  if (!e.runnable) return { label: e.reason ?? 'not runnable', color: 'error' }
  if (e.tools === false) return { label: 'no tools', color: 'warning' }
  return null
}

/** Capabilities, context and price for the row's info tooltip (RS9). */
function detailFor(id: string): string {
  const e = statusById.value.get(id)
  if (!e) return ''
  return [
    e.tools ? 'tools' : null,
    e.vision ? 'vision' : null,
    e.contextLength ? `${Math.round(e.contextLength / 1000)}k context` : null,
    e.pricing
      ? `$${formatPrice(e.pricing.promptPerM)} / $${formatPrice(e.pricing.completionPerM)} per M tokens`
      : null
  ]
    .filter(Boolean)
    .join(' · ')
}

// ── Ladder (of the open profile) ──────────────────────────────────────────

const ladder = computed<TierLadder>(() => openProfile.value?.profile.ladder ?? emptyLadder())

function saveLadder(next: TierLadder): void {
  update({ ladder: next })
}

function add(tier: Tier, id: string): void {
  if (TIERS.some((t) => ladder.value[t].includes(id))) return
  saveLadder({ ...ladder.value, [tier]: [...ladder.value[tier], id] })
}

/** Drag and the row menu share one move rule; `local` only takes Ollama models. */
const ladderDnd = useOrderedGroups<Tier>({
  groups: () => ladder.value,
  save: saveLadder,
  groupLabel: (t) => TIER_LABEL[t],
  accepts: (id, t) => t !== 'local' || id.startsWith('ollama:'),
  moveToLabel: 'Move to tier'
})

// ── Model pickers ─────────────────────────────────────────────────────────

const { agents, isAgentAvailable } = useAgentConfig()

/** Claude CLI aliases: always resolve to the current haiku / sonnet / opus. */
const CLAUDE_ALIASES = ['haiku', 'sonnet', 'opus']

const BRAND_GROUP_LABEL: Record<string, string> = {
  ollama: 'Ollama (installed)',
  claude: 'Claude CLI',
  codex: 'Codex CLI',
  cursor: 'Cursor CLI',
  openrouter: 'OpenRouter',
  'vercel-gateway': 'Vercel AI Gateway',
  antigravity: 'Gemini (API key)'
}

interface PickerItem {
  label: string
  value?: string
  description?: string
  disabled?: boolean
  type?: 'label'
}

/**
 * Gemini models the API key or Vertex session lists (WS40-3). Not from the chat
 * agents: the Antigravity chat may be on a subscription, which delegates never use.
 */
const geminiModels = ref<Array<{ id: string; label?: string }>>([])

async function loadGeminiModels(): Promise<void> {
  try {
    geminiModels.value = await window.api.delegatorGeminiModels()
  } catch {
    // The row badges already say why a Gemini id can't run; the picker just offers none.
    geminiModels.value = []
  }
}

// The opt-in gates Gemini delegates too, so the picker follows it as well as the sign-in.
watch(
  () => [settingsStore.get('antigravity.apiAuth'), settingsStore.get('antigravity.enabled')],
  () => void loadGeminiModels(),
  { immediate: true }
)

/** Every delegate-capable model Kleron knows about, grouped by delegate brand. */
const allCandidates = computed(() => {
  const groups = new Map<string, PickerItem[]>()
  const push = (brand: string, item: PickerItem): void => {
    groups.set(brand, [...(groups.get(brand) ?? []), item])
  }
  for (const alias of CLAUDE_ALIASES) {
    push('claude', { label: `Claude ${alias} (alias)`, value: `claude:${alias}` })
  }
  for (const agent of agents.value) {
    const brand = agent.brand && DELEGATE_BRAND_OF_AGENT[agent.brand]
    if (!brand) continue
    const available = isAgentAvailable(agent)
    push(brand, {
      label: agent.label,
      value: `${brand}:${agent.model}`,
      description: available ? agent.model : `${agent.model} · not installed`,
      disabled: !available
    })
  }
  for (const m of geminiModels.value) {
    push('antigravity', {
      label: m.label ?? m.id,
      value: m.id,
      description: m.id.slice(m.id.indexOf(':') + 1)
    })
  }
  return groups
})

function pickerItems(tier: Tier): PickerItem[][] {
  const taken = new Set(TIERS.flatMap((t) => ladder.value[t]))
  const out: PickerItem[][] = []
  for (const [brand, items] of allCandidates.value) {
    // `local` only accepts Ollama models (the router's ladder rule).
    if (tier === 'local' && brand !== 'ollama') continue
    const free = items.filter((i) => i.value && !taken.has(i.value))
    if (free.length)
      out.push([{ type: 'label', label: BRAND_GROUP_LABEL[brand] ?? brand }, ...free])
  }
  return out
}

// ── Suggest from catalog ──────────────────────────────────────────────────

const suggesting = ref(false)
const pending = ref<TierLadder | null>(null)
const confirmOpen = ref(false)

async function suggest(): Promise<void> {
  suggesting.value = true
  try {
    const next = await window.api.delegatorSuggestLadder()
    // Never replace a ladder the user built without asking.
    if (TIERS.every((t) => ladder.value[t].length === 0)) {
      saveLadder(next)
    } else {
      pending.value = next
      confirmOpen.value = true
    }
  } catch (error) {
    notifyError({ title: "Couldn't suggest a ladder from the catalog", error })
  } finally {
    suggesting.value = false
  }
}

function applyPending(): void {
  if (pending.value) saveLadder(pending.value)
  pending.value = null
  confirmOpen.value = false
}
</script>
