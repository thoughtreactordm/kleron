import { computed, type ComputedRef, type Ref } from 'vue'
import { SETTINGS_METADATA, SETTINGS_SECTIONS, type SettingsSectionId } from '@shared/settings'
import { useSettingsStore } from '@renderer/stores/settings'
import { PROFILE_FIELDS, profileFieldKey } from '@renderer/utils/routingProfileFields'

export interface SearchableEntry {
  id: string
  section: SettingsSectionId
  label: string
  description: string
  /** The collection row it's edited in (`SettingMetadata.item`), when it has one. */
  item?: string
}

/**
 * Settings UI that is not backed by a single settings key, so it has no
 * metadata entry of its own. Rendered behind `vis('<id>')` like a setting.
 */
const EXTRA_ENTRIES: SearchableEntry[] = [
  {
    id: 'experience.switcher',
    section: 'general',
    label: 'Experience Mode',
    description:
      'Switch between Lite, Nimble and Advanced, and see the settings you have customized away from your mode'
  },
  {
    id: 'appearance.panelSpacing',
    section: 'appearance',
    label: 'Panel Spacing',
    description:
      'Experimental: gaps between panels as rounded cards — Flush, Snug or Comfortable (theme override shape.panelGap)'
  },
  {
    id: 'mcp.library',
    section: 'bridge',
    label: 'External MCP Servers',
    description: 'MCP servers configured in Claude Code and Codex for this project and your account'
  },
  {
    id: 'storage.usage',
    section: 'storage',
    label: 'Disk usage',
    description:
      'Sizes of caches, speech models, delegate leftovers, chat history per space, backups and logs, with actions to clear them'
  },
  {
    id: 'providers.list',
    section: 'providers',
    label: 'Agents and models',
    description:
      'Sign-in and status for Claude, Codex, Cursor, Antigravity, Kiro, OpenRouter, Vercel AI Gateway and Ollama'
  },
  {
    id: 'preview.buildConfigs',
    section: 'preview',
    label: 'Build Configurations',
    description:
      'Named dev-server commands for each project folder, and which one the Preview panel runs'
  },
  {
    id: 'ollama.hardwareFit',
    section: 'ollama',
    label: 'Hardware fit',
    description:
      "Which installed Ollama models fit this machine's GPU, for chat, coding and delegates"
  },
  {
    id: 'ollama.abTest',
    section: 'ollama',
    label: 'A/B test',
    description: 'Run one prompt on several local models and compare their speed and answers'
  },
  {
    id: 'ollama.catalog',
    section: 'ollama',
    label: 'Model catalog',
    description: 'Browse and fetch local models, and review quarantined ones before they run'
  },
  {
    id: 'ollama.evaluation',
    section: 'ollama',
    label: 'Model evaluation',
    description: 'Measure your installed local models and find the best one for each kind of work'
  },
  // Discord page controls that aren't backed by settings keys.
  {
    id: 'squad.discord.connection',
    section: 'squad',
    item: 'discord',
    label: 'Connection',
    description:
      'Invite the bot to a server only you are in, and give it a channel. The invite asks for Manage Webhooks, so each Familiar can post as itself.'
  },
  {
    id: 'squad.discord.pairing',
    section: 'squad',
    item: 'discord',
    label: 'Pairing',
    description:
      'Press Pair, then run the command it shows in the channel the squad should use. Once paired, only you, in that channel, can answer: everyone and everywhere else is ignored.'
  },
  // A Familiar's page: a match lists every Familiar.
  {
    id: 'squad.familiar.look',
    section: 'squad',
    label: 'Look',
    description:
      "A Familiar's animal, fur and accent: how it shows on the Hub, in its thread and as its chat app avatar."
  },
  {
    id: 'squad.familiar.model',
    section: 'squad',
    label: 'Model',
    description:
      "Override the Squad default agent and reasoning effort for this Familiar's jobs and Hub thread."
  },
  {
    id: 'squad.familiar.domain',
    section: 'squad',
    label: 'Domain file',
    description: "A Familiar's outcome, triggers, agent and playbook, in a markdown file you edit."
  },
  {
    id: 'squad.aboutYou',
    section: 'squad',
    label: 'About you',
    description:
      "Shared preferences every Familiar reads (you.md). Individual rules live in each Familiar's playbook; living docs live in its Library."
  },
  // Routing profile fields: a match lists every profile with its value.
  ...PROFILE_FIELDS.map((f) => ({
    id: profileFieldKey(f.field),
    section: 'routing' as const,
    label: f.label,
    description: f.description
  }))
]

export const SEARCH_REGISTRY: readonly SearchableEntry[] = [
  ...SETTINGS_METADATA.filter((m) => !m.hidden).map((m) => ({
    id: m.key as string,
    section: m.group,
    label: m.label,
    description: m.description,
    item: m.item
  })),
  ...EXTRA_ENTRIES
]

/**
 * Search token listing the settings that diverge from the active experience mode, like VS Code's
 * `@modified`.
 */
export const CUSTOMIZED_QUERY = '@customized'

const SECTION_SEARCH_TEXT = new Map<SettingsSectionId, string>(
  SETTINGS_SECTIONS.map((s) => [
    s.id,
    `${s.label} ${'keywords' in s ? s.keywords : ''}`.toLowerCase()
  ])
)

/**
 * `items` adds entries known only at run time (rows like widgets, ids from
 * `itemEntryId`), so a search for a row's name finds it.
 */
export function useSettingsSearch(
  query: Ref<string>,
  items: () => readonly SearchableEntry[] = () => []
): {
  hasQuery: ComputedRef<boolean>
  matchedEntries: ComputedRef<Set<string> | null>
  matchedSections: ComputedRef<Set<string> | null>
  matchCount: ComputedRef<number>
} {
  const normalizedQuery = computed(() => query.value.trim().toLowerCase())
  const hasQuery = computed(() => normalizedQuery.value.length > 0)

  const registry = computed(() => [...SEARCH_REGISTRY, ...items()])

  const matchedEntries = computed<Set<string> | null>(() => {
    if (!hasQuery.value) return null
    const q = normalizedQuery.value
    if (q === CUSTOMIZED_QUERY) {
      const customized = useSettingsStore().customizedKeys as ReadonlySet<string>
      return new Set(SEARCH_REGISTRY.filter((e) => customized.has(e.id)).map((e) => e.id))
    }
    const matched = new Set<string>()

    for (const entry of registry.value) {
      const sectionText = SECTION_SEARCH_TEXT.get(entry.section) ?? ''
      const searchText = `${entry.id} ${entry.label} ${entry.description}`.toLowerCase()
      if (sectionText.includes(q) || searchText.includes(q)) {
        matched.add(entry.id)
      }
    }
    return matched
  })

  const matchedSections = computed<Set<string> | null>(() => {
    if (!matchedEntries.value) return null
    const sections = new Set<string>()
    for (const entry of registry.value) {
      if (matchedEntries.value.has(entry.id)) {
        sections.add(entry.section)
      }
    }
    return sections
  })

  const matchCount = computed(() => matchedEntries.value?.size ?? 0)

  return { hasQuery, matchedEntries, matchedSections, matchCount }
}

/** A searchable entry's label and description, for UI that isn't backed by a settings key. */
export function searchEntry(id: string): SearchableEntry | undefined {
  return SEARCH_REGISTRY.find((e) => e.id === id)
}
