<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <!-- Disabled state -->
      <PanelEmpty
        v-if="!enabled"
        icon="i-lucide-graduation-cap"
        title="Professor is disabled"
        description="Enable it in Settings → Project Management."
      />

      <template v-else>
        <!-- Toolbar -->
        <div class="flex items-center justify-between gap-2 px-3 py-2 border-b border-default">
          <h3 class="type-section-label text-muted">Professor</h3>
          <UButton
            icon="i-lucide-plus"
            size="xs"
            variant="soft"
            label="New Lesson"
            @click="newLesson"
          />
        </div>

        <div class="flex-1 overflow-y-auto p-3 space-y-4">
          <!-- Inline editor -->
          <section
            v-if="draft"
            class="rounded-lg bg-elevated/50 p-3 space-y-2"
          >
            <h4 class="type-item-title text-highlighted">
              {{ draft.id ? 'Edit Lesson' : 'New Lesson' }}
            </h4>
            <div class="flex gap-2">
              <USelect
                v-model="draft.type"
                :items="TYPE_ITEMS"
                value-key="value"
                size="sm"
                class="flex-1"
              />
              <USelect
                v-model="draft.priority"
                :items="PRIORITY_ITEMS"
                value-key="value"
                size="sm"
                class="w-28"
              />
            </div>
            <USelect
              v-if="!draft.id"
              v-model="draft.scope"
              :items="SCOPE_ITEMS"
              value-key="value"
              size="sm"
              class="w-full"
            />
            <UInput
              v-model="draft.title"
              placeholder="Lesson title"
              size="sm"
            />
            <UTextarea
              v-model="draft.content"
              placeholder="What should the Professor remember?"
              :rows="4"
              size="sm"
              autoresize
            />
            <UInput
              v-model="draft.tagsText"
              placeholder="tags (comma-separated)"
              size="sm"
            />
            <div class="flex gap-2 justify-end">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                label="Cancel"
                @click="cancelEdit"
              />
              <UButton
                size="xs"
                label="Save"
                :disabled="!canSave"
                @click="saveDraft"
              />
            </div>
          </section>

          <!-- Empty state -->
          <PanelEmpty
            v-if="!professor.hasData && !draft"
            icon="i-lucide-graduation-cap"
            title="No lessons yet"
            description="Agents capture lessons as you work, or add one with New Lesson."
          />

          <!-- Review Session -->
          <section
            v-if="professor.approvedLessons.length > 0 || professor.reviewSummary.length > 0"
          >
            <div class="flex items-center justify-between gap-2 mb-2">
              <div class="flex items-center gap-2">
                <h3 class="type-section-label text-muted">Review Session</h3>
                <span
                  class="type-micro bg-elevated text-toned rounded-full px-1.5 py-0.5 leading-none"
                >
                  {{ professor.reviewDueCount }} due
                </span>
              </div>
              <div class="flex items-center gap-1">
                <UButton
                  v-if="professor.hasReviewSession"
                  icon="i-lucide-check-check"
                  size="xs"
                  label="Finish"
                  :disabled="!professor.canFinishReview || professor.reviewLoading"
                  @click="finishReview"
                />
                <UButton
                  v-else
                  icon="i-lucide-refresh-cw"
                  size="xs"
                  variant="soft"
                  label="Start"
                  :loading="professor.reviewLoading"
                  :disabled="!canStartReview"
                  @click="startReview"
                />
              </div>
            </div>

            <div
              v-if="!reviewsEnabled"
              class="text-xs text-muted px-2 py-1.5 rounded-md bg-elevated/40"
            >
              Reviews disabled
            </div>
            <div
              v-else-if="professor.hasReviewSession"
              class="space-y-1.5"
            >
              <div
                v-for="card in professor.reviewSession?.lessons"
                :key="card.lesson.id"
                class="px-2 py-2 rounded-md bg-elevated/50 space-y-2"
              >
                <div class="flex items-start gap-2">
                  <UIcon
                    :name="TYPE_ICONS[card.lesson.type]"
                    class="text-base text-muted shrink-0 mt-0.5"
                  />
                  <div class="flex-1 min-w-0">
                    <p class="text-sm text-highlighted truncate">{{ card.lesson.title }}</p>
                    <p
                      v-if="card.lesson.content"
                      class="text-xs text-muted line-clamp-2"
                    >
                      {{ card.lesson.content }}
                    </p>
                  </div>
                </div>
                <div class="flex items-center gap-1 flex-wrap">
                  <UButton
                    v-for="quality in QUALITY_ITEMS"
                    :key="quality"
                    :label="String(quality)"
                    size="2xs"
                    :variant="selectedQuality(card) === quality ? 'solid' : 'ghost'"
                    :color="selectedQuality(card) === quality ? 'primary' : 'neutral'"
                    :title="`Quality ${quality}`"
                    @click="professor.setReviewQuality(card.lesson.id, quality)"
                  />
                  <span
                    v-if="selectedPreview(card)"
                    class="type-micro text-muted ml-1"
                  >
                    {{ formatEaseDelta(selectedPreview(card)?.easeDelta ?? 0) }} ·
                    {{ formatInterval(selectedPreview(card)?.nextInterval ?? 0) }}
                  </span>
                </div>
              </div>
            </div>
            <div
              v-else-if="professor.reviewSummary.length > 0"
              class="space-y-1.5"
            >
              <div
                v-for="result in professor.reviewSummary"
                :key="result.review.id"
                class="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-elevated/50"
              >
                <p class="text-sm text-highlighted truncate">{{ result.lesson.title }}</p>
                <span class="type-micro text-muted shrink-0">
                  {{ result.review.quality }}/5 · {{ formatInterval(result.schedule.nextInterval) }}
                </span>
              </div>
            </div>
            <div
              v-else
              class="text-xs text-muted px-2 py-1.5 rounded-md bg-elevated/40"
            >
              No lessons due
            </div>
          </section>

          <!-- Contextual Tips -->
          <section v-if="professor.hasContextualTips">
            <div class="flex items-center gap-2 mb-2">
              <h3 class="type-section-label text-muted">Contextual Tips</h3>
              <span
                class="type-micro bg-elevated text-toned rounded-full px-1.5 py-0.5 leading-none"
              >
                {{ professor.contextualTips.length }}
              </span>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="tip in professor.recentContextualTips"
                :key="tip.id"
                class="flex items-start gap-2 px-2 py-1.5 rounded-md bg-elevated/50"
                :class="tip.dismissed && 'opacity-60'"
              >
                <UIcon
                  name="i-lucide-graduation-cap"
                  class="text-base text-muted shrink-0 mt-0.5"
                />
                <div class="flex-1 min-w-0">
                  <p class="text-sm text-highlighted truncate">{{ tip.lesson.title }}</p>
                  <p class="text-xs text-muted truncate">{{ contextLabel(tip) }}</p>
                  <p
                    v-if="tip.lesson.content"
                    class="text-xs text-muted line-clamp-2 mt-0.5"
                  >
                    {{ tip.lesson.content }}
                  </p>
                  <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                    <UBadge
                      :label="confidenceLabel(tip)"
                      size="xs"
                      variant="subtle"
                      color="neutral"
                    />
                    <UBadge
                      v-if="tip.dismissed"
                      label="dismissed"
                      size="xs"
                      variant="subtle"
                      color="neutral"
                    />
                    <span
                      v-for="term in tip.matchedTerms.slice(0, 3)"
                      :key="term"
                      class="type-micro text-dimmed"
                    >
                      #{{ term }}
                    </span>
                  </div>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                  <UPopover :content="{ side: 'left', align: 'start', sideOffset: 8 }">
                    <UTooltip text="Why this tip?">
                      <UButton
                        icon="i-lucide-circle-help"
                        size="xs"
                        variant="ghost"
                        color="neutral"
                        title="Why this tip?"
                      />
                    </UTooltip>
                    <template #content>
                      <div class="max-w-64 p-3 space-y-2">
                        <p class="type-item-title text-highlighted">Why this tip?</p>
                        <ul class="space-y-1">
                          <li
                            v-for="reason in tip.reasons"
                            :key="reason"
                            class="text-xs text-muted"
                          >
                            {{ reason }}
                          </li>
                        </ul>
                      </div>
                    </template>
                  </UPopover>
                  <UButton
                    v-if="!tip.dismissed"
                    icon="i-lucide-x"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Dismiss"
                    @click="dismissTip(tip.id)"
                  />
                </div>
              </div>
            </div>
          </section>

          <!-- Pending Approvals -->
          <section v-if="professor.pendingLessons.length > 0">
            <div class="flex items-center gap-2 mb-2">
              <h3 class="type-section-label text-muted">Pending Approvals</h3>
              <span
                class="type-micro bg-warning/15 text-warning rounded-full px-1.5 py-0.5 leading-none"
              >
                {{ professor.pendingCount }}
              </span>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="lesson in professor.pendingLessons"
                :key="lesson.id"
                class="flex items-start gap-2 px-2 py-1.5 rounded-md bg-elevated/50"
              >
                <UIcon
                  :name="TYPE_ICONS[lesson.type]"
                  class="text-base text-muted shrink-0 mt-0.5"
                />
                <div class="flex-1 min-w-0">
                  <p class="text-sm text-highlighted truncate">{{ lesson.title }}</p>
                  <p
                    v-if="lesson.content"
                    class="text-xs text-muted line-clamp-2"
                  >
                    {{ lesson.content }}
                  </p>
                  <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                    <UBadge
                      :label="lesson.priority"
                      size="xs"
                      variant="subtle"
                      color="neutral"
                    />
                    <UBadge
                      v-if="lesson.projectId === null"
                      label="global"
                      size="xs"
                      variant="subtle"
                      color="info"
                    />
                    <span
                      v-for="tag in lesson.tags"
                      :key="tag"
                      class="type-micro text-dimmed"
                    >
                      #{{ tag }}
                    </span>
                  </div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <USelect
                    v-if="lesson.type === 'correction'"
                    v-model="pendingGuidanceTargets[lesson.id]"
                    :items="GUIDANCE_TARGET_ITEMS"
                    value-key="value"
                    size="xs"
                    class="w-32"
                  />
                  <UButton
                    icon="i-lucide-check"
                    size="xs"
                    variant="ghost"
                    color="success"
                    title="Approve"
                    @click="approve(lesson)"
                  />
                  <UButton
                    icon="i-lucide-pencil"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Edit"
                    @click="editLesson(lesson)"
                  />
                  <UButton
                    icon="i-lucide-trash-2"
                    size="xs"
                    variant="ghost"
                    color="error"
                    title="Delete"
                    @click="remove(lesson.id)"
                  />
                </div>
              </div>
            </div>
          </section>

          <!-- Active Lessons (grouped by type) -->
          <section v-if="professor.lessonsByType.length > 0">
            <h3 class="type-section-label text-muted mb-2">Active Lessons</h3>
            <div class="space-y-3">
              <div
                v-for="group in professor.lessonsByType"
                :key="group.type"
              >
                <div class="flex items-center gap-2 mb-1">
                  <UIcon
                    :name="TYPE_ICONS[group.type]"
                    class="text-sm text-muted"
                  />
                  <h4 class="text-sm font-medium text-highlighted">
                    {{ TYPE_LABELS[group.type] }}
                  </h4>
                  <span
                    class="type-micro bg-elevated text-toned rounded-full px-1.5 py-0.5 leading-none"
                  >
                    {{ group.lessons.length }}
                  </span>
                </div>
                <div class="space-y-1.5">
                  <div
                    v-for="lesson in group.lessons"
                    :key="lesson.id"
                    class="flex items-start gap-2 px-2 py-1.5 rounded-md bg-elevated/50"
                  >
                    <div class="flex-1 min-w-0">
                      <p class="text-sm text-highlighted truncate">{{ lesson.title }}</p>
                      <p
                        v-if="lesson.content"
                        class="text-xs text-muted line-clamp-2"
                      >
                        {{ lesson.content }}
                      </p>
                      <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                        <UBadge
                          :label="lesson.priority"
                          size="xs"
                          variant="subtle"
                          color="neutral"
                        />
                        <UBadge
                          v-if="lesson.projectId === null"
                          label="global"
                          size="xs"
                          variant="subtle"
                          color="info"
                        />
                        <span
                          v-for="tag in lesson.tags"
                          :key="tag"
                          class="type-micro text-dimmed"
                        >
                          #{{ tag }}
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center gap-0.5 shrink-0">
                      <UButton
                        v-if="lesson.type === 'correction'"
                        icon="i-lucide-undo-2"
                        size="xs"
                        variant="ghost"
                        color="warning"
                        title="Unapprove and withdraw guidance"
                        @click="withdraw(lesson.id)"
                      />
                      <UButton
                        icon="i-lucide-pencil"
                        size="xs"
                        variant="ghost"
                        color="neutral"
                        title="Edit"
                        @click="editLesson(lesson)"
                      />
                      <UButton
                        icon="i-lucide-trash-2"
                        size="xs"
                        variant="ghost"
                        color="error"
                        title="Delete"
                        @click="remove(lesson.id)"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </template>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { useProfessorStore } from '@renderer/stores/professor'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  PROFESSOR_LESSON_TYPES,
  PROFESSOR_LESSON_PRIORITIES,
  PROFESSOR_REVIEW_QUALITIES,
  type ProfessorGuidanceTarget,
  type ProfessorLesson,
  type ProfessorLessonType,
  type ProfessorLessonPriority,
  type ProfessorReviewCard,
  type ProfessorReviewQuality,
  type ProfessorSrsSchedule,
  type ProfessorContextualTip
} from '@shared/professor'

