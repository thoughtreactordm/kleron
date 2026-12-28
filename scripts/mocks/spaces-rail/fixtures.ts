import type { FamiliarAvatar } from '@shared/familiar/avatar'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'

/** Minimal vector diamond glyph encoded as base64 SVG so SpaceMark exercises its SVG mask path. */
const KLERON_SVG_ICON =
  'data:image/svg+xml;base64,' +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">' +
      '<path d="M12 2L21 12L12 22L3 12L12 2ZM12 6.5L7.5 12L12 17.5L16.5 12L12 6.5Z"/>' +
      '</svg>'
  )

export interface MockFamiliar {
  id: string
  name: string
  outcome: string
  look: FamiliarAvatar
  state: 'working' | 'needs-you' | 'idle' | 'asleep'
  askCount?: number
  doing: string
  spaceName?: string
  expression: FamiliarExpression
}

export interface RailVariant {
  id: 'baseline-52' | 'rail-64-portrait' | 'rail-64-badge' | 'rail-72-scaled'
  optionLabel: string
  title: string
  subtitle: string
  railWidthPx: number
  railWidthClass: string
  spaceButtonClass: string
  spaceMarkSize: 'md' | 'lg'
  hubGlyphClass: string
  familiarButtonClass: string
  avatarSize: number
  avatarBadge: boolean | 'always'
  avatarGaze: number | false
  dividerClass: string
  note: string
}

export const DOCKVIEW_COLLAPSED_RAIL_PX = 38

export const RAIL_VARIANTS: readonly RailVariant[] = [
  {
    id: 'baseline-52',
    optionLabel: 'Option 0 · Baseline',
    title: 'w-13 (52px) + 30px badge',
    subtitle: 'Current strip width with WS60-2 crisp circular ring & flat SVG',
    railWidthPx: 52,
    railWidthClass: 'w-13',
    spaceButtonClass: 'size-10 rounded-lg text-sm',
    spaceMarkSize: 'md',
    hubGlyphClass: 'size-5',
    familiarButtonClass: 'size-10 rounded-lg',
    avatarSize: 30,
    avatarBadge: true,
    avatarGaze: false,
    dividerClass: 'w-5',
    note: 'Minimal footprint (90px with Dockview edge rail). Zero layout churn if 30px badges already read clearly.'
  },
  {
    id: 'rail-64-portrait',
    optionLabel: 'Option 1a · 64px portraits',
    title: 'w-16 (64px) + 44px portraits',
    subtitle: 'Full silhouettes with live 2.5D cursor gaze',
    railWidthPx: 64,
    railWidthClass: 'w-16',
    spaceButtonClass: 'size-11 rounded-lg text-sm',
    spaceMarkSize: 'md',
    hubGlyphClass: 'size-5',
    familiarButtonClass: 'size-12 rounded-xl',
    avatarSize: 44,
    avatarBadge: false,
    avatarGaze: 160,
    dividerClass: 'w-6',
    note: '44px unlocks full ears/silhouettes + cursor gaze; +12px wider than baseline (102px with Dockview rail).'
  },
  {
    id: 'rail-64-badge',
    optionLabel: 'Option 1b · 64px badges',
    title: 'w-16 (64px) + 40px badges',
    subtitle: 'Larger zoomed circular badges with crisp ring',
    railWidthPx: 64,
    railWidthClass: 'w-16',
    spaceButtonClass: 'size-11 rounded-lg text-sm',
    spaceMarkSize: 'md',
    hubGlyphClass: 'size-5',
    familiarButtonClass: 'size-12 rounded-xl',
    avatarSize: 40,
    avatarBadge: 'always',
    avatarGaze: false,
    dividerClass: 'w-6',
    note: 'Same 64px footprint as 1a with high-contrast circular rings and extra breathing room around UChip badges.'
  },
  {
    id: 'rail-72-scaled',
    optionLabel: 'Option 2 · 72px scaled',
    title: 'w-18 (72px) + 48px portraits',
    subtitle: 'Scaled SpaceTile (size-12 / size-7 SpaceMark) + 48px portraits',
    railWidthPx: 72,
    railWidthClass: 'w-18',
    spaceButtonClass: 'size-12 rounded-xl text-base',
    spaceMarkSize: 'lg',
    hubGlyphClass: 'size-6',
    familiarButtonClass: 'size-13 rounded-xl',
    avatarSize: 48,
    avatarBadge: false,
    avatarGaze: 170,
    dividerClass: 'w-7',
    note: 'Most expressive portraits (48px), scaled SpaceMark (size-7); +20px wider (110px with Dockview rail).'
  }
]

const baseSpace = (id: string, name: string, overrides: Partial<StripSpace> = {}): StripSpace => ({
  id,
  name,
  location: 'Local',
  branch: 'ws60/integration',
  pinned: true,
  live: true,
  suspended: false,
  familiarsSkip: null,
  openedAt: 0,
  lastOpened: 0,
  attention: [],
  agents: [],
  devServers: [],
  board: null,
  ...overrides
})

export const MOCK_SPACES: readonly StripSpace[] = [
  baseSpace('kleron', 'kleron', {
    icon: KLERON_SVG_ICON,
    agents: [{ name: 'WS60-3', step: 'Building rail mock' }]
  }),
  baseSpace('kleron-site', 'kleron-site', {
    branch: 'w2/release-refresh',
    attention: [{ kind: 'approval', label: 'Ready to review PR #42', createdAt: 1 }]
  }),
  baseSpace('notes-vault', 'notes-vault', {
    live: false,
    suspended: true,
    branch: 'main'
  }),
  baseSpace('sandbox-ui', 'sandbox-ui', {
    pinned: false,
    branch: 'feat/tokens'
  })
]

export const MOCK_FAMILIARS: readonly MockFamiliar[] = [
  {
    id: 'pip',
    name: 'Pip',
    outcome: 'Keeps workspaces tidy and flags stale branches',
    look: { species: 'cat', color: 'midnight', eye: 'amber', tone: 'soft' },
    state: 'working',
    doing: 'Running monday hygiene in kleron',
    spaceName: 'kleron',
    expression: 'working'
  },
  {
    id: 'rydia',
    name: 'Rydia',
    outcome: 'Surfaces daily blockers and open product questions',
    look: { species: 'fox', color: 'amber', eye: 'emerald', tone: 'soft' },
    state: 'needs-you',
    askCount: 2,
    doing: '2 questions waiting for your call',
    spaceName: 'kleron-site',
    expression: 'needs'
  },
  {
    id: 'vivi',
    name: 'Vivi',
    outcome: 'Picks up bugfix and hardening cards in isolated worktrees',
    look: { species: 'owl', color: 'stone', eye: 'sky', tone: 'soft' },
    state: 'idle',
    doing: 'Watching the kanban board',
    expression: 'idle'
  },
  {
    id: 'mochi',
    name: 'Mochi',
    outcome: 'Audits accessibility contrast and visual polish',
    look: { species: 'axolotl', color: 'rose', eye: 'teal', tone: 'pastel' },
    state: 'asleep',
    doing: 'Switched off',
    expression: 'asleep'
  }
]

export const DOCKVIEW_EDGE_TABS = [
  { id: 'explorer', label: 'Explorer', icon: 'i-tabler-binary-tree', active: true },
  { id: 'agents', label: 'Agents', icon: 'i-tabler-robot', active: false },
  { id: 'git', label: 'Git', icon: 'i-tabler-git-branch', active: false }
] as const
