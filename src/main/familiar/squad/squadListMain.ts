// familiar/squad/squadListMain.ts — the squad list (spec-familiar-squad U7,
// U9), the first-run card (U10), new Familiars from a sentence (R11, U19) and
// Settings → Squad's Memory (U27). They work whether or not the squad is on:
// with it off, the list reads a cold roster of the domain files.

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import {
  DOMAIN_CAP_HINT,
  OPEN_JOB_STATES,
  SQUAD_CHANGED_CHANNEL,
  type FamiliarDraftCheck,
  type FamiliarId,
  type SquadAvatar,
  type SquadEventTrigger,
  type SquadList,
  type SquadMemoryItem,
  type SquadMemoryScope
} from '../../../shared/familiar/squad'
import { DETACHED_TASK_OWNER_PREFIX } from '../../../shared/streamEvents'
import { settingsService } from '../../services/SettingsService'
import { hostCompletion } from '../../services/delegate'
import { broadcast } from '../../services/windowBroadcast'
import { handleIpc } from '../../ipc/typedIpc'
import { BUILT_IN_FAMILIARS, ORIN_BRIEF_SECTION } from './builtIns'
import { checkDraft, draftPrompt, fileFromReply, type DraftContext } from './draftFamiliar'
import { withOn } from './familiarFile'
import type { SquadHost } from './SquadHost'
import { SquadMemory } from './SquadMemory'
import { SquadRoster } from './SquadRoster'
import { familiarsDir } from './squadGate'

/** The running squad's parts the list reads. */
export interface ListedSquad {
  roster: SquadRoster
  host: SquadHost
}

/** The running squad, or null while it is off. Set by {@link installListIpc}. */
let running: () => ListedSquad | null = () => null

let memoryStore: SquadMemory | null = null

/**
 * The squad's memory, one instance for the host and Settings (U27). Every write
 * tells the windows on `squad:changed`, whoever made it, so the list follows.
 */
export function squadMemory(): SquadMemory {
  if (!memoryStore) {
    memoryStore = new SquadMemory(path.join(familiarsDir(), 'memory'), Date.now, () =>
      broadcast(SQUAD_CHANGED_CHANNEL)
    )
    // Warm the async cache on startup so synchronous thread-steer reads see existing entries.
    void memoryStore.list()
  }
  return memoryStore
}

/** The roster the squad list reads while the squad is off (U7, U10). Never watched. */
let coldRoster: SquadRoster | null = null

/** The running squad's roster, or the folder read fresh while the squad is off. */
export async function listRoster(): Promise<SquadRoster> {
  const live = running()
  if (live) {
    // Right after a switch-on, the running roster may not have loaded yet.
    if (!live.roster.squad.familiars.length) await live.roster.reload()
    return live.roster
  }
  coldRoster ??= new SquadRoster(familiarsDir())
  await coldRoster.prepare()
  return coldRoster
}

/** How many more Familiars may switch on before the domain cap (R7), not counting `except`. */
function roomUnderCap(roster: SquadRoster, except?: FamiliarId): number {
  const on = roster.squad.familiars.filter((f) => f.on && f.id !== except).length
  return settingsService.get('familiar.squad.maxDomains') - on
}

/**
 * Run a squad list write and answer with the list after it. The running
 * roster tells the windows itself, as it does on a hand edit; a cold one can't.
 */
async function listWrite(write: (roster: SquadRoster) => Promise<unknown>): Promise<SquadList> {
  const roster = await listRoster()
  await write(roster)
  if (!running()) broadcast(SQUAD_CHANGED_CHANNEL)
  return roster.list()
}

/** What a new Familiar's draft must fit around (R11). */
function draftContext(roster: SquadRoster): DraftContext {
  return {
    familiars: roster.squad.familiars,
    reserved: BUILT_IN_FAMILIARS.map((b) => b.id)
  }
}

const DRAFT_OWNER = `${DETACHED_TASK_OWNER_PREFIX}squad-draft`
const DRAFT_TIMEOUT_SECONDS = 180

/**
 * Draft a domain file from your sentence (R11, U19): one tool-less `writing`
 * completion under the default routing profile, checked as the roster loads it.
 */
async function draftFamiliar(sentence: string): Promise<FamiliarDraftCheck> {
  if (!sentence.trim()) throw new Error('Describe the domain in a sentence first.')
  const roster = await listRoster()
  const scratch = path.join(app.getPath('userData'), 'familiar', 'squad-scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const done = await hostCompletion({
    owner: DRAFT_OWNER,
    prompt: draftPrompt(sentence, draftContext(roster)),
    cwd: scratch,
    hints: { taskClass: 'writing' },
    timeoutSeconds: DRAFT_TIMEOUT_SECONDS
  })
  if (!done) {
    throw new Error(
      'No model could draft it. Check Smart Routing has a model for writing, or try again.'
    )
  }
  return checkDraft(fileFromReply(done.text), draftContext(roster))
}

