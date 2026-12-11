<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-start gap-6">
      <!-- The preview, with the expression it's shown in right under it -->
      <div
        class="border-default bg-elevated/50 flex w-36 flex-col items-center gap-3 rounded-lg border p-3"
      >
        <FamiliarAvatar
          :look="draft"
          :expression="preview"
          :size="96"
          :badge="false"
          :gaze="320"
          seed="picker-preview"
        />
        <USelect
          v-model="preview"
          :items="expressionItems"
          aria-label="Preview expression"
          size="xs"
          variant="subtle"
          class="w-full"
        />
      </div>

      <div class="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3">
        <span class="type-supporting text-muted">Animal</span>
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
              :disabled="disabled"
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

        <span class="type-supporting text-muted">Fur</span>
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
              :disabled="disabled"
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

        <span
          v-if="tones"
          class="type-supporting text-muted"
          >Tone</span
        >
        <URadioGroup
          v-if="tones"
          v-model="draft.tone"
          :items="toneItems"
          :disabled="disabled"
          aria-label="Fur tone"
          variant="table"
          orientation="horizontal"
          indicator="hidden"
          size="xs"
          class="justify-self-start"
        />

        <div class="flex flex-col">
          <span class="type-supporting text-muted">Accent</span>
          <span class="type-micro text-dimmed">{{ accentSpec.label }}</span>
        </div>
        <div class="flex flex-wrap gap-0.5">
          <UTooltip
            v-for="accent in FAMILIAR_EYE_COLORS"
            :key="accent"
            :text="accentTitle(accent)"
          >
            <UButton
              :variant="draft.eye === accent ? 'soft' : 'ghost'"
              :color="draft.eye === accent ? 'primary' : 'neutral'"
              :aria-label="accentTitle(accent)"
              :aria-pressed="draft.eye === accent"
              :disabled="disabled"
              square
              size="sm"
              @click="draft.eye = accent"
            >
              <UIcon
                v-if="accent === 'ink' && !inkIsColour"
                name="i-lucide-ban"
                class="text-dimmed size-4"
              />
              <span
                v-else
                class="size-4 rounded-full ring-1 ring-default"
                :style="{ background: accentFill(draft.species, accent) ?? INK_SWATCH }"
              />
            </UButton>
          </UTooltip>
        </div>
      </div>
    </div>

    <div class="flex items-center gap-2">
      <UButton
        label="Save"
        :loading="saving"
        :disabled="disabled || !dirty"
        @click="saveDraft"
      />
      <UTooltip :text="`Back to the ${SPECIES[draft.species].label.toLowerCase()}'s own colours`">
        <UButton
          label="Reset colours"
          color="neutral"
          variant="ghost"
          :disabled="disabled || isDefaults"
          @click="reset"
        />
      </UTooltip>
      <span
        v-if="disabled && disabledHint"
        class="type-supporting text-muted"
        >{{ disabledHint }}</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Pick what a Familiar looks like (spec-familiar-avatar §9): an animal, its fur,
 * tone and eyes, previewed in each expression. `save` writes the look where the
 * caller keeps it: the old Familiar's store, or a squad Familiar's domain file
 * (whose tone is always soft, so it hides Tone).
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
} from '@shared/familiar/avatar'
import { notifyError } from '@renderer/utils/notifyError'
import FamiliarAvatar from './FamiliarAvatar.vue'
import { accentFill, EXPR, PAL, SPECIES, TONES, type FamiliarExpression } from './kit'

/** The solid-ink eye's swatch: the darkest stone, as ink reads on most fur. */
const INK_SWATCH = PAL.stone[900]

const props = withDefaults(
  defineProps<{
    /** The saved look. */
    look: FamiliarLook
    save: (look: FamiliarLook) => Promise<unknown>
    /** For the error toast: `Couldn't save Pip's look`. */
    name?: string
    disabled?: boolean
    /** Shown beside Save while disabled. */
    disabledHint?: string
    /** Offer the fur tone. */
    tones?: boolean
  }>(),
  { name: 'Familiar', disabled: false, disabledHint: undefined, tones: true }
)

const emit = defineEmits<{ saved: [] }>()

const draft = ref<FamiliarLook>({ ...props.look })
const preview = ref<FamiliarExpression>('idle')
const saving = ref(false)

const same = (a: FamiliarLook, b: FamiliarLook): boolean =>
  a.species === b.species && a.color === b.color && a.eye === b.eye && a.tone === b.tone

// A look saved elsewhere (another window) replaces the draft unless you've changed it.
watch(
  () => props.look,
  (now, before) => {
    if (same(draft.value, before)) draft.value = { ...now }
  }
)

const dirty = computed(() => !same(draft.value, props.look))
const isDefaults = computed(() => same(draft.value, defaultsOf(draft.value.species)))

const toneItems = FAMILIAR_TONES.map((t) => ({ value: t, label: TONES[t].label }))
const expressionItems = (Object.keys(EXPR) as FamiliarExpression[]).map((e) => ({
  value: e,
  label: EXPR[e].label,
  description: EXPR[e].hint
}))

const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** What the picked animal's accent paints: eyes for the cat and fox, another part for the rest. */
const accentSpec = computed(() => SPECIES[draft.value.species].accent)
/** Ink is a real colour on eyes and noses; on ears, a face or spots it means none. */
const inkIsColour = computed(() => ['eyes', 'nose'].includes(accentSpec.value.part))

function accentTitle(accent: FamiliarEyeColor): string {
  const part = accentSpec.value.label.toLowerCase()
  if (accent === 'ink') return inkIsColour.value ? `Ink ${part}` : `No ${part} colour`
  return `${title(accent)} ${part}`
}

function defaultsOf(species: FamiliarSpeciesId): FamiliarLook {
  const { color, eye, tone = 'soft' } = SPECIES[species].colors
  // Without the tone control, the tone stays as the look has it.
  return { species, color, eye, tone: props.tones ? tone : props.look.tone }
}

/** A new animal comes in its own colours. */
function pickSpecies(species: FamiliarSpeciesId): void {
  draft.value = defaultsOf(species)
}

function reset(): void {
  draft.value = defaultsOf(draft.value.species)
}

async function saveDraft(): Promise<void> {
  saving.value = true
  try {
    await props.save({ ...draft.value })
    emit('saved')
  } catch (error) {
    notifyError({
      title: `Couldn't save ${props.name}'s look`,
      error,
      description: 'Your pick is still here. Try Save again.'
    })
  } finally {
    saving.value = false
  }
}
</script>
