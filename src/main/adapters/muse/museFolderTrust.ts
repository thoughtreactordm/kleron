/**
 * Trusting a chat's project for Muse from inside Kleron. The choice is kept in Kleron's own
 * setting: Muse's `trust.json` is only ever read, and a refusal there always wins.
 */
import type { MuseTrustReply } from '../../../shared/museTrust'
import {
  cleanMuseFolderPath,
  normalizeMuseTrustPath,
  sameMuseFolder,
  type MuseTrustDecisions
} from './museTrust'

export interface MuseFolderTrustDeps {
  /** The folder the chat runs in, as main knows it. */
  folderOf(conversationId: string): string | null
  /** The folder to trust for a chat that runs in `cwd`: its project's, when that is a worktree. */
  projectOf(cwd: string): Promise<string>
  decisions(): MuseTrustDecisions
  trusted(): readonly string[]
  save(folders: string[]): void
  isBusy(conversationId: string): boolean
  /** Ends idle Muse processes in matching folders. The next message starts one that resumes. */
  restartIdle(matches: (folder: string) => boolean): void
}

const NO_FOLDER = "This chat hasn't run in a folder yet. Send it a message first."

export async function museFolderToTrust(
  conversationId: string,
  deps: MuseFolderTrustDeps
): Promise<MuseTrustReply> {
  const cwd = deps.folderOf(conversationId)
  if (!cwd) return { ok: false, error: NO_FOLDER }
  return { ok: true, folder: await deps.projectOf(cwd) }
}

export async function trustMuseFolder(
  input: { conversationId: string; shownFolder: string },
  deps: MuseFolderTrustDeps
): Promise<MuseTrustReply> {
  const cwd = deps.folderOf(input.conversationId)
  if (!cwd) return { ok: false, error: NO_FOLDER }
  const folder = await deps.projectOf(cwd)
  if (!sameMuseFolder(input.shownFolder, folder)) {
    return {
      ok: false,
      error: `This chat now runs in ${cwd}, not in ${input.shownFolder}. Send it a message, then use the button on the new warning.`
    }
  }
  const decisions = deps.decisions()
  const refused = [cwd, folder].find((f) => decisions.get(normalizeMuseTrustPath(f)) === 'refused')
  if (refused) {
    return {
      ok: false,
      error: `You told Muse not to trust ${refused}, and Kleron keeps to that. To change it, run \`muse\` in that folder and trust it there.`
    }
  }
  if (deps.isBusy(input.conversationId)) {
    return {
      ok: false,
      error: 'Muse is still working in this chat. Trust the folder once it has finished.'
    }
  }
  const trusted = deps.trusted()
  if (!trusted.some((f) => sameMuseFolder(f, folder))) deps.save([...trusted, folder])
  // Chats in any worktree of the project are trusted now too.
  deps.restartIdle(() => true)
  return { ok: true, folder }
}

export function untrustMuseFolder(folder: string, deps: MuseFolderTrustDeps): MuseTrustReply {
  deps.save(deps.trusted().filter((f) => !sameMuseFolder(f, folder)))
  // A worktree of the folder was trusted through it, so every idle process has to go.
  deps.restartIdle(() => true)
  return { ok: true, folder: cleanMuseFolderPath(folder) }
}
