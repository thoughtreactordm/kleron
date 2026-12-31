/**
 * Shared state for the Spaces strip and the Hub's column. Tiles come from the space registry
 * (`useSpaceRegistry`); a hidden live space's attention is its chats' pending prompts, so its dot
 * and the strip order follow them. Suspend and Close end a space through the app store.
 */
import {
  computed,
  reactive,
  ref,
  watch,
  type ComputedRef,
  type Ref,
  type WritableComputedRef
} from 'vue'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useSettingsStore } from '@renderer/stores/settings'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import {
  countBoard,
  liveSpaceId,
  localPath,
  type BoardCounts,
  type FamiliarsSkip,
  type SpaceAttentionKind,
  type SpaceEntry,
  type SpaceId,
  type SpaceStatus,
  type SpaceStatusReport
} from '@shared/spaces'
import { canonicalLocalPath } from '@shared/platform'
import { swallowTransient } from '@shared/errorStrategy'
import {
  enterSpaceAction,
  spaceIdOf,
  type SpacesMenuAction,
  type SpacesMenuItem,
  type SpacesMenuModel,
  type SpacesMenuSection
} from '@shared/spacesMenu'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useChatStore } from '@renderer/stores/chat'
import { devServersIn } from '@renderer/composables/useUnsavedEditorsGate'
import { atHub } from '@renderer/composables/hubState'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { runVeiledSwitch, veilUp } from '@renderer/composables/spaceVeil'
import { recentlyShown } from '@renderer/composables/spaceGrids'
import { useLayoutStore } from '@renderer/stores/layout'
import { useNeedsYouBySpace, type NeedsYouItem } from '@renderer/composables/useNeedsYou'
import {
  openWorkspaceAt,
  workspacesEnabled
} from '@renderer/composables/commands/useWorkspaceCommands'
import { saveCurrentSpaceAsBlueprint } from '@renderer/composables/useSaveSpaceAsBlueprint'

export { countBoard, type BoardCounts, type SpaceStatus } from '@shared/spaces'
export {
  spaceContextualSubline,
  type SpaceContextualSubline,
  type SpaceSublineInput,
  type SpaceSublineTone
} from './spaceSubline'

export interface SpaceAttention {
  kind: SpaceAttentionKind
  label: string
  /** epoch ms the item was raised; the oldest unresolved one drives the sort */
  createdAt: number
  /** Owning conversation id when the item belongs to a chat turn. */
  conversationId?: string
}