const professor = useProfessorStore()
const settingsStore = useSettingsStore()
const toast = useToast()

const enabled = computed(() => settingsStore.get('professor.enabled') as boolean)
const reviewsEnabled = computed(() => settingsStore.get('professor.reviews.enabled') as boolean)
const canStartReview = computed(
  () => reviewsEnabled.value && professor.reviewDueCount > 0 && !professor.reviewLoading
)

const TYPE_LABELS: Record<ProfessorLessonType, string> = {
  concept: 'Concepts',
  skill: 'Skills',
  correction: 'Corrections',
  goal: 'Goals'
}

const TYPE_ICONS: Record<ProfessorLessonType, string> = {
  concept: 'i-lucide-lightbulb',
  skill: 'i-lucide-wrench',
  correction: 'i-lucide-flag',
  goal: 'i-lucide-target'
}

const TYPE_ITEMS = PROFESSOR_LESSON_TYPES.map((t) => ({
  label: t.charAt(0).toUpperCase() + t.slice(1),
  value: t
}))
const PRIORITY_ITEMS = PROFESSOR_LESSON_PRIORITIES.map((p) => ({
  label: p.charAt(0).toUpperCase() + p.slice(1),
  value: p
}))
const QUALITY_ITEMS = PROFESSOR_REVIEW_QUALITIES
const SCOPE_ITEMS = [
  { label: 'This project', value: 'project' },
  { label: 'Global (all projects)', value: 'global' }
]
const GUIDANCE_TARGET_LABELS: Record<ProfessorGuidanceTarget, string> = {
  claude_md: 'CLAUDE.md',
  system_prompt: 'System prompt',
  settings_key: 'Settings key'
}
const GUIDANCE_TARGET_ITEMS = Object.entries(GUIDANCE_TARGET_LABELS).map(([value, label]) => ({
  label,
  value
}))

