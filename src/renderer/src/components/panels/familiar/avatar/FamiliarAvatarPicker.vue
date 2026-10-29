<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-start gap-6">
      <div class="flex flex-col items-center gap-2">
        <FamiliarAvatar
          :look="draft"
          :expression="preview"
          :size="96"
          :badge="false"
        />
        <span class="type-micro text-dimmed">{{ EXPR[preview].hint }}</span>
      </div>

      <div class="min-w-0 flex-1 space-y-3">
        <div class="flex flex-wrap gap-1">
          <UTooltip
            v-for="id in FAMILIAR_SPECIES_IDS"
            :key="id"
            :text="SPECIES[id].label"
          >
            <UButton
              :variant="draft.species === id ? 'soft' : 'ghost'"
              :color="draft.species === id ? 'primary' : 'neutral'"
              :aria-label="SPECIES[id].label"
              :aria-pressed="draft.species === id"
              :disabled="!familiar.running"
              square
              class="p-1"
              @click="pickSpecies(id)"
            >
              <FamiliarAvatar
                :look="defaultsOf(id)"
                expression="idle"
                :size="32"
              />
            </UButton>
          </UTooltip>
        </div>

        <div class="flex flex-wrap gap-0.5">
          <UTooltip
            v-for="color in FAMILIAR_FUR_COLORS"
            :key="color"
            :text="title(color)"
          >
            <UButton
              :variant="draft.color === color ? 'soft' : 'ghost'"
              :color="draft.color === color ? 'primary' : 'neutral'"
              :aria-label="`${title(color)} fur`"
              :aria-pressed="draft.color === color"
              :disabled="!familiar.running"
              square
              size="sm"
              @click="draft.color = color"
            >
              <span
                class="size-4 rounded-full ring-1 ring-default"
                :style="{ background: PAL[color][TONES[draft.tone].fur] }"
              />
            </UButton>
          </UTooltip>
        </div>

        <URadioGroup
          v-model="draft.tone"
          :items="toneItems"
          :disabled="!familiar.running"
          variant="table"
          orientation="horizontal"
          indicator="hidden"
          size="sm"
        />

        <div class="flex flex-wrap gap-0.5">
          <UTooltip
            v-for="eye in FAMILIAR_EYE_COLORS"
            :key="eye"
            :text="eyeTitle(eye)"
          >
            <UButton
              :variant="draft.eye === eye ? 'soft' : 'ghost'"
              :color="draft.eye === eye ? 'primary' : 'neutral'"
              :aria-label="`${eyeTitle(eye)} eyes`"
              :aria-pressed="draft.eye === eye"
              :disabled="!familiar.running"
              square
              size="sm"
              @click="draft.eye = eye"
            >
              <span
                class="size-4 rounded-full ring-1 ring-default"
                :style="{ background: IRIS[eye] ?? INK_SWATCH }"
              />
            </UButton>
          </UTooltip>
        </div>
      </div>
    </div>

    <URadioGroup
      v-model="preview"
      :items="expressionItems"
      legend="Preview"
      variant="table"
      orientation="horizontal"
      indicator="hidden"
      size="xs"
    />

    <div class="flex items-center gap-2">
      <UButton
        label="Save"
        :loading="saving"
        :disabled="!familiar.running || !dirty"
        @click="save"
      />
      <UButton
        label="Reset"
        color="neutral"
        variant="ghost"
        :disabled="!familiar.running || isDefaults"
        @click="reset"
      />
      <span
        v-if="!familiar.running"
        class="type-supporting text-muted"
        >Turn Familiar on to change its look.</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Pick what Familiar looks like (spec-familiar-avatar §9): an animal, its fur,
 * tone and eyes, previewed in each expression. Saving writes the look to
 * Familiar's store, and every avatar picks it up from the status.
 */
import { computed, ref, watch } from 'vue'
import {
  FAMILIAR_EYE_COLORS,
  FAMILIAR_FUR_COLORS,
  FAMILIAR_SPECIES_IDS,
  FAMILIAR_TONES,
  type FamiliarAvatar as FamiliarLook,
  type FamiliarEyeColor,
  type FamiliarSpeciesId
} from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { notifyError } from '@renderer/utils/notifyError'
import FamiliarAvatar from './FamiliarAvatar.vue'
import { EXPR, IRIS, PAL, SPECIES, TONES, type FamiliarExpression } from './kit'

/** The solid-ink eye's swatch: the darkest stone, as ink reads on most fur. */
const INK_SWATCH = PAL.stone[900]

const familiar = useFamiliarStore()

const draft = ref<FamiliarLook>({ ...familiar.look })
const preview = ref<FamiliarExpression>('idle')
const saving = ref(false)

const same = (a: FamiliarLook, b: FamiliarLook): boolean =>
  a.species === b.species && a.color === b.color && a.eye === b.eye && a.tone === b.tone

// A look saved elsewhere (another window) replaces the draft unless you've changed it.
watch(
  () => familiar.look,
  (now, before) => {
    if (same(draft.value, before)) draft.value = { ...now }
  }
)

const dirty = computed(() => !same(draft.value, familiar.look))
const isDefaults = computed(() => same(draft.value, defaultsOf(draft.value.species)))

const toneItems = FAMILIAR_TONES.map((t) => ({ value: t, label: TONES[t].label }))
const expressionItems = (Object.keys(EXPR) as FamiliarExpression[]).map((e) => ({
  value: e,
  label: EXPR[e].label
}))

const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const eyeTitle = (eye: FamiliarEyeColor): string => (eye === 'ink' ? 'Ink' : title(eye))

function defaultsOf(species: FamiliarSpeciesId): FamiliarLook {
  const { color, eye, tone = 'soft' } = SPECIES[species].colors
  return { species, color, eye, tone }
}

/** A new animal comes in its own colours. */
function pickSpecies(species: FamiliarSpeciesId): void {
  draft.value = defaultsOf(species)
}

function reset(): void {
  draft.value = defaultsOf(draft.value.species)
}

async function save(): Promise<void> {
  saving.value = true
  try {
    await familiar.saveAvatar({ ...draft.value })
  } catch (error) {
    notifyError({
      title: "Couldn't save Familiar's avatar",
      error,
      description: 'Your pick is still here. Try Save again.'
    })
  } finally {
    saving.value = false
  }
}
</script>