export function attentionIcon(kind: SpaceAttention['kind']): string {
  return {
    permission: 'i-tabler-shield-question',
    ask_user: 'i-tabler-message-circle-question',
    approval: 'i-tabler-email-stamp',
    squad: 'i-tabler-paw',
    unreachable: 'i-tabler-plug-off'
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
  /** Parked by Suspend: not live, its tile kept in the strip, dimmed, for a one-click resume. */
  suspended: boolean
  /** Why Familiars' automatic runs skip it (switched off, no git); null when they run there. */
  familiarsSkip: FamiliarsSkip | null
  /** epoch ms the space became live; tie-break for spaces with nothing pending */
  openedAt: number
  /** epoch ms the space was last opened, for the inactive peek */
  lastOpened: number
  attention: SpaceAttention[]
  /** its chats with a turn running: the chat's title and what it is doing now */
  agents: { name: string; step: string; conversationId?: string }[]
  /** true when a background run finished in this space and has not been reviewed yet */
  readyToReview?: boolean
  devServers: string[]
  /** null until its peek first opens (`peekBoard`), or when it has no board */
  board: BoardCounts | null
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

/** Icon lookups by folder: undefined = not asked yet, null = none found. */
const icons = reactive(new Map<string, string | null>())

function iconFor(path: string | undefined): string | undefined {
  return path ? (icons.get(canonicalLocalPath(path)) ?? undefined) : undefined
}

const masks = new Map<string, string | null>()

/**
 * An SVG icon as a CSS mask, so the tile fills it with currentColor instead of the project's
 * palette. A full-size background plate (the first shape painted) is dropped first, or the mask
 * would be a solid tile. Null for raster icons, which keep their own colours.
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
      const explicitPlates = svg.querySelectorAll('[data-icon-plate]')
      if (explicitPlates.length > 0) {
        for (const el of explicitPlates) el.remove()
        for (const el of svg.querySelectorAll('[filter]')) el.removeAttribute('filter')
      } else {
        const [, , vbW, vbH] = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
        const plate = firstShape(svg)
        const shapes = svg.querySelectorAll(SHAPES).length
        if (plate && shapes > 1 && isPlate(plate, vbW, vbH)) plate.remove()
      }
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
  const key = canonicalLocalPath(path)
  if (icons.has(key)) return
  icons.set(key, null)
  window.api
    .projectSpaceIcon(path)
    .then((url) => icons.set(key, url))
    .catch(() => icons.set(key, null)) // no icon is fine: the monogram stands in
}

/**
 * The grid leaves room for the strip: taken as the strip opens (both animate
 * together), given back only after its fade-out ends (App.vue). Native views
 * re-measure when it flips, since the grid moves without necessarily resizing.
 */
export const stripReserved = ref(false)

/** A Hub ↔ space change is animating. */
const switching = ref(false)

/** How long a Hub ↔ space change runs, delay included (App.vue's stage classes). */
export const SWITCH_MS = 380

/**
 * Native views (Preview, artifacts) paint above the DOM, so they can't fade
 * with the grid. While the space is behind the Hub, on its way in or out, or
 * under the cold-return veil, they show their still frame (which does move
 * with the grid) or nothing.
 */
export const spaceVeiled = computed(() => atHub.value || switching.value || veilUp.value)

let switchTimer: number | undefined
/** Monotonic sequence for `enterSpace` / `goHub` so a newer navigation cancels older in-flight ones. */
let enterSpaceSeq = 0
function beginSwitch(): void {
  switching.value = true
  window.clearTimeout(switchTimer)
  switchTimer = window.setTimeout(() => (switching.value = false), SWITCH_MS)
}

function setAtHub(value: boolean): void {
  if (atHub.value === value) return
  if (atHub.value && !value) useHubSideChat().close()
  beginSwitch()
  atHub.value = value
}

export function spaceStatus(space: StripSpace): SpaceStatus {
  if (space.attention.length > 0) return 'needs-you'
  return space.agents.length > 0 || space.devServers.length > 0 ? 'running' : 'idle'
}

/**
 * Pins in fixed `pinOrder` slots; the other live spaces with the longest-waiting unresolved
 * attention item first, then the ones with nothing pending in the order they were opened, then the
 * suspended ones, most recently opened first.
 */
export function orderStrip(spaces: StripSpace[]): { pinned: StripSpace[]; others: StripSpace[] } {
  const pinned = spaces
    .filter((s) => s.pinned)
    .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
  const oldest = (s: StripSpace): number =>
    s.attention.length ? Math.min(...s.attention.map((a) => a.createdAt)) : Infinity
  const live = spaces
    .filter((s) => !s.pinned && s.live)
    .sort((a, b) => oldest(a) - oldest(b) || a.openedAt - b.openedAt)
  const parked = spaces
    .filter((s) => !s.pinned && s.suspended)
    .sort((a, b) => b.lastOpened - a.lastOpened)
  return { pinned, others: [...live, ...parked] }
}

// The space registry: main owns it (`spaces:*` IPC); this is the window's mirror, refreshed on
// every `spaces:changed`. Opens are recorded where they happen (app store, workspace store), not
// here.

/** Every known space, most recently opened first. */
const registry = ref<SpaceEntry[]>([])
let registryWired = false

async function loadRegistry(): Promise<void> {
  try {
    registry.value = await window.api.spacesList()
  } catch (err) {
    notifyError({
      title: "Couldn't load your spaces",
      error: err,
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: loadRegistry }]
    })
  }
}

function wireRegistry(): void {
  if (registryWired) return
  registryWired = true
  window.api.onSpacesChanged(() => void loadRegistry())
  void loadRegistry()
}

