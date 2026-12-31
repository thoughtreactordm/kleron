import { computed, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HUB_ADDRESS_SIGILS,
  parseAddress,
  type SquadRosterEntry
} from '@shared/familiar/squadThread'
import { useChatTypeaheads, type HubMentionItem } from '../useChatTypeaheads'
import { computeHubStageInsets } from '../useShellLayout'
import {
  SIDECHAT_DEFAULT_WIDTH,
  SIDECHAT_MAX_WIDTH,
  SIDECHAT_MIN_WIDTH,
  useHubSideChat
} from '../useHubSideChat'
import {
  parseHubVaultDragPayload,
  serializeHubVaultDragPayload,
  vaultArtifactIcon,
  vaultFileIcon
} from '../useHubVault'

const VIVI: SquadRosterEntry = {
  id: 'vivi',
  name: 'Vivi',
  avatar: { species: 'frog', color: 'indigo' },
  outcome: 'Builds features and fixes bugs',
  on: true,
  agent: null
}

const CID: SquadRosterEntry = {
  id: 'cid',
  name: 'Cid',
  avatar: { species: 'owl', color: 'amber' },
  outcome: 'Manages specs and roadmap',
  on: true,
  agent: null
}

describe('Hub composer Familiar addressing & @ mentions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('parses both @name and !name at the start of a Hub message', () => {
    const roster = [VIVI, CID]
    expect(parseAddress('@vivi check the tests', roster, HUB_ADDRESS_SIGILS)).toEqual({
      familiar: 'vivi',
      text: 'check the tests'
    })
    expect(parseAddress('!Cid draft a spec', roster, HUB_ADDRESS_SIGILS)).toEqual({
      familiar: 'cid',
      text: 'draft a spec'
    })
    // Default sigils remain `!` for non-Hub callers.
    expect(parseAddress('@vivi check the tests', roster)).toBeNull()
  })

  it('surfaces Familiars above Hub vault items on @ in Hub chat and never leaks Space files', () => {
    const input = ref('@')
    const projectFiles = ref(['src/leaked-space-file.ts'])
    const hubItems = computed<HubMentionItem[]>(() => [
      {
        kind: 'hub-file',
        relPath: 'brief.txt',
        fullPath: '/hub/files/brief.txt',
        name: 'brief.txt'
      },
      { kind: 'hub-wiki', name: 'roadmap', title: 'Roadmap', filePath: '/hub/wiki/roadmap.md' },
      { kind: 'hub-artifact', id: 'art-1', title: 'Wireframe', artifactType: 'html' }
    ])
    const onSelectHubItem = vi.fn()

    const { mentionMenu } = useChatTypeaheads({
      input,
      projectFiles,
      isHub: computed(() => true),
      hubItems,
      onSelectHubItem,
      familiars: computed(() => [VIVI, CID])
    })

    expect(mentionMenu.isOpen.value).toBe(true)
    const kinds = mentionMenu.filtered.value.map((i) => i.kind)
    expect(kinds).toEqual(['familiar', 'familiar', 'hub-file', 'hub-wiki', 'hub-artifact'])

    // Selecting a Familiar via `@` inserts `@<id> `.
    mentionMenu.select(0)
    expect(input.value).toBe('@vivi ')

    // Selecting a Hub item via `@` strips the token and invokes onSelectHubItem to pin it.
    input.value = 'Look at @road'
    expect(mentionMenu.filtered.value).toHaveLength(1)
    expect(mentionMenu.filtered.value[0].kind).toBe('hub-wiki')
    mentionMenu.select(0)
    expect(onSelectHubItem).toHaveBeenCalledWith(hubItems.value[1])
    expect(input.value).toBe('Look at ')
  })

  it('keeps ! addressing for Familiars and Space @ for projectFiles', () => {
    const input = ref('!ci')
    const { mentionMenu } = useChatTypeaheads({
      input,
      projectFiles: ref(['src/app.ts']),
      isHub: computed(() => true),
      hubItems: computed(() => []),
      familiars: computed(() => [VIVI, CID])
    })
    expect(
      mentionMenu.filtered.value.map((i) => (i.kind === 'familiar' ? i.familiar.id : ''))
    ).toEqual(['cid'])
    mentionMenu.select(0)
    expect(input.value).toBe('!cid ')

    // In Space chat (`isHub: false`), `@` still lists projectFiles only.
    const spaceInput = ref('@app')
    const spaceTypeaheads = useChatTypeaheads({
      input: spaceInput,
      projectFiles: ref(['src/app.ts']),
      isHub: computed(() => false),
      familiars: computed(() => [])
    })
    expect(spaceTypeaheads.mentionMenu.filtered.value).toEqual([
      { kind: 'file', path: 'src/app.ts' }
    ])
  })
})

