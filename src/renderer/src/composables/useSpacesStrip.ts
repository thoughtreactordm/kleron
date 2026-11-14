/**
 * WS35 strip proof: shared state for the Spaces strip and the logo toggle.
 *
 * PROOF ONLY. The spaces here are mock data mixed with the real current
 * project, so the Hub's and the strip's look and behaviour can be judged
 * before the space registry (WS35 P1) and live spaces (P2) exist. Switching,
 * opening and suspending mock spaces are simulated: they move the "current"
 * marker and flip `live`, and show the real project's grid. Hub ↔ space is
 * real. See spec-hub, Navigation.
 *
 * The space registry (WS35-1) is real: `useSpaceRegistry` mirrors it, and
 * `toStripSpace` builds a tile from an entry. The consumer cards swap the mock
 * seed, `REAL_ID` and `MOCK_SIBLING_FOLDERS` over to it.
 */
import { computed, markRaw, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import { liveSpaceId, localPath, type SpaceEntry } from '@shared/spaces'
import { dirname, join } from 'path-browserify'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { atHub } from '@renderer/composables/hubState'
import { openWorkspaceAt } from '@renderer/composables/useWorkspaceCommands'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'

export type SpaceStatus = 'running' | 'idle' | 'needs-you'

export interface SpaceAttention {
  kind: 'permission' | 'ask_user' | 'approval' | 'unreachable'
  label: string
  /** epoch ms the item was raised; the oldest unresolved one drives the sort */
  createdAt: number
}

/** Each attention kind's icon, wherever an item is listed. */
export function attentionIcon(kind: SpaceAttention['kind']): string {
  return {
    permission: 'i-lucide-shield-question',
    ask_user: 'i-lucide-message-circle-question',
    approval: 'i-lucide-stamp',
    unreachable: 'i-lucide-unplug'
  }[kind]
}

export interface StripSpace {
  id: string
  name: string
  /** display location: `Local`, `SSH homelab.local`, `Devcontainer` */
  location: string
  branch: string | null
  pinned: boolean
  pinOrder?: number
  live: boolean
  /** epoch ms the space became live; tie-break for spaces with nothing pending */
  openedAt: number
  /** epoch ms the space was last opened, for the inactive peek */
  lastOpened: number
  attention: SpaceAttention[]
  agents: { name: string; step: string }[]
  devServers: string[]
  board: { todo: number; doing: number; review: number } | null
  /** the space's folder, when it is on this machine; its icon is looked up there */
  path?: string
  /** the project's own app icon as a data URL, when one was found */
  icon?: string
}

/**
 * The tile's fallback mark: two uppercase letters, the initials of the first
 * two words (`kleron-site` → KS, `mediaTools` → MT) or the first two letters of
 * a one-word name (`oscine` → OS).
 */
export function monogram(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const mark = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return mark.toUpperCase()
}

const MIN = 60_000
const REAL_ID = 'current-project'

function seed(): StripSpace[] {
  const now = Date.now()
  return [
    {
      id: 'oscine',
      name: 'oscine',
      location: 'Local',
      branch: 'feat/smart-playlists',
      pinned: true,
      pinOrder: 0,
      live: true,
      openedAt: now - 90 * MIN,
      lastOpened: now - 90 * MIN,
      attention: [],
      agents: [{ name: 'Claude', step: 'Running tests' }],
      devServers: [':5173'],
      board: { todo: 6, doing: 2, review: 1 }
    },
    {
      id: 'kleron-site',
      name: 'kleron-site',
      location: 'Local',
      branch: 'main',
      pinned: true,
      pinOrder: 1,
      live: false,
      openedAt: 0,
      lastOpened: now - 3 * 24 * 60 * MIN,
      attention: [],
      agents: [],
      devServers: [],
      board: null
    },
    {
      id: 'dotfiles',
      name: 'dotfiles',
      location: 'Local',
      branch: 'main',
      pinned: true,
      pinOrder: 2,
      live: true,
      openedAt: now - 40 * MIN,
      lastOpened: now - 40 * MIN,
      attention: [],
      agents: [],
      devServers: [],
      board: null
    },
    {
      id: 'media-tools',
      name: 'media-tools',
      location: 'Devcontainer',
      branch: 'fix/ffmpeg-probe',
      pinned: false,
      live: true,
      openedAt: now - 30 * MIN,
      lastOpened: now - 30 * MIN,
      attention: [
        { kind: 'permission', label: 'Codex wants to run `npm install`', createdAt: now - 6 * MIN }
      ],
      agents: [{ name: 'Codex', step: 'Waiting for permission' }],
      devServers: [],
      board: { todo: 3, doing: 1, review: 0 }
    },
    {
      id: 'nas-backup',
      name: 'nas-backup',
      location: 'SSH homelab.local',
      branch: 'main',
      pinned: false,
      live: true,
      openedAt: now - 20 * MIN,
      lastOpened: now - 20 * MIN,
      attention: [
        { kind: 'ask_user', label: 'Which snapshot should be pruned?', createdAt: now - 2 * MIN }
      ],
      agents: [{ name: 'Claude', step: 'Asked a question' }],
      devServers: [],
      board: null
    },
    {
      id: 'familiar-lab',
      name: 'familiar-lab',
      location: 'Local',
      branch: 'ws31/p3-schedules',
      pinned: false,
      live: true,
      openedAt: now - 10 * MIN,
      lastOpened: now - 10 * MIN,
      attention: [],
      agents: [{ name: 'Vivi', step: 'Drafting the brief' }],
      devServers: [],
      board: { todo: 9, doing: 1, review: 2 }
    }
  ]
}

/** Mock spaces that exist beside the real project on disk, so their icon lookup is real. */
const MOCK_SIBLING_FOLDERS = new Set(['oscine', 'kleron-site'])
/** Icon lookups by folder: undefined = not asked yet, null = none found. */
const icons = reactive(new Map<string, string | null>())

function iconFor(path: string | undefined): string | undefined {
  return path ? (icons.get(path) ?? undefined) : undefined
}

const masks = new Map<string, string | null>()

/**
 * An SVG icon as a CSS mask, so the tile can fill it with a theme colour
 * (currentColor) instead of the project's own palette. A full-size background
 * plate (the first shape painted, a rect or circle covering the viewBox, common
 * in app icons and favicons) is dropped first, or the mask would be a solid tile.
 * Null for raster icons, which keep their own colours. Memoised per icon.
 */
export function svgMask(icon: string | undefined): string | null {
  if (!icon?.startsWith('data:image/svg+xml')) return null
  const cached = masks.get(icon)
  if (cached !== undefined) return cached
  let mask: string | null = null
  try {
    const source = atob(icon.slice(icon.indexOf(',') + 1))
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
    const svg = doc.documentElement
    if (svg.nodeName === 'svg') {
      const [, , vbW, vbH] = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
      const plate = firstShape(svg)
      const shapes = svg.querySelectorAll(SHAPES).length
      if (plate && shapes > 1 && isPlate(plate, vbW, vbH)) plate.remove()
      mask = `url("data:image/svg+xml;utf8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}")`
    }
  } catch {
    mask = null // unreadable svg: show it as an image instead
  }
  masks.set(icon, mask)
  return mask
}

const SHAPES = 'path,rect,circle,ellipse,polygon,polyline,line,use,text,image'
/** Elements that draw nothing; skipped when looking for the first shape. */
const NON_DRAWING = new Set(['defs', 'metadata', 'title', 'desc', 'style', 'sodipodi:namedview'])

/**
 * The first shape painted, in document order: a plate sits behind everything
 * else, often inside an editor's layer group (Inkscape) after its metadata.
 */
function firstShape(parent: Element): Element | null {
  for (const child of Array.from(parent.children)) {
    if (NON_DRAWING.has(child.nodeName)) continue
    if (child.nodeName === 'g') {
      const inner = firstShape(child)
      if (inner) return inner
      continue
    }
    return child
  }
  return null
}

function isPlate(el: Element, vbW: number, vbH: number): boolean {
  const num = (name: string): number => Number(el.getAttribute(name) ?? 0)
  const covers = (value: string | null, full: number): boolean =>
    value === '100%' || (Number.isFinite(full) && Number(value) >= full * 0.95)
  if (el.nodeName === 'rect') {
    return (
      num('x') <= 0 &&
      num('y') <= 0 &&
      covers(el.getAttribute('width'), vbW) &&
      covers(el.getAttribute('height'), vbH)
    )
  }
  if (el.nodeName === 'circle') {
    return Number.isFinite(vbW) && num('r') >= (Math.min(vbW, vbH) / 2) * 0.95
  }
  return false
}

/** Ask main once per folder; called from a watcher, never from a computed. */
function ensureIcon(path: string): void {
  if (icons.has(path)) return
  icons.set(path, null)
  window.api
    .projectSpaceIcon(path)
    .then((url) => icons.set(path, url))
    .catch(() => icons.set(path, null)) // no icon is fine: the monogram stands in
}

const open = ref(false)
/** In the Hub, the Spaces column is full width (true) or the strip (false). H15. */
const hubColumnExpanded = ref(true)
/** A Hub ↔ space change is animating. */
const switching = ref(false)

/** How long a Hub ↔ space change runs, delay included (App.vue's stage classes). */
export const SWITCH_MS = 380

/**
 * Native views (Preview, artifacts) paint above the DOM, so they can't fade
 * with the grid. While the space is behind the Hub, or on its way in or out,
 * they show their still frame (which does move with the grid) or nothing.
 */
export const spaceVeiled = computed(() => atHub.value || switching.value)

let switchTimer: number | undefined
function beginSwitch(): void {
  switching.value = true
  window.clearTimeout(switchTimer)
  switchTimer = window.setTimeout(() => (switching.value = false), SWITCH_MS)
}

/** Sets the Hub flag, animating only when it actually changes. */
function setAtHub(value: boolean): void {
  if (atHub.value === value) return
  beginSwitch()
  atHub.value = value
}

const mock = ref<StripSpace[]>(seed())
/** null = the real project is current (or none, on the Hub) */
const simulatedCurrent = ref<string | null>(null)
const realOpenedAt = Date.now() - 5 * MIN

export function spaceStatus(space: StripSpace): SpaceStatus {
  if (space.attention.length > 0) return 'needs-you'
  return space.agents.length > 0 || space.devServers.length > 0 ? 'running' : 'idle'
}

/**
 * H19: pins in fixed `pinOrder` slots; the other live spaces with the
 * longest-waiting unresolved attention item first, then the ones with nothing
 * pending in the order they were opened.
 */
export function orderStrip(spaces: StripSpace[]): { pinned: StripSpace[]; others: StripSpace[] } {
  const pinned = spaces
    .filter((s) => s.pinned)
    .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
  const oldest = (s: StripSpace): number =>
    s.attention.length ? Math.min(...s.attention.map((a) => a.createdAt)) : Infinity
  const others = spaces
    .filter((s) => !s.pinned && s.live)
    .sort((a, b) => oldest(a) - oldest(b) || a.openedAt - b.openedAt)
  return { pinned, others }
}

// --- the space registry (WS35-1) --------------------------------------------
//
// Main owns the registry (`spaces:*` IPC); this is the window's mirror,
// refreshed on every `spaces:changed`. Opens are recorded where they happen
// (app store, workspace store), not here.

/** Every known space, most recently opened first. */
const registry = ref<SpaceEntry[]>([])
let registryWired = false

async function loadRegistry(): Promise<void> {
  try {
    registry.value = await window.api.spacesList()
  } catch (err) {
    notifyError({ title: "Couldn't load your spaces", error: err })
  }
}

function wireRegistry(): void {
  if (registryWired) return
  registryWired = true
  window.api.onSpacesChanged(() => void loadRegistry())
  void loadRegistry()
}

/** A strip tile's location label: `Local`, `SSH homelab.local`, `Devcontainer`. */
function locationLabel(entry: SpaceEntry): string {
  const loc = entry.location
  if (loc.type === 'ssh') return `SSH ${loc.host}`
  return loc.type === 'devcontainer' ? 'Devcontainer' : 'Local'
}

/**
 * A registry entry as a strip tile. Runtime fields the registry doesn't know
 * (branch, agents, attention, board) start empty for the caller to fill.
 */
export function toStripSpace(entry: SpaceEntry, live: boolean): StripSpace {
  const lastOpened = new Date(entry.lastOpened).getTime()
  const path = entry.location.type === 'ssh' ? undefined : entry.location.path
  return {
    id: entry.id,
    name: entry.name,
    location: locationLabel(entry),
    branch: null,
    pinned: entry.pinned,
    pinOrder: entry.pinOrder,
    live,
    openedAt: live ? lastOpened : 0,
    lastOpened,
    attention: [],
    agents: [],
    devServers: [],
    board: null,
    path,
    icon: iconFor(path)
  }
}

export interface SpaceRegistryApi {
  /** Every known space, most recently opened first. */
  entries: Readonly<Ref<readonly SpaceEntry[]>>
  /** Derived, never stored. In P1 the live space is the one this window has open. */
  liveId: ComputedRef<string | null>
  setPinned: (id: string, pinned: boolean) => Promise<void>
  /** Pins in this order; pins left out follow. */
  reorderPins: (ids: string[]) => Promise<void>
  rename: (id: string, name: string) => Promise<void>
  /** Forget a space; its folder is untouched. */
  remove: (id: string) => Promise<void>
  /** Show its folder (or workspace file) in the OS file manager. */
  reveal: (id: string) => Promise<void>
  /**
   * Open a space this window doesn't have open: in P1, a normal project (or
   * workspace) switch. Resolves true once it is the live space.
   */
  open: (entry: SpaceEntry) => Promise<boolean>
}

/** Run a registry change; the broadcast refreshes the mirror. Failures are reported. */
async function change(title: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    notifyError({ title, error: err })
  }
}