// Whether a live space's folder has git comes from main (the folder a job would work in). Re-read
// whenever the registry or the live set changes, so a `git init` shows up on the next open or
// switch.

const gitless = reactive(new Map<SpaceId, boolean>())
const gitChecking = new Set<SpaceId>()

function checkGit(id: SpaceId): void {
  if (gitChecking.has(id)) return
  gitChecking.add(id)
  window.api
    .spacesFamiliarsSkip(id)
    .then((skip) => gitless.set(id, skip === 'no-git'))
    // A glance: a failed check keeps what was shown.
    .catch(swallowTransient(undefined, 'space git check'))
    .finally(() => gitChecking.delete(id))
}

/** Why Familiars' automatic runs skip the space; no git wins, as the switch can't help it. */
function familiarsSkipOf(entry: SpaceEntry): FamiliarsSkip | null {
  if (gitless.get(entry.id)) return 'no-git'
  return entry.familiarsOff ? 'off' : null
}

// The kanban store holds only the shown space's board, so the peek reads a space's counts from
// main by its PM root, when its peek opens. A board change in a space already peeked refreshes its
// counts.

/** Live spaces whose background run finished while not viewed; cleared on view/SideChat. */
const readyToReviewSpaces = reactive(new Set<SpaceId>())

const boards = reactive(new Map<SpaceId, BoardCounts | null>())
let boardsWired = false

async function loadBoard(id: SpaceId): Promise<void> {
  const root = useAppStore().projectFor(id)?.path
  if (!root) return
  // A peek is a glance: a failed read keeps the last counts, quietly.
  const snapshot = await window.api
    .kanbanGetBoard(root)
    .catch(swallowTransient(undefined, 'space peek board'))
  if (snapshot !== undefined) boards.set(id, countBoard(snapshot))
}

/** A peek opened: read the space's board counts, and keep them current from then on. */
export function peekBoard(id: SpaceId): void {
  if (!boardsWired) {
    boardsWired = true
    window.api.onKanbanChanged((tag) => {
      const ids = tag?.spaceIds ?? (shownSpaceId.value ? [shownSpaceId.value] : [])
      for (const changed of ids) if (boards.has(changed)) void loadBoard(changed)
    })
  }
  void loadBoard(id)
}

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
    suspended: !live && entry.suspended === true,
    familiarsSkip: familiarsSkipOf(entry),
    openedAt: live ? lastOpened : 0,
    lastOpened,
    attention: [],
    agents: [],
    readyToReview: false,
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
  setFamiliarsOff: (id: string, off: boolean) => Promise<void>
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
    // change() reports its own failures, so a failed retry toasts again.
    notifyError({
      title,
      error: err,
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: () => change(title, run) }]
    })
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
    setFamiliarsOff: (id, off) =>
      change(
        off ? "Couldn't switch Familiars off here" : "Couldn't switch Familiars back on here",
        () => window.api.spacesSetFamiliarsOff(id, off)
      ),
    reorderPins: (ids) =>
      change("Couldn't reorder pinned spaces", () => window.api.spacesReorderPins(ids)),
    rename: (id, name) =>
      change("Couldn't rename the space", () => window.api.spacesRename(id, name)),
    remove: (id) => change("Couldn't remove the space", () => window.api.spacesRemove(id)),
    reveal: (id) => change("Couldn't reveal the space's folder", () => window.api.spacesReveal(id)),
    open: async (entry) => {
      const isCurrent = (): boolean =>
        shownSpaceId.value !== null ? shownSpaceId.value === entry.id : liveId.value === entry.id
      if (isCurrent() && !appStore.isSwitchingSpace) return true
      const path = localPath(entry)
      if (!path) return false
      try {
        if (entry.kind === 'workspace') {
          // openWorkspaceAt reports its own failures.
          if (!(await openWorkspaceAt(path))) return false
        } else {
          const opened = await appStore.openProject({ path, name: entry.name })
          if (!opened.ok) {
            notifyClaimRefused(entry.name, opened.holder)
            return false
          }
        }
      } catch (err) {
        notifyError({ title: `Couldn't open ${entry.name}`, error: err })
        return false
      }
      // Still not live: onboarding stopped the open, or a newer switch superseded it.
      return isCurrent()
    }
  }
}