/** Working copy for the inline editor. `id === null` → creating a new lesson. */
interface Draft {
  id: string | null
  type: ProfessorLessonType
  title: string
  content: string
  priority: ProfessorLessonPriority
  tagsText: string
  scope: 'project' | 'global'
}

const draft = ref<Draft | null>(null)
const pendingGuidanceTargets = ref<Record<string, ProfessorGuidanceTarget>>({})

const canSave = computed(() => !!draft.value && draft.value.title.trim().length > 0)

function newLesson(): void {
  draft.value = {
    id: null,
    type: 'concept',
    title: '',
    content: '',
    priority: 'medium',
    tagsText: '',
    scope: 'project'
  }
}

function editLesson(lesson: ProfessorLesson): void {
  draft.value = {
    id: lesson.id,
    type: lesson.type,
    title: lesson.title,
    content: lesson.content,
    priority: lesson.priority,
    tagsText: lesson.tags.join(', '),
    scope: lesson.projectId === null ? 'global' : 'project'
  }
}

function cancelEdit(): void {
  draft.value = null
}

async function saveDraft(): Promise<void> {
  const d = draft.value
  if (!d || !d.title.trim()) return
  const tags = d.tagsText
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  if (d.id) {
    await professor.updateLesson(d.id, {
      type: d.type,
      title: d.title.trim(),
      content: d.content,
      priority: d.priority,
      tags
    })
  } else {
    await professor.createLesson({
      type: d.type,
      title: d.title.trim(),
      content: d.content,
      priority: d.priority,
      tags,
      scope: d.scope,
      source: 'user'
    })
  }
  draft.value = null
}

