// workspace.ts — general tools: open / create project, change safe settings, and
// workspace awareness.

import { z } from 'zod'
import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'fs'
import { basename, join, resolve } from 'path'
import { broadcast } from '../services/windowBroadcast'
import { settingsService } from '../services/SettingsService'
import { getWorkspace, getPmRoot, getActiveRepoPath } from '../services/projectState'
import { createGit } from '../git/gitService'
import { isGitWorkTree, listWorktrees } from '../git/WorktreeService'
import { KanbanService } from '../services/KanbanService'
import { EXPERIENCE_MODE_COPY, MODE_ORDER, type SettingsSchema } from '../../shared/settings'
import { BUILT_IN_THEMES, DARK_SURFACES, type DarkSurface } from '../../shared/theme'
import { slog, textResult, errMessage, declined, gateOr, defineTool } from './core'
import { gateAlways, modeSelected, preModeSettingsError, PICK_MODE_FIRST } from './gate'

const KLERON_OPEN_PROJECT_CHANNEL = 'kleron:open-project'

// ── General tools: open / create project, change settings ───────────────────
// Exposed to every chat (gateAlways) — not behind a domain feature toggle — so an
// agent can help a user open or scaffold a project and tweak safe preferences
// from chat, which is especially useful in the welcome / onboarding flow. Before a
// mode is picked only change_settings (mode only) and workspace_info are
// exposed; open/create project still refuse in case a stale catalog reaches them.

/** The curated, safe subset of settings keys an agent may change via chat. */
const SAFE_SETTINGS_KEYS = [
  'experience.mode',
  'chat.defaultModel',
  'appearance.colorMode',
  'theme.name',
  'theme.darkSurface',
  'editor.fontSize',
  'editor.fontFamily',
  'editor.tabSize',
  'editor.formatOnSave'
] as const

const safeSettingsShape = {
  'experience.mode': z
    .enum(MODE_ORDER as [string, ...string[]])
    .optional()
    .describe(
      `Experience mode — how much of Kleron is switched on: ${MODE_ORDER.map((mode) => `"${mode}" (${EXPERIENCE_MODE_COPY[mode].description})`).join('; ')}`
    ),
  'chat.defaultModel': z
    .string()
    .optional()
    .describe('Default chat model id (e.g. "claude-sonnet")'),
  'appearance.colorMode': z
    .enum(['system', 'light', 'dark'])
    .optional()
    .describe('Light, dark, or follow the operating system'),
  'theme.name': z
    .enum(BUILT_IN_THEMES.map((theme) => theme.id) as [string, ...string[]])
    .optional()
    .describe(
      `Built-in theme: ${BUILT_IN_THEMES.map((theme) => `"${theme.id}" (${theme.description})`).join('; ')}`
    ),
  'theme.darkSurface': z
    .enum(DARK_SURFACES as [DarkSurface, ...DarkSurface[]])
    .optional()
    .describe('How deep dark-mode backgrounds sit: "default", "dim" or "oled" (true black)'),
  'editor.fontSize': z.number().optional().describe('Editor font size in px'),
  'editor.fontFamily': z.string().optional().describe('Editor font family stack'),
  'editor.tabSize': z.number().optional().describe('Editor tab width in spaces'),
  'editor.formatOnSave': z.boolean().optional().describe('Format files on save')
}

/** Apply one curated setting; SettingsService.set validates type/range/enum and throws. */
function applySafeSetting(key: keyof SettingsSchema, value: unknown): void {
  ;(settingsService.set as (k: keyof SettingsSchema, v: never) => void)(key, value as never)
}