type HubLayoutKey = 'hub.columnExpanded' | 'hub.rightColumnExpanded' | 'hub.stripOpen'

/**
 * A Hub column's (or the strip's) open state, kept across switches and
 * restarts. A failed save is reported and rolled back.
 */
export function useHubLayoutSetting(key: HubLayoutKey): WritableComputedRef<boolean> {
  const settings = useSettingsStore()
  return computed({
    get: () => settings.get(key),
    set: (value) => {
      if (settings.get(key) === value) return
      settings
        .set(key, value)
        .catch((err) => notifyError({ title: "Couldn't save the Hub's layout", error: err }))
    }
  })
}

export interface SpacesStripApi {
  /** The persistent registry the strip's tiles are built from (`toStripSpace`). */
  registry: SpaceRegistryApi
  /** The strip is open in a space; kept across switches and restarts (`hub.stripOpen`). */
  open: WritableComputedRef<boolean>
  atHub: Ref<boolean>
  /** In the Hub, the Spaces column is full width (true) or the strip (false). */
  hubColumnExpanded: WritableComputedRef<boolean>
  /** Every space this window can open, most recently opened first; `orderStrip` picks the strip's. */
  spaces: ComputedRef<StripSpace[]>
  /** The live space; null when none is open. */
  currentId: ComputedRef<string | null>
  attentionElsewhere: ComputedRef<boolean>
  /** unresolved items in other live spaces; a rise restarts the logo's cycle */
  attentionCount: ComputedRef<number>
  /** In a space it opens and closes the strip; in the Hub it folds the Spaces column. */
  toggle: () => void
  goHub: () => void
  /** The Go to Hub key: to the Hub from a space, back to the live space from the Hub. */
  toggleHub: () => void
  /**
   * Where Back to last space goes: from the Hub, the space behind it; in a
   * space, the live space shown before it. Null when there is none.
   */
  backTargetId: ComputedRef<string | null>
  /** Back to last space: to `backTargetId`, or to the Hub when there is none. */
  backToLast: () => void
  /**
   * Leave the Hub for a space, opening it first when it isn't live. The strip stays open in it
   * (only the area to its right changes). Resolves false when the space didn't open; failures are
   * reported.
   */
  enterSpace: (id: string) => Promise<boolean>
  /** Hub ↔ space follows the real project; see `atHub`. */
  syncToProject: (hasProject: boolean) => void
  togglePin: (id: string) => void
  /**
   * Suspend a space: it stops, and its tile stays in the strip, dimmed. A busy one asks first.
   * Failures are reported.
   */
  suspend: (id: string) => Promise<void>
  /** Close a space: it stops and drops to the Hub's Inactive list. A suspended one just drops. */
  close: (id: string) => Promise<void>
  /** Every live space's peek status, for main's `kleron_spaces_list` (App.vue pushes it). */
  statusReports: ComputedRef<SpaceStatusReport[]>
  /** The Spaces menu, for the menu bar and the macOS native menu. */
  menu: ComputedRef<SpacesMenuModel>
  /** Run a Spaces menu pick, from either menu. */
  runMenuAction: (action: SpacesMenuAction) => void
}