async function approve(lesson: ProfessorLesson): Promise<void> {
  if (lesson.type !== 'correction') {
    await professor.approveLesson(lesson.id)
    return
  }

  const target = pendingGuidanceTargets.value[lesson.id] ?? 'claude_md'
  try {
    const result = await professor.approveCorrectionGuidance(lesson.id, target)
    delete pendingGuidanceTargets.value[lesson.id]
    toast.add({
      title: 'Correction guidance approved',
      description: `Injected into ${GUIDANCE_TARGET_LABELS[result.target]}.`,
      color: 'success',
      icon: 'i-lucide-check'
    })
  } catch (err) {
    toast.add({
      title: 'Approval failed',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function withdraw(id: string): Promise<void> {
  try {
    await professor.withdrawCorrectionGuidance(id)
    toast.add({
      title: 'Correction guidance withdrawn',
      color: 'warning',
      icon: 'i-lucide-undo-2'
    })
  } catch (err) {
    toast.add({
      title: 'Withdraw failed',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function remove(id: string): Promise<void> {
  if (draft.value?.id === id) draft.value = null
  await professor.deleteLesson(id)
}

async function startReview(): Promise<void> {
  await professor.startReviewSession(true)
}

async function finishReview(): Promise<void> {
  await professor.finishReviewSession()
}

function selectedQuality(card: ProfessorReviewCard): ProfessorReviewQuality | undefined {
  return professor.reviewQualityByLessonId[card.lesson.id]
}

function selectedPreview(card: ProfessorReviewCard): ProfessorSrsSchedule | null {
  const quality = selectedQuality(card)
  return quality === undefined ? null : card.previews[quality]
}

function formatEaseDelta(delta: number): string {
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toFixed(2)} ease`
}

function formatInterval(days: number): string {
  if (days <= 1) return 'next in 1 day'
  return `next in ${days} days`
}

function confidenceLabel(tip: ProfessorContextualTip): string {
  return `${Math.round(tip.confidence * 100)}%`
}

function contextLabel(tip: ProfessorContextualTip): string {
  switch (tip.context.type) {
    case 'file':
      return `Opened ${tip.context.label}`
    case 'terminal':
      return `Ran ${tip.context.label}`
    case 'topic':
      return `Topic ${tip.context.label}`
  }
}

function dismissTip(id: string): void {
  professor.dismissContextualTip(id)
}

onMounted(() => {
  void professor.init()
})

watch(
  () => professor.pendingLessons.map((lesson) => ({ id: lesson.id, type: lesson.type })),
  (lessons) => {
    const pendingIds = new Set(lessons.map((lesson) => lesson.id))
    for (const key of Object.keys(pendingGuidanceTargets.value)) {
      if (!pendingIds.has(key)) delete pendingGuidanceTargets.value[key]
    }
    for (const lesson of lessons) {
      if (lesson.type === 'correction' && !pendingGuidanceTargets.value[lesson.id]) {
        pendingGuidanceTargets.value[lesson.id] = 'claude_md'
      }
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  professor.teardown()
})
</script>