export function useSpaceRegistry(): SpaceRegistryApi {
  wireRegistry()
  const appStore = useAppStore()
  const workspaceStore = useWorkspaceStore()
  const liveId = computed(() =>
    liveSpaceId(
      registry.value,
      appStore.currentProject?.path ?? null,
      workspaceStore.workspace?.filePath ?? null
    )
  )
  return {
    entries: registry,
    liveId,
    setPinned: (id, pinned) =>
      change(pinned ? "Couldn't pin the space" : "Couldn't unpin the space", () =>
        window.api.spacesSetPinned(id, pinned)
      ),
    reorderPins: (ids) =>
      change("Couldn't reorder pinned spaces", () => window.api.spacesReorderPins(ids)),
    rename: (id, name) =>
      change("Couldn't rename the space", () => window.api.spacesRename(id, name)),
    remove: (id) => change("Couldn't remove the space", () => window.api.spacesRemove(id)),
    reveal: (id) => change("Couldn't reveal the space's folder", () => window.api.spacesReveal(id)),
    open: async (entry) => {
      if (entry.id === liveId.value) return true
      const path = localPath(entry)
      if (!path) return false
      try {
        if (entry.kind === 'workspace') {
          // openWorkspaceAt reports its own failures.
          if (!(await openWorkspaceAt(path))) return false
        } else if (!(await appStore.openProject({ path, name: entry.name }))) {
          notifyError({
            title: `${entry.name} is already open`,
            description: 'It is open in another Kleron window. Switch to that window.'
          })
          return false
        }
      } catch (err) {
        notifyError({ title: `Couldn't open ${entry.name}`, error: err })
        return false
      }
      // Still not live: onboarding stopped the open to ask for a mode first.
      return liveId.value === entry.id
    }
  }
}