export function useSpacesStrip(): SpacesStripApi {
  const appStore = useAppStore()
  const gitStore = useGitStore()
  const registry = useSpaceRegistry()
  const needsYou = useNeedsYouBySpace()
  const hubColumnExpanded = useHubLayoutSetting('hub.columnExpanded')
  const open = useHubLayoutSetting('hub.stripOpen')
  const { resolve } = useShortcuts()

  const chat = useChatStore()
  const sideChat = useHubSideChat()

  const toAttention = (item: NeedsYouItem): SpaceAttention => ({
    kind: item.kind,
    label: item.label,
    createdAt: item.createdAt,
    ...(item.target.kind === 'conversation' ? { conversationId: item.target.conversationId } : {})
  })

  const spaces = computed<StripSpace[]>(() => {
    const liveIds = new Set(appStore.liveSpaceIds)
    return (
      registry.entries.value
        // P1 opens local spaces only, and workspaces only where they are enabled.
        .filter((e) => e.location.type === 'local' && (e.kind === 'project' || workspacesEnabled()))
        .map((entry) => {
          const current = entry.id === registry.liveId.value
          const space = toStripSpace(entry, current || liveIds.has(entry.id))
          if (current) space.branch = gitStore.branch
          if (space.live) {
            space.attention = (needsYou.value.get(entry.id) ?? []).map(toAttention)
            space.agents = chat
              .runningTurnsIn(entry.id)
              .map(({ id, title, step }) => ({ name: title, step, conversationId: id }))
            space.readyToReview = readyToReviewSpaces.has(entry.id)
            space.devServers = devServersIn(entry.id)
            space.board = boards.get(entry.id) ?? null
          }
          return space
        })
    )
  })

  // Track spaces whose background runs finished while the user was away (at Hub or in another
  // space). Viewing the space or opening SideChat for it clears the flag.
  let prevRunningIds = new Set<SpaceId>()
  watch(
    () =>
      spaces.value
        .filter((s) => s.live && s.agents.length > 0)
        .map((s) => s.id)
        .join('\n'),
    (key) => {
      const nextRunning = new Set(key ? key.split('\n') : [])
      const liveIds = new Set(spaces.value.filter((s) => s.live).map((s) => s.id))
      for (const id of nextRunning) readyToReviewSpaces.delete(id)
      for (const id of prevRunningIds) {
        if (nextRunning.has(id) || !liveIds.has(id)) continue
        const viewing = !atHub.value && shownSpaceId.value === id
        const inSideChat =
          sideChat.target.value?.kind === 'space' && sideChat.target.value.spaceId === id
        if (!viewing && !inSideChat) readyToReviewSpaces.add(id)
      }
      for (const id of [...readyToReviewSpaces]) {
        if (!liveIds.has(id)) readyToReviewSpaces.delete(id)
      }
      prevRunningIds = nextRunning
    },
    { immediate: true }
  )

  watch(
    [atHub, shownSpaceId, sideChat.target],
    ([hub, shown, target]) => {
      if (!hub && shown) readyToReviewSpaces.delete(shown)
      if (target?.kind === 'space') readyToReviewSpaces.delete(target.spaceId)
    },
    { immediate: true }
  )

  watch(
    () => spaces.value.flatMap((s) => (s.path ? [s.path] : [])),
    (paths) => paths.forEach(ensureIcon),
    { immediate: true }
  )
  watch(
    [
      () => [...new Set([registry.liveId.value, ...appStore.liveSpaceIds])].join('\n'),
      registry.entries
    ],
    ([ids]) => ids.split('\n').filter(Boolean).forEach(checkGit),
    { immediate: true }
  )

  const currentId = computed(() => registry.liveId.value)

  // The peek's own data, with each item's chat, for the Hub's agents.
  const statusReports = computed<SpaceStatusReport[]>(() =>
    spaces.value
      .filter((s) => s.live)
      .map((s) => ({
        id: s.id,
        status: spaceStatus(s),
        attention: (needsYou.value.get(s.id) ?? []).map((item) => ({
          kind: item.kind,
          label: item.label,
          createdAt: item.createdAt,
          context: item.context,
          ...(item.target.kind === 'conversation'
            ? { conversationId: item.target.conversationId }
            : {})
        })),
        agents: s.agents,
        devServers: s.devServers
      }))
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
    enterSpaceSeq += 1
    setAtHub(true)
  }

  function toggleHub(): void {
    if (!atHub.value) return goHub()
    if (currentId.value) void enterSpace(currentId.value) // reports its own failures
  }

  const backTargetId = computed<string | null>(() => {
    // The warm grids' order (shown spaces, most recent first), live ones only.
    const live = new Set(appStore.liveSpaceIds)
    const recent = recentlyShown.value.filter((id) => live.has(id))
    if (atHub.value) return currentId.value ?? recent[0] ?? null
    return recent.find((id) => id !== currentId.value) ?? null
  })

  function backToLast(): void {
    const id = backTargetId.value
    // enterSpace reports its own failures.
    if (id) void enterSpace(id)
    else if (!atHub.value) goHub()
  }

  /** Make `id` the live space, opening it when needed. Failures are reported. */
  async function showLive(id: string): Promise<boolean> {
    const alreadyShown =
      shownSpaceId.value !== null ? id === shownSpaceId.value : id === registry.liveId.value
    if (alreadyShown && !appStore.isSwitchingSpace) return true
    const entry = registry.entries.value.find((e) => e.id === id)
    if (!entry) {
      notifyError({
        title: "Couldn't open the space",
        description: 'It is no longer in Spaces. Open its folder from the Hub.'
      })
      return false
    }
    // registry.open reports its own failures.
    return registry.open(entry)
  }

  function arrive(): void {
    open.value = true
    setAtHub(false)
  }

  async function enterSpace(id: string): Promise<boolean> {
    const seq = ++enterSpaceSeq
    const current = (): boolean => seq === enterSpaceSeq
    // A space whose grid isn't mounted is rebuilt under the veil, and the camera moves only once
    // the grid has settled. Warm ones just show.
    const layout = useLayoutStore()
    if (id === shownSpaceId.value || layout.hasGrid(id)) {
      if (!(await showLive(id))) return false
      if (!current() || shownSpaceId.value !== id) return false
      // A warm grid left mid-restore re-restores asynchronously on activateGrid;
      // wait for it to finish before callers mount panels into it.
      if (layout.hasGrid(id) && !layout.isGridActive(id)) {
        await layout.whenGridRestored(id)
      }
      if (!current() || shownSpaceId.value !== id) return false
      if (layout.hasGrid(id) && !layout.isGridActive(id)) return false
      arrive()
      return true
    }
    const ok = await runVeiledSwitch({
      from: atHub.value ? null : shownSpaceId.value,
      enter: () => showLive(id),
      restored: () => layout.whenGridRestored(id),
      reveal: () => {
        if (current() && shownSpaceId.value === id) arrive()
      },
      cancelled: () => !current()
    })
    if (!ok || !current() || shownSpaceId.value !== id) return false
    // If the veil's settle cap elapsed before a slow cold grid finished
    // restoring, wait for the grid to settle before handing control to callers
    // like `openJobChat` that immediately add panels.
    if (layout.hasGrid(id) && !layout.isGridActive(id)) {
      await layout.whenGridRestored(id)
    }
    if (!current() || shownSpaceId.value !== id) return false
    return !layout.hasGrid(id) || layout.isGridActive(id)
  }

  function syncToProject(hasProject: boolean): void {
    if (!hasProject) setAtHub(true)
    else if (atHub.value) setAtHub(false)
  }

  function togglePin(id: string): void {
    const entry = registry.entries.value.find((e) => e.id === id)
    if (entry) void registry.setPinned(id, !entry.pinned) // reports its own failures
  }

  /** A tile's id is its registry entry's, which is also its live space id. */
  async function end(how: 'suspend' | 'close', id: string): Promise<void> {
    try {
      await (how === 'suspend' ? appStore.suspendSpace(id) : appStore.closeSpace(id))
    } catch (err) {
      notifyError({
        title: how === 'suspend' ? "Couldn't suspend the space" : "Couldn't close the space",
        error: err,
        actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: () => end(how, id) }]
      })
    }
  }

  /**
   * Menu order: Go to Hub (Back to <space> in the Hub), Back to <the space before> in a space when
   * there is one, Show/Hide Spaces Strip (Fold/Unfold Spaces Column in the Hub); then Needs you,
   * Open (current one checked), Pinned and Suspended; then Suspend and Close in a space.
   */
  const menu = computed<SpacesMenuModel>(() => {
    const current = currentId.value
    const { pinned, others } = orderStrip(spaces.value)
    const live = [...pinned, ...others].filter((s) => s.live)
    const needsYouHere = live.filter((s) => s.id !== current && s.attention.length > 0)
    const quiet = live.filter((s) => !needsYouHere.includes(s))
    const closedPins = pinned.filter((s) => !s.live)
    const parked = others.filter((s) => s.suspended)

    const item = (s: StripSpace): SpacesMenuItem => ({
      label: s.name,
      action: enterSpaceAction(s.id),
      kind:
        s.id === current
          ? 'current'
          : s.live
            ? spaceStatus(s)
            : s.suspended && !s.pinned
              ? 'suspended'
              : 'pinned',
      suffix: s.location === 'Local' ? undefined : s.location
    })

    const backId = backTargetId.value
    const backName = spaces.value.find((s) => s.id === backId)?.name
    const hubKey = resolve('spaces.goToHub') || undefined
    const backKey = resolve('spaces.backToLast') || undefined
    const stripKey = resolve('spaces.toggleStrip') || undefined
    const back: SpacesMenuItem | null = backId
      ? {
          label: `Back to ${backName ?? 'last space'}`,
          action: 'spaces:back',
          kind: 'back',
          // From the Hub, Go to Hub's key goes back too.
          shortcut: backKey ?? (atHub.value ? hubKey : undefined)
        }
      : null
    const hub: SpacesMenuItem = {
      label: 'Go to Hub',
      action: 'spaces:hub',
      kind: 'hub',
      shortcut: hubKey
    }
    const sections: SpacesMenuSection[] = [
      {
        items: [
          ...(atHub.value ? [back ?? hub] : back ? [hub, back] : [hub]),
          {
            label: atHub.value
              ? hubColumnExpanded.value
                ? 'Fold Spaces Column'
                : 'Unfold Spaces Column'
              : open.value
                ? 'Hide Spaces Strip'
                : 'Show Spaces Strip',
            action: 'spaces:toggle-strip',
            kind: 'strip',
            shortcut: stripKey
          }
        ]
      }
    ]
    if (needsYouHere.length) sections.push({ label: 'Needs you', items: needsYouHere.map(item) })
    if (quiet.length) sections.push({ label: 'Open', items: quiet.map(item) })
    if (closedPins.length) sections.push({ label: 'Pinned', items: closedPins.map(item) })
    if (parked.length) sections.push({ label: 'Suspended', items: parked.map(item) })
    if (current && !atHub.value) {
      sections.push({
        items: [
          {
            label: 'Save Space as Blueprint',
            action: 'space:save-as-blueprint',
            kind: 'save-blueprint'
          },
          {
            label: 'Suspend Space',
            action: 'spaces:suspend',
            kind: 'suspend',
            shortcut: resolve('spaces.suspendSpace') || undefined
          },
          {
            label: 'Close Space',
            action: 'spaces:close',
            kind: 'close',
            shortcut: resolve('spaces.closeSpace') || undefined
          }
        ]
      })
    }
    return { count: needsYouHere.length, sections }
  })

  function runMenuAction(action: SpacesMenuAction): void {
    if (action === 'spaces:hub') return goHub()
    if (action === 'spaces:back') return backToLast()
    if (action === 'spaces:toggle-strip') return toggle()
    if (action === 'space:save-as-blueprint') {
      void saveCurrentSpaceAsBlueprint()
      return
    }
    if (action === 'spaces:suspend' || action === 'spaces:close') {
      // Only offered in a space: the one on screen.
      if (currentId.value && !atHub.value) {
        void end(action === 'spaces:suspend' ? 'suspend' : 'close', currentId.value)
      }
      return
    }
    const id = spaceIdOf(action)
    if (id) void enterSpace(id) // reports its own failures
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
    toggleHub,
    backTargetId,
    backToLast,
    enterSpace,
    syncToProject,
    togglePin,
    suspend: (id) => end('suspend', id),
    close: (id) => end('close', id),
    statusReports,
    menu,
    runMenuAction
  }
}
