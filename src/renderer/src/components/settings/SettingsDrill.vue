<template>
  <!-- The drill-down shell (spec-settings-routing RS6a/RS6b): a list page that opens an
       item into a detail page in its place. The page title becomes a breadcrumb back to the
       list, the switch slides in the direction you're going, and the row you came back to
       glows so the eye lands where it left. -->
  <SettingsSection
    label=""
    description=""
  >
    <!-- Clip the slide sideways, but pad the clip edge out past rings and focus outlines
         (drawn outside their boxes) and pull the layout back with the negative margin. -->
    <div
      ref="root"
      class="overflow-x-clip -mx-1 px-1"
    >
      <Transition
        mode="out-in"
        enter-active-class="transition duration-200 ease-out motion-reduce:duration-100"
        leave-active-class="transition duration-150 ease-in motion-reduce:duration-75"
        :enter-from-class="
          dir === 'in'
            ? 'opacity-0 motion-safe:translate-x-10'
            : 'opacity-0 motion-safe:-translate-x-10'
        "
        :leave-to-class="
          dir === 'in'
            ? 'opacity-0 motion-safe:-translate-x-10'
            : 'opacity-0 motion-safe:translate-x-10'
        "
        @after-leave="resetScroll"
        @after-enter="onEntered"
      >
        <div
          v-if="openId != null"
          :key="`item:${openId}`"
        >
          <div class="flex items-center gap-3 mb-6">
            <UBreadcrumb
              :items="crumbs"
              class="flex-1 min-w-0"
              :ui="{ list: 'gap-1', separatorIcon: 'size-5 text-dimmed', item: 'min-w-0' }"
            >
              <!-- Custom slots for both: UBreadcrumb renders an item without `to` as a
                   plain span, and a UButton would override the title's font size. -->
              <template #section>
                <ULink
                  as="button"
                  raw
                  class="type-page-title text-muted hover:text-default transition-colors focus-visible:outline-primary"
                  @click="back"
                >
                  {{ crumbLabel ?? sectionTitle }}
                </ULink>
              </template>
              <template #item>
                <span
                  class="type-page-title text-highlighted truncate"
                  aria-current="page"
                >
                  <slot
                    :id="openId"
                    name="crumb"
                    >{{ itemLabel?.trim() || fallbackLabel }}</slot
                  >
                </span>
              </template>
            </UBreadcrumb>
            <slot
              :id="openId"
              name="actions"
            />
          </div>
          <slot
            :id="openId"
            name="detail"
            :back="back"
          />
        </div>
        <div
          v-else
          key="list"
        >
          <h2 class="type-page-title mb-1">{{ sectionTitle }}</h2>
          <p
            v-if="sectionDescription"
            class="text-sm text-muted mb-6"
          >
            {{ sectionDescription }}
          </p>
          <slot
            name="list"
            :glow-id="glowId"
            :open="open"
          />
        </div>
      </Transition>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { BreadcrumbItem } from '@nuxt/ui'
import { getSettingsSection, type SettingsSectionId } from '@shared/settings'
import { useSettingsItemTarget } from '@renderer/composables/useSettingsItems'
import SettingsSection from './SettingsSection.vue'

const props = withDefaults(
  defineProps<{
    section: SettingsSectionId
    /** The open item's name, read live so the crumb follows a rename. */
    itemLabel?: string
    /** Shown in the crumb when the name is empty, e.g. "Untitled profile". */
    fallbackLabel: string
    /** The section crumb and list title, when it differs from the section's label. */
    sectionLabel?: string
    /** The section crumb on an item page, when it differs from the list title. */
    crumbLabel?: string
    /** The tab's search filter: item navigation waits for the normal, single-tab view. */
    filter?: Set<string> | null
  }>(),
  { itemLabel: undefined, sectionLabel: undefined, crumbLabel: undefined, filter: null }
)

/** The open item's id; null shows the list. */
const openId = defineModel<string | null>({ default: null })

const def = computed(() => getSettingsSection(props.section))
const sectionTitle = computed(() => props.sectionLabel ?? def.value?.label ?? '')
const sectionDescription = computed(() => def.value?.description)
const crumbs: BreadcrumbItem[] = [{ slot: 'section' }, { slot: 'item' }]

const root = ref<HTMLElement | null>(null)
/** In: list → item (or item → item). Out: item → list. Set before the patch reads it. */
const dir = ref<'in' | 'out'>('in')
/** The row to glow once the list has slid back in. */
let returningId: string | null = null
const glowId = ref<string | null>(null)
let glowTimer: ReturnType<typeof setTimeout> | undefined
let entered: (() => void) | null = null

watch(openId, (id, prev) => {
  dir.value = id == null ? 'out' : 'in'
  if (id == null && prev != null) returningId = prev
})

function back(): void {
  openId.value = null
}

/** The nearest scrolling ancestor: the settings panel's or slideover's page. */
function resetScroll(): void {
  for (let el = root.value?.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
      el.scrollTop = 0
      return
    }
  }
}

function onEntered(): void {
  entered?.()
  entered = null
  if (openId.value != null || !returningId) return
  glowId.value = returningId
  returningId = null
  clearTimeout(glowTimer)
  // InventoryList fades the glow out over ~700 ms; clear it once that's done.
  glowTimer = setTimeout(() => (glowId.value = null), 900)
}

onBeforeUnmount(() => clearTimeout(glowTimer))

/**
 * Drills into the item. Resolves once the detail page has slid in, so a row in it exists
 * to scroll to (with a fallback in case the switch never animates, e.g. the panel is
 * hidden). `openSettingsAt({ section, item, key })` lands here too.
 */
function open(id: string): Promise<void> {
  if (openId.value === id) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, 600)
    function done(): void {
      clearTimeout(timer)
      resolve()
    }
    entered = done
    openId.value = id
  })
}

useSettingsItemTarget(props.section, { filter: () => props.filter, open })

defineExpose({ open, back })
</script>
