// The squad list, the first-run card and the shared you.md file. These work whether or not the
// squad is on.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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
  type SquadList
} from '../../../shared/familiar/squad'
import { DETACHED_TASK_OWNER_PREFIX } from '../../../shared/streamEvents'
import { settingsService } from '../../services/SettingsService'
import { hostCompletion } from '../../services/delegate'
import { broadcast } from '../../services/windowBroadcast'
import { handleIpc } from '../../ipc/typedIpc'
import { BUILT_IN_FAMILIARS, ORIN_BRIEF_SECTION } from './builtIns'
import { checkDraft, draftPrompt, fileFromReply, type DraftContext } from './draftFamiliar'
import { withOn } from './familiarFile'
import { SquadAboutYou } from './aboutYou'
import type { SquadHost } from './SquadHost'
import { SquadRoster } from './SquadRoster'
import { familiarsDir } from './squadGate'

export interface ListedSquad {
  roster: SquadRoster
  host: SquadHost
}

let running: () => ListedSquad | null = () => null

let aboutYouStore: SquadAboutYou | null = null

export function squadAboutYou(): SquadAboutYou {
  if (!aboutYouStore) {
    aboutYouStore = new SquadAboutYou(familiarsDir(), () => broadcast(SQUAD_CHANGED_CHANNEL))

    void aboutYouStore.read()
  }
  return aboutYouStore
}

let coldRoster: SquadRoster | null = null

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

function roomUnderCap(roster: SquadRoster, except?: FamiliarId): number {
  const on = roster.squad.familiars.filter((f) => f.on && f.id !== except).length
  return settingsService.get('familiar.squad.maxDomains') - on
}

/**
 * Run a squad list write and answer with the list after it. The running roster tells the windows
 * itself, as it does on a hand edit; a cold one can't.
 */
async function listWrite(write: (roster: SquadRoster) => Promise<unknown>): Promise<SquadList> {
  const roster = await listRoster()
  await write(roster)
  if (!running()) broadcast(SQUAD_CHANGED_CHANNEL)
  return roster.list()
}

function draftContext(roster: SquadRoster): DraftContext {
  return {
    familiars: roster.squad.familiars,
    reserved: BUILT_IN_FAMILIARS.map((b) => b.id)
  }
}

const DRAFT_OWNER = `${DETACHED_TASK_OWNER_PREFIX}squad-draft`
const DRAFT_TIMEOUT_SECONDS = 180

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
    think: true,
    timeoutSeconds: DRAFT_TIMEOUT_SECONDS
  })
  if (!done) {
    throw new Error(
      'No model could draft it. Check Smart Routing has a model for writing, or try again.'
    )
  }
  return checkDraft(fileFromReply(done.text), draftContext(roster))
}

export function installListIpc(current: () => ListedSquad | null): void {
  running = current
  handleIpc('squad:list', async (): Promise<SquadList> => (await listRoster()).list())
  handleIpc('squad:set-on', (_e, input: { familiar: FamiliarId; on: boolean }) =>
    listWrite(async (roster) => {
      if (input.on && roomUnderCap(roster, input.familiar) <= 0) {
        const cap = settingsService.get('familiar.squad.maxDomains')
        throw new Error(`Familiars are at the cap of ${cap} switched on. ${DOMAIN_CAP_HINT}.`)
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

  handleIpc('squad:restore-built-ins', () =>
    listWrite(async (roster) => {
      for (const id of roster.squad.removedBuiltIns) {
        await roster.restoreBuiltIn(id, roomUnderCap(roster) > 0)
      }
    })
  )

  handleIpc('squad:draft-familiar', (_e, sentence: string) => draftFamiliar(sentence))
  handleIpc('squad:check-familiar', async (_e, file: string): Promise<FamiliarDraftCheck> =>
    checkDraft(file, draftContext(await listRoster()))
  )

  handleIpc('squad:add-familiar', (_e, file: string) =>
    listWrite(async (roster) => {
      const check = checkDraft(file, draftContext(roster))
      if (!check.ok) throw new Error(`It won't load: ${check.error}.`)
      const on = roomUnderCap(roster) > 0
      await roster.add(check.familiar.id, withOn(file, on))
    })
  )

  handleIpc('squad:domain-file', async (_e, familiar: FamiliarId): Promise<string> =>
    (await listRoster()).fileFor(familiar)
  )

  handleIpc('squad:about-you-file', (): Promise<string> => squadAboutYou().ensureFile())
}

export async function carryBriefSchedule(from: SquadRoster | Promise<SquadRoster>): Promise<void> {
  const schedule = settingsService.takeLegacyBriefSchedule()
  if (!schedule) return
  try {
    const roster = await from
    if (!roster.squad.familiars.some((f) => f.id === 'orin')) return
    await roster.setSectionSchedule('orin', ORIN_BRIEF_SECTION, schedule)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: "couldn't move the brief's schedule into orin.md",
      data: { error: serializeError(err) }
    })
  }
}