export const openProject = defineTool({
  name: 'kleron_open_project',
  description:
    'Open an existing project folder in Kleron by its absolute path. The path must exist and ' +
    'be a directory. Non-destructive — no approval required. Returns { path, name, opened }, plus ' +
    '{ gitRequired, guidance } when chat there is blocked until the user initializes git.',
  inputSchema: {
    projectPath: z.string().describe('Absolute path to the project folder to open')
  },
  gate: gateAlways,
  async handler({ projectPath }, ctx) {
    if (!modeSelected()) return textResult(PICK_MODE_FIRST, true)
    let resolved: string
    try {
      resolved = realpathSync(resolve(projectPath))
      if (!statSync(resolved).isDirectory()) {
        return textResult(`"${projectPath}" is not a directory.`, true)
      }
    } catch {
      // realpath/stat throw when the path does not exist; reported to the agent as a result
      return textResult(`No directory exists at "${projectPath}".`, true)
    }
    const name = basename(resolved)
    broadcast(KLERON_OPEN_PROJECT_CHANNEL, { path: resolved, name })
    slog('open-project-broadcast', { conversationId: ctx.conversationId, path: resolved })
    // Forced isolation (WS24-12): with FAFO disallowed, chat in a non-git folder
    // stays blocked until the user initializes git, which Kleron offers on open.
    if (settingsService.get('chat.allowFafo') === false && !(await isGitWorkTree(resolved))) {
      return textResult(
        JSON.stringify({
          path: resolved,
          name,
          opened: true,
          gitRequired: true,
          guidance:
            'This folder is not a git repository. Chats here run in isolated worktrees, which need git, ' +
            'so chat stays blocked until the user initializes git. Kleron is asking them now; tell the ' +
            'user to choose Initialize (or run `git init` and commit). Do not try to work around it.'
        })
      )
    }
    return textResult(JSON.stringify({ path: resolved, name, opened: true }))
  }
})

