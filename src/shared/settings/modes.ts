// ---------------------------------------------------------------------------
// Experience modes (WS24) — Lite / Nimble / Advanced as default layers
// ---------------------------------------------------------------------------
//
// A mode is a default layer, never a write: the effective value of a key is
// user override ?? mode default ?? base default. Each key declares its tier
// next to its metadata; this file derives the per-mode layer from those tiers.
// Advanced adds no layer — it is exactly SETTINGS_DEFAULTS.

import { SETTINGS_DEFAULTS } from './defaults'
import { SETTINGS_METADATA } from './metadata'
import type { SettingsSchema } from './types'

export type ExperienceMode = 'lite' | 'nimble' | 'advanced'

/** `experience.mode` as stored: `'unset'` until the onboarding gate picks one. */
export type StoredExperienceMode = ExperienceMode | 'unset'

/** Lowest mode first — a mode "includes" every mode before it. */
export const MODE_ORDER: readonly ExperienceMode[] = ['lite', 'nimble', 'advanced']

/**
 * How a setting behaves across modes.
 * - `{ min }` — booleans only: `false` in modes below `min`, the base default at and above it.
 * - `{ values }` — explicit per-mode defaults; modes without an entry keep the base default.
 * - `'ungated'` — the same in every mode (a sub-setting of a gated feature, or not a feature).
 */
export type SettingTier<V = SettingsSchema[keyof SettingsSchema]> =
  | { min: ExperienceMode }
  | { values: Partial<Record<ExperienceMode, V>> }
  | 'ungated'

/** Shared copy for the onboarding step, the switch modal and the agent steer. */
export const EXPERIENCE_MODE_COPY: Record<
  ExperienceMode,
  { label: string; icon: string; description: string; includes: string[] }
> = {
  lite: {
    label: 'Lite',
    icon: 'i-lucide-feather',
    description:
      'Chat-first. One conversation at a time, agents work in isolated worktrees, and the power tools stay out of the way.',
    includes: ['Chat', 'Explorer', 'Markdown & Wiki', 'Kanban', 'Artifacts & Media', 'Wellbeing']
  },
  nimble: {
    label: 'Nimble',
    icon: 'i-lucide-zap',
    description:
      'The full workspace — editor, terminal, git and preview — without the orchestration extras.',
    includes: [
      'Everything in Lite',
      'Editor & Terminal',
      'Git & Preview',
      'Agents & Insights',
      'Editor Mode & multiple chats',
      'Effort, permission & FAFO controls'
    ]
  },
  advanced: {
    label: 'Advanced',
    icon: 'i-lucide-rocket',
    description:
      'Everything Kleron has, including multi-folder workspaces, Ouro loops, widgets and agent preview control.',
    includes: [
      'Everything in Nimble',
      'Multi-folder workspaces',
      'Ouro loops',
      'Panel widgets',
      'Agent preview control'
    ]
  }
}

export function isExperienceMode(value: unknown): value is ExperienceMode {
  return typeof value === 'string' && (MODE_ORDER as readonly string[]).includes(value)
}

/** True when `mode` is at or above `min` in MODE_ORDER. */
export function modeAtLeast(mode: ExperienceMode, min: ExperienceMode): boolean {
  return MODE_ORDER.indexOf(mode) >= MODE_ORDER.indexOf(min)
}

const layerCache = new Map<ExperienceMode, Partial<SettingsSchema>>()

/**
 * The default layer a mode puts over SETTINGS_DEFAULTS. Only keys the mode
 * changes appear. Advanced and `'unset'` add nothing.
 */
export function resolveModeDefaults(mode: StoredExperienceMode): Partial<SettingsSchema> {
  if (mode === 'unset' || mode === 'advanced') return {}
  const cached = layerCache.get(mode)
  if (cached) return cached

  const layer: Record<string, unknown> = {}
  for (const meta of SETTINGS_METADATA) {
    const tier = meta.tier
    if (!tier || tier === 'ungated') continue
    if ('min' in tier) {
      if (!modeAtLeast(mode, tier.min)) layer[meta.key] = false
    } else if (mode in tier.values) {
      layer[meta.key] = tier.values[mode]
    }
  }
  layerCache.set(mode, layer as Partial<SettingsSchema>)
  return layer as Partial<SettingsSchema>
}

/** The value `key` falls back to in `mode` when the user has no override. */
export function resolveDefault<K extends keyof SettingsSchema>(
  key: K,
  mode: StoredExperienceMode
): SettingsSchema[K] {
  const layer = resolveModeDefaults(mode)
  return key in layer ? (layer[key] as SettingsSchema[K]) : SETTINGS_DEFAULTS[key]
}

/**
 * Keys a mode governs and the Settings UI shows (WS24-6): a tier other than
 * `'ungated'`, not `hidden`. A user override on one of these is a
 * *customization* — badged in Settings, counted in the switch summary, and
 * cleared by a switch that resets customizations.
 */
export const MODE_SETTING_KEYS: ReadonlySet<keyof SettingsSchema> = new Set(
  SETTINGS_METADATA.filter((m) => m.tier && m.tier !== 'ungated' && !m.hidden).map((m) => m.key)
)

/** One effective value a mode switch changes. */
export interface ModeSwitchChange {
  key: keyof SettingsSchema
  from: SettingsSchema[keyof SettingsSchema]
  to: SettingsSchema[keyof SettingsSchema]
}

/**
 * The effective changes of switching to `to`: mode keys whose resolved value
 * moves, given the overrides that survive the switch (`kept`). Overridden keys
 * stay put; a key dropped from `kept` falls back to `to`'s default.
 */
export function modeSwitchChanges(
  get: (key: keyof SettingsSchema) => SettingsSchema[keyof SettingsSchema],
  to: ExperienceMode,
  kept: ReadonlySet<keyof SettingsSchema>
): ModeSwitchChange[] {
  const changes: ModeSwitchChange[] = []
  for (const key of MODE_SETTING_KEYS) {
    if (kept.has(key)) continue
    const from = get(key)
    const next = resolveDefault(key, to)
    if (next !== from) changes.push({ key, from, to: next })
  }
  return changes
}

/** Read the stored mode, treating anything malformed as `'unset'`. */
export function parseExperienceMode(value: unknown): StoredExperienceMode {
  return isExperienceMode(value) ? value : 'unset'
}