describe('Hub stage viewport centering & SideChat resizing', () => {
  it('keeps the Hub reading column, Radar, and scrollbar locked at viewport center across sidebar and SideChat toggles on wide displays', () => {
    const expandedClosed = computeHubStageInsets(1920, 300, 0)
    const collapsedClosed = computeHubStageInsets(1920, 64, 0)
    const expandedOpen = computeHubStageInsets(1920, 300, 424)

    // Exact same left & right insets across all three states: 0px movement for text, Radar, and scrollbar.
    expect(expandedClosed).toEqual({ padLeft: 448, padRight: 448 })
    expect(collapsedClosed).toEqual({ padLeft: 448, padRight: 448 })
    expect(expandedOpen).toEqual({ padLeft: 448, padRight: 448 })
  })

  it('yields smoothly without overlapping sidebar or SideChat on narrower screens', () => {
    const narrow = computeHubStageInsets(1280, 300, 424)
    expect(narrow.padLeft).toBe(300)
    expect(narrow.padRight).toBe(424)

    const medium = computeHubStageInsets(1440, 300, 0)
    expect(medium.padLeft).toBe(300)
    expect(1440 - medium.padLeft - medium.padRight).toBe(1024)
  })

  it('clamps and resets docked SideChat width cleanly', () => {
    const sideChat = useHubSideChat()
    sideChat.resetDockedWidth()
    expect(sideChat.dockedWidth.value).toBe(SIDECHAT_DEFAULT_WIDTH)

    sideChat.setDockedWidth(100)
    expect(sideChat.dockedWidth.value).toBe(SIDECHAT_MIN_WIDTH)

    sideChat.setDockedWidth(2000)
    expect(sideChat.dockedWidth.value).toBe(SIDECHAT_MAX_WIDTH)
    expect(sideChat.effectiveDockedWidth(900)).toBeLessThanOrEqual(Math.floor(900 * 0.55))

    sideChat.resetDockedWidth()
    expect(sideChat.dockedWidth.value).toBe(SIDECHAT_DEFAULT_WIDTH)
  })
})

describe('Hub Vault drag payload & visual helpers', () => {
  it('round-trips valid drag payloads and rejects malformed input', () => {
    const raw = serializeHubVaultDragPayload({ kind: 'wiki', id: 'roadmap' })
    expect(parseHubVaultDragPayload(raw)).toEqual({ kind: 'wiki', id: 'roadmap' })
    expect(parseHubVaultDragPayload('')).toBeNull()
    expect(parseHubVaultDragPayload('not-json')).toBeNull()
    expect(parseHubVaultDragPayload(JSON.stringify({ kind: 'unknown', id: 'x' }))).toBeNull()
  })

  it('maps distinct icons for files and artifacts', () => {
    expect(vaultFileIcon('shot.png').icon).toBe('i-tabler-photo')
    expect(vaultFileIcon('index.ts').icon).toBe('i-tabler-file-code')
    expect(vaultFileIcon('report.pdf').icon).toBe('i-tabler-file-type-pdf')
    expect(vaultArtifactIcon('mermaid').icon).toBe('i-tabler-chart-dots-3')
    expect(vaultArtifactIcon('svg').icon).toBe('i-tabler-vector-bezier')
  })
})
