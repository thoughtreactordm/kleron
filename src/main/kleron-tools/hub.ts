// hub.ts — the Hub chat's cross-space tools (spec-hub P3, H31): gated to Hub
// chats by `gateHub`, never Familiar, in every mode.
//
// `kleron_spaces_list` (WS35-23) reads the same data as a space's peek (H7):
// the registry, runtime state from main's live set, the window's status report
// (attention, running chats, dev servers), the board's counts and the branch.

import fs from 'fs'
import { createGit } from '../git/gitService'
import { getSpaceWorkspace, isSpaceLive } from '../services/projectState'
import { kanbanServiceFor } from '../services/KanbanService'
import { countBoard, type BoardCounts, type SpaceEntry } from '../../shared/spaces'
import { defineTool, textResult } from './core'
import { gateHub } from './gate'
import { listSpaceEntries, spacePmRoot, spaceStatusReport } from './spaces'

/** How long ago, compactly: `40s`, `12m`, `3h`, `2d`. */
function age(since: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - since) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/** The folder whose branch the space shows: a live workspace's active repo, else its own folder. */
function gitFolder(entry: SpaceEntry, pmRoot: string | null): string | null {
  const ws = getSpaceWorkspace(entry.id)
  if (ws) {
    const repo = ws.activeRepo
    if (repo.kind === 'worktree') return repo.path
    return ws.folders.find((f) => f.id === repo.folderId)?.path ?? pmRoot
  }
  if (entry.location.type === 'ssh') return null
  return entry.kind === 'project' ? entry.location.path : pmRoot
}

/** The checked-out branch, or null: not a repo, detached, or unreadable. */
async function branchOf(dir: string | null): Promise<string | null> {
  if (!dir || !fs.existsSync(dir)) return null
  try {
    const branch = (await createGit(dir).revparse(['--abbrev-ref', 'HEAD'])).trim()
    return branch && branch !== 'HEAD' ? branch : null
  } catch {
    return null
  }
}

function boardOf(pmRoot: string | null): BoardCounts | null {
  if (!pmRoot || !fs.existsSync(pmRoot)) return null
  try {
    return countBoard(kanbanServiceFor(pmRoot).getBoard())
  } catch {
    return null
  }
}

/** One space as the agent sees it. Empty fields are left out, since agents call this often. */
async function describeSpace(entry: SpaceEntry, now: number): Promise<Record<string, unknown>> {
  const live = isSpaceLive(entry.id)
  const pmRoot = spacePmRoot(entry)
  const branch = await branchOf(gitFolder(entry, pmRoot))
  const board = boardOf(pmRoot)
  const out: Record<string, unknown> = {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    ...(entry.pinned ? { pinned: true } : {}),
    state: live ? 'live' : entry.suspended ? 'suspended' : 'inactive'
  }
  if (live) {
    // A space not shown since launch (WS35-18) has no report yet: nothing runs in it.
    const report = spaceStatusReport(entry.id)
    out.status = report?.status ?? 'idle'
    if (report?.attention.length) {
      out.needsYou = report.attention.map((a) => ({
        kind: a.kind,
        what: a.label,
        from: a.context,
        ...(a.conversationId ? { chatId: a.conversationId } : {}),
        age: age(a.createdAt, now)
      }))
    }
    if (report?.agents.length)
      out.agents = report.agents.map((a) => ({ chat: a.name, step: a.step }))
    if (report?.devServers.length) out.devServers = report.devServers
  }
  if (branch) out.branch = branch
  if (board) out.board = board
  if (!pmRoot) out.unreachable = true
  return out
}

export const spacesList = defineTool({
  name: 'kleron_spaces_list',
  description:
    'Hub chats: list every space (project or workspace) with its state (live, suspended, ' +
    'inactive), and for live spaces its status (running, idle, needs-you), what waits on the ' +
    'user (needsYou: kind, what, from which chat, age), the chats with a turn running and their ' +
    'current step, and dev servers. Every space also gets its branch and board counts ' +
    '(todo, doing, review). Use it to answer "what\'s live?" or "what\'s blocking X?", and to ' +
    'find the id or name to pass as "space" to the board and wiki tools.',
  inputSchema: {},
  gate: gateHub,
  async handler() {
    const entries = listSpaceEntries()
    if (entries.length === 0) {
      return textResult(JSON.stringify({ spaces: [], note: 'No spaces yet: open a project.' }))
    }
    const now = Date.now()
    const spaces = await Promise.all(entries.map((e) => describeSpace(e, now)))
    return textResult(JSON.stringify({ spaces }))
  }
})