export const createProject = defineTool({
  name: 'kleron_create_project',
  description:
    'Create a new project: makes the folder, runs `git init`, scaffolds the Kleron kanban board, ' +
    'and opens it in Kleron. `path` is the optional parent directory (defaults to the home folder). ' +
    'Non-destructive — fails rather than overwriting an existing non-empty folder. ' +
    'Returns { path, name, created }.',
  inputSchema: {
    name: z.string().describe('Project name — also used as the new folder name'),
    path: z
      .string()
      .optional()
      .describe('Absolute parent directory to create the project in (defaults to the home folder)')
  },
  gate: gateAlways,
  async handler({ name, path: parentPath }, ctx) {
    if (!modeSelected()) return textResult(PICK_MODE_FIRST, true)
    const folder = name.trim()
    if (!folder) return textResult('A project name is required.', true)
    if (/[/\\]/.test(folder) || folder === '.' || folder === '..') {
      return textResult('Project name must be a plain folder name (no path separators).', true)
    }

    let parent: string
    try {
      parent = realpathSync(resolve(parentPath ?? app.getPath('home')))
      if (!statSync(parent).isDirectory()) {
        return textResult(`Parent path "${parentPath}" is not a directory.`, true)
      }
    } catch {
      // realpath/stat throw when the parent does not exist; reported to the agent as a result
      return textResult(`Parent directory does not exist: "${parentPath}".`, true)
    }

    const target = join(parent, folder)
    if (existsSync(target) && readdirSync(target).length > 0) {
      return textResult(`A non-empty folder already exists at "${target}".`, true)
    }

    try {
      mkdirSync(target, { recursive: true })
      await createGit(target).init()
      // Scaffold the board into the NEW project (not the currently-open one) by
      // pointing a one-off KanbanService at the target root.
      await new KanbanService(() => target).init({
        storage: settingsService.get('kanban.defaultBoardStorage')
      })
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Failed to create project: ${errMessage(err)}`, true)
    }

    broadcast(KLERON_OPEN_PROJECT_CHANNEL, { path: target, name: folder })
    slog('create-project-broadcast', { conversationId: ctx.conversationId, path: target })
    return textResult(JSON.stringify({ path: target, name: folder, created: true }))
  }
})

export const changeSettings = defineTool({
  name: 'kleron_change_settings',
  description:
    'Change a curated, safe subset of Kleron settings. Only these keys are accepted — sensitive, ' +
    'credential, and destructive settings cannot be changed through this tool. Pass only the keys ' +
    'you want to change. Before an experience mode is picked, experience.mode is the only key ' +
    `accepted. Requires user approval. Returns { applied }. Safe keys: ${SAFE_SETTINGS_KEYS.join(', ')}.`,
  inputSchema: safeSettingsShape,
  gate: gateAlways,
  async handler(args, ctx) {
    const changes = Object.entries(args).filter(([, v]) => v !== undefined) as [
      keyof SettingsSchema,
      unknown
    ][]
    if (changes.length === 0) {
      return textResult('No settings were provided to change.', true)
    }
    const preModeError = preModeSettingsError(
      changes.map(([key]) => key),
      modeSelected()
    )
    if (preModeError) return textResult(preModeError, true)

    const summary = changes.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')
    const gate = await gateOr(
      ctx,
      'kleron_change_settings',
      { changes: Object.fromEntries(changes) },
      `Agent wants to change settings: ${summary}`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('change the settings', gate.message)

    const applied: Record<string, unknown> = {}
    try {
      for (const [key, value] of changes) {
        applySafeSetting(key, value)
        applied[key] = value
      }
    } catch (err) {
      // Surface a partial apply honestly: report what landed plus the failure.
      return textResult(JSON.stringify({ applied, error: errMessage(err) }), true)
    }
    if ('experience.mode' in applied) {
      return textResult(
        JSON.stringify({
          applied,
          note:
            'Kleron now shows the tools for this mode from the next message on. If a tool you ' +
            'need is still missing, ask the user to start a new chat.'
        })
      )
    }
    return textResult(JSON.stringify({ applied }))
  }
})

// ── Workspace awareness (WS19-15) ────────────────────────────────────────────

/** Git branch + dirty state for one folder; null when it is not a git repo. */
async function folderGitInfo(
  folderPath: string
): Promise<{ branch: string; dirty: boolean } | null> {
  try {
    const status = await createGit(folderPath).status()
    return { branch: status.current ?? 'HEAD', dirty: !status.isClean() }
  } catch {
    // Not a git repo, or git unavailable — reported as no git info, not an error.
    return null
  }
}

/** Agent worktrees (`wt/*`) under a folder; empty for non-repos or on failure. */
async function folderWorktrees(folderPath: string): Promise<{ path: string; branch: string }[]> {
  try {
    return (await listWorktrees(folderPath)).map((w) => ({ path: w.path, branch: w.branch }))
  } catch {
    // not a git repo or git unavailable: shown as no agent worktrees
    return []
  }
}

export const workspaceInfo = defineTool({
  name: 'kleron_workspace_info',
  description:
    'List the folders (roots) that make up the current Kleron workspace. A Kleron workspace can ' +
    'span MULTIPLE folders — do not assume there is only one root. Returns, per folder: the ' +
    'absolute path, display name, whether it is the PM root (owns .kleron/ kanban + wiki), whether ' +
    'it is the active git repo, its current git branch and whether the working tree is dirty, and ' +
    'any agent worktrees under it. Call this to resolve the absolute path of a folder before ' +
    'reading or editing files that may live outside the active repo.',
  inputSchema: {},
  gate: gateAlways,
  async handler() {
    const workspace = getWorkspace()
    if (!workspace) return textResult('No workspace is open in Kleron.', true)

    const { activeRepo } = workspace
    const folders = await Promise.all(
      workspace.folders.map(async (f) => ({
        path: f.path,
        name: f.name,
        available: f.available,
        isPmRoot: f.id === workspace.pmRootId,
        isActiveRepo: activeRepo.kind === 'folder' && f.id === activeRepo.folderId,
        git: f.available ? await folderGitInfo(f.path) : null,
        worktrees: f.available ? await folderWorktrees(f.path) : []
      }))
    )

    return textResult(
      JSON.stringify({
        workspace: workspace.name,
        pmRoot: getPmRoot(),
        activeRepo:
          activeRepo.kind === 'worktree'
            ? { kind: 'worktree', path: activeRepo.path, branch: activeRepo.branch }
            : { kind: 'folder', path: getActiveRepoPath() },
        folders
      })
    )
  }
})
