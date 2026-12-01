import { computed, type ComputedRef, type Ref } from 'vue'
import { SETTINGS_METADATA, SETTINGS_SECTIONS, type SettingsSectionId } from '@shared/settings'
import { useSettingsStore } from '@renderer/stores/settings'
import { PROFILE_FIELDS, profileFieldKey } from '@renderer/utils/routingProfileFields'

export interface SearchableEntry {
  id: string
  section: SettingsSectionId
  label: string
  description: string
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
    id: 'accounts.list',
    section: 'accounts',
    label: 'Agent Accounts',
    description:
      'Sign-in state for Claude, Codex, Kiro, Antigravity, OpenRouter and Vercel AI Gateway, with sign-in and re-check shortcuts'
  },
  {
    id: 'antigravity.status',
    section: 'agents',
    label: 'Antigravity CLI Status',
    description:
      'Whether agy is installed and signed in, the Google plan or API key it runs on, and the sign-in remedies'
  },
  {
    id: 'kiro.status',
    section: 'agents',
    label: 'Kiro CLI Status',
    description:
      'Detected kiro-cli version, whether it is new enough for ACP, and the login and doctor remedies'
  },
  {
    id: 'preview.buildConfigs',
    section: 'preview',
    label: 'Build Configurations',
    description:
      'Named dev-server commands for each project folder, and which one the Preview panel runs'
  },
  // Routing profile fields (RS14): a match lists every profile with its value.
  ...PROFILE_FIELDS.map((f) => ({
    id: profileFieldKey(f.field),
    section: 'routing' as const,
    label: f.label,
    description: f.description
  }))
]

/** Every searchable setting: all visible metadata entries plus the extras above. */
export const SEARCH_REGISTRY: readonly SearchableEntry[] = [
  ...SETTINGS_METADATA.filter((m) => !m.hidden).map((m) => ({
    id: m.key as string,
    section: m.group,
    label: m.label,
    description: m.description
  })),
  ...EXTRA_ENTRIES
]

/**
 * Search token listing the settings that diverge from the active experience
 * mode (WS24-6), like VS Code's `@modified`.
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