export interface SpacesStripApi {
  /** The persistent registry the strip's tiles are built from (`toStripSpace`). */
  registry: SpaceRegistryApi
  open: Ref<boolean>
  atHub: Ref<boolean>
  hubColumnExpanded: Ref<boolean>
  spaces: ComputedRef<StripSpace[]>
  currentId: ComputedRef<string | null>
  attentionElsewhere: ComputedRef<boolean>
  /** unresolved items in other live spaces; a rise restarts the logo's cycle */
  attentionCount: ComputedRef<number>
  /** H15: in a space it opens and closes the strip; in the Hub it folds the Spaces column */
  toggle: () => void
  goHub: () => void
  /**
   * Leave the Hub for a space. The Spaces column folds into the strip, which
   * stays open in the space (H15: the strip stays put, only the area to its
   * right changes). Mock spaces stand in on the real project's grid.
   */
  enterSpace: (id: string) => void
  /** Hub ↔ space follows the real project; see `atHub`. */
  syncToProject: (hasProject: boolean) => void
  switchTo: (id: string) => void
  suspend: (id: string) => void
  raiseAttention: () => void
  resolveAll: () => void
  addLiveSpace: () => void
  togglePin: (id: string) => void
  reset: () => void
}

export function useSpacesStrip(): SpacesStripApi {
  const appStore = useAppStore()
  const gitStore = useGitStore()
  const toast = useToast()
  const registry = useSpaceRegistry()

  const spaces = computed<StripSpace[]>(() => {
    const project = appStore.currentProject
    if (!project) return mock.value
    const parent = dirname(project.path)
    const withIcons = mock.value.map((s) => {
      if (!MOCK_SIBLING_FOLDERS.has(s.id)) return s
      const path = join(parent, s.id)
      return { ...s, path, icon: iconFor(path) }
    })
    const real: StripSpace = {
      id: REAL_ID,
      name: project.name,
      location: 'Local',
      branch: gitStore.branch,
      pinned: false,
      live: true,
      openedAt: realOpenedAt,
      lastOpened: realOpenedAt,
      attention: [],
      agents: [],
      devServers: [],
      board: null,
      path: project.path,
      icon: iconFor(project.path)
    }
    return [...withIcons.filter((s) => s.name !== project.name), real]
  })

  watch(
    () => spaces.value.flatMap((s) => (s.path ? [s.path] : [])),
    (paths) => paths.forEach(ensureIcon),
    { immediate: true }
  )

  const currentId = computed(
    () => simulatedCurrent.value ?? (appStore.currentProject ? REAL_ID : null)
  )

  /** The logo dot: another live space needs you (the visible one's prompts are on screen). */
  const attentionElsewhere = computed(() =>
    spaces.value.some((s) => s.live && s.id !== currentId.value && s.attention.length > 0)
  )

  const attentionCount = computed(() =>
    spaces.value
      .filter((s) => s.live && s.id !== currentId.value)
      .reduce((n, s) => n + s.attention.length, 0)
  )

  function toggle(): void {
    if (atHub.value) hubColumnExpanded.value = !hubColumnExpanded.value
    else open.value = !open.value
  }

  function goHub(): void {
    setAtHub(true)
  }

  function enterSpace(id: string): void {
    if (!appStore.currentProject) {
      // Nothing real to show: the mock spaces borrow the real project's grid.
      toast.add({
        title: 'Mock space',
        description: 'Open a real project from Inactive to see the switch into a space.',
        icon: markRaw(HubGlyph),
        color: 'neutral'
      })
      return
    }
    switchTo(id)
    open.value = true
    setAtHub(false)
  }

  function syncToProject(hasProject: boolean): void {
    if (!hasProject) setAtHub(true)
    else if (atHub.value) setAtHub(false)
  }

  function switchTo(id: string): void {
    const space = mock.value.find((s) => s.id === id)
    if (space && !space.live) {
      space.live = true
      space.openedAt = Date.now()
    }
    if (space) space.lastOpened = Date.now()
    // The real space goes by its registry id in the Hub's Spaces column.
    simulatedCurrent.value = id === REAL_ID || id === registry.liveId.value ? null : id
    // Visiting a space doesn't resolve its attention items (spec-hub, H19).
  }

  function suspend(id: string): void {
    const space = mock.value.find((s) => s.id === id)
    if (!space) return
    space.live = false
    space.attention = []
    space.agents = []
    space.devServers = []
    if (simulatedCurrent.value === id) simulatedCurrent.value = null
  }

  // --- proof controls -------------------------------------------------------

  function raiseAttention(): void {
    const candidates = mock.value.filter((s) => s.live && s.id !== currentId.value)
    const pick = candidates[Math.floor(Math.random() * candidates.length)]
    if (!pick) return
    pick.attention.push({
      kind: 'approval',
      label: 'Vivi wants to open a PR',
      createdAt: Date.now()
    })
  }

  function resolveAll(): void {
    for (const s of mock.value) s.attention = []
  }

  function addLiveSpace(): void {
    const n = mock.value.filter((s) => s.id.startsWith('scratch-')).length + 1
    const now = Date.now()
    mock.value.push({
      id: `scratch-${n}`,
      name: `scratch-${n}`,
      location: 'Local',
      branch: 'main',
      pinned: false,
      live: true,
      openedAt: now,
      lastOpened: now,
      attention: [],
      agents: [{ name: 'Claude', step: 'Thinking' }],
      devServers: [],
      board: null
    })
  }

  function togglePin(id: string): void {
    const space = mock.value.find((s) => s.id === id)
    if (!space) return
    space.pinned = !space.pinned
    space.pinOrder = space.pinned
      ? Math.max(-1, ...mock.value.filter((s) => s.pinned).map((s) => s.pinOrder ?? 0)) + 1
      : undefined
  }

  function reset(): void {
    mock.value = seed()
    simulatedCurrent.value = null
  }

  return {
    registry,
    open,
    atHub,
    hubColumnExpanded,
    spaces,
    currentId,
    attentionElsewhere,
    attentionCount,
    toggle,
    goHub,
    enterSpace,
    syncToProject,
    switchTo,
    suspend,
    raiseAttention,
    resolveAll,
    addLiveSpace,
    togglePin,
    reset
  }
}