/** The squad list (U7, U9) and the first-run card (U10): they work whether or not the squad is on. */
export function installListIpc(current: () => ListedSquad | null): void {
  running = current
  handleIpc('squad:list', async (): Promise<SquadList> => (await listRoster()).list())
  handleIpc('squad:set-on', (_e, input: { familiar: FamiliarId; on: boolean }) =>
    listWrite(async (roster) => {
      if (input.on && roomUnderCap(roster, input.familiar) <= 0) {
        const cap = settingsService.get('familiar.squad.maxDomains')
        throw new Error(`The squad is at its cap of ${cap} switched on. ${DOMAIN_CAP_HINT}.`)
      }
      await roster.setOn(input.familiar, input.on)
    })
  )
  handleIpc(
    'squad:set-trigger',
    (_e, input: { familiar: FamiliarId; trigger: SquadEventTrigger; held: boolean }) =>
      listWrite((roster) => roster.setEventTrigger(input.familiar, input.trigger, input.held))
  )
  handleIpc('squad:set-look', (_e, input: { familiar: FamiliarId; avatar: SquadAvatar }) =>
    listWrite((roster) => roster.setAvatar(input.familiar, input.avatar))
  )
  handleIpc('squad:set-agent', (_e, input: { familiar: FamiliarId; agent: string | null }) =>
    listWrite((roster) => roster.setAgent(input.familiar, input.agent))
  )
  handleIpc(
    'squad:set-effort',
    (_e, input: { familiar: FamiliarId; effort: ReasoningEffort | null }) =>
      listWrite((roster) => roster.setEffort(input.familiar, input.effort))
  )
  handleIpc('squad:reset-built-in', (_e, input: { familiar: FamiliarId }) =>
    listWrite((roster) => roster.resetBuiltIn(input.familiar))
  )
  handleIpc('squad:remove', (_e, input: { familiar: FamiliarId }) =>
    listWrite(async (roster) => {
      const open = running()
        ?.host.jobsOf(input.familiar)
        .find((j) => OPEN_JOB_STATES.includes(j.state))
      if (open) {
        throw new Error(
          open.state === 'parked'
            ? `It has a parked job (${open.title}). Clear the parked job first.`
            : `It has a job open (${open.title}). Stop the job first.`
        )
      }
      await roster.remove(input.familiar)
    })
  )
  // Each comes back on as shipped while there's room under the cap, else off.
  handleIpc('squad:restore-built-ins', () =>
    listWrite(async (roster) => {
      for (const id of roster.squad.removedBuiltIns) {
        await roster.restoreBuiltIn(id, roomUnderCap(roster) > 0)
      }
    })
  )
  // New Familiar from a sentence (R11, U19): draft, check your edits, add.
  handleIpc('squad:draft-familiar', (_e, sentence: string) => draftFamiliar(sentence))
  handleIpc('squad:check-familiar', async (_e, file: string): Promise<FamiliarDraftCheck> =>
    checkDraft(file, draftContext(await listRoster()))
  )
  // On while there's room under the cap (R7), else off.
  handleIpc('squad:add-familiar', (_e, file: string) =>
    listWrite(async (roster) => {
      const check = checkDraft(file, draftContext(roster))
      if (!check.ok) throw new Error(`It won't load: ${check.error}.`)
      const on = roomUnderCap(roster) > 0
      await roster.add(check.familiar.id, withOn(file, on))
    })
  )
  // Outside every repo (R21): the editor opens it through the app root installSquad allows.
  handleIpc('squad:domain-file', async (_e, familiar: FamiliarId): Promise<string> =>
    (await listRoster()).fileFor(familiar)
  )
  // Settings → Squad's Memory section (U27): every entry with its file, and your delete.
  handleIpc('squad:memory', async (): Promise<SquadMemoryItem[]> => {
    const memory = squadMemory()
    return (await memory.list()).map((e) => ({ ...e, file: memory.fileFor(e) }))
  })
  handleIpc(
    'squad:forget-memory',
    (_e, input: { id: string; scope: SquadMemoryScope }): Promise<void> =>
      squadMemory().forget(input)
  )
}

/**
 * The old Familiar's brief schedule becomes Orin's morning pass (spec-familiar-squad
 * §10.1). Runs once, on the launch that migrated settings.json; an Orin file you've
 * already reworded keeps its own schedule. Called once the roster has loaded:
 * the running one's first load, or the cold one while the squad is off.
 */
export async function carryBriefSchedule(from: SquadRoster | Promise<SquadRoster>): Promise<void> {
  const schedule = settingsService.takeLegacyBriefSchedule()
  if (!schedule) return
  try {
    const roster = await from
    if (!roster.squad.familiars.some((f) => f.id === 'orin')) return
    await roster.setSectionSchedule('orin', ORIN_BRIEF_SECTION, schedule)
  } catch (err) {
    console.warn("[squad] couldn't move the brief's schedule into orin.md:", err)
  }
}
