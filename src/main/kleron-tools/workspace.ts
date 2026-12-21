// workspace.ts — general tools: open / create project, change safe settings, and
// workspace awareness.

import { z } from 'zod'
import { app, nativeTheme } from 'electron'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'fs'
import { basename, join, resolve } from 'path'
import { broadcast } from '../services/windowBroadcast'
import { settingsService } from '../services/SettingsService'
import { getWorkspace, getPmRoot, getActiveRepoPath } from '../services/projectState'
import { createGit } from '../git/gitService'
import { isGitWorkTree, listWorktrees } from '../git/WorktreeService'
import { KanbanService } from '../services/KanbanService'
import {
  getSettingMeta,
  getSettingsSection,
  isAgentVisibleSetting,
  isAgentWritableSetting,
  isExperienceMode,
  MODE_ORDER,
  resolveDefault,
  SETTINGS_METADATA,
  SETTINGS_SECTIONS,
  settingsTabBreadcrumb,
  validateSettingValue,
  type SettingsSchema
} from '../../shared/settings'
import {
  parseOverrides,
  selectTheme,
  utf8ByteLength,
  type ThemeOverrides
} from '../../shared/theme'
import { slog, textResult, errMessage, declined, gateOr, defineTool } from './core'
import { gateAlways, modeSelected, preModeSettingsError, PICK_MODE_FIRST } from './gate'

const KLERON_OPEN_PROJECT_CHANNEL = 'kleron:open-project'

// ── General tools: open / create project, inspect / change settings ──────────
// Exposed to every chat (gateAlways) — not behind a domain feature toggle — so an
// agent can help a user open or scaffold a project, inspect current settings, and
// propose safe preference changes from chat (especially useful in onboarding).
// Before a mode is picked only change_settings (mode only), get_settings, help,
// and workspace_info are exposed; open/create project still refuse in case a
// stale catalog reaches them.

/** Apply one validated, write-gated setting; SettingsService.set persists and broadcasts. */
function applySafeSetting(key: keyof SettingsSchema, value: unknown): void {
  ;(settingsService.set as (k: keyof SettingsSchema, v: never) => void)(key, value as never)
}

const CSS_PREVIEW_MAX_CHARS = 320
const MAX_OVERRIDE_DIFF_ITEMS = 12

function isThemeInspectionKey(key: string): boolean {
  return (
    key.startsWith('theme.') ||
    key === 'appearance.colorMode' ||
    key.startsWith('appearance.polish.')
  )
}

function buildActiveThemeSummary(allValues: SettingsSchema): Record<string, unknown> {
  const colorMode = allValues['appearance.colorMode']
  const resolvedMode: 'light' | 'dark' =
    colorMode === 'light'
      ? 'light'
      : colorMode === 'dark'
        ? 'dark'
        : nativeTheme?.shouldUseDarkColors === false
          ? 'light'
          : 'dark'
  const overrides = parseOverrides(allValues['theme.overrides'])
  const selected = selectTheme({
    themeId: allValues['theme.name'],
    mode: resolvedMode,
    darkSurface: allValues['theme.darkSurface'],
    overrides
  })
  const customCss = allValues['theme.customCss'] ?? ''

  return {
    baseTheme: selected.themeId,
    activeCustomId: allValues['theme.activeCustomId'],
    colorMode,
    resolvedMode,
    darkSurface: allValues['theme.darkSurface'],
    polish: {
      depth: allValues['appearance.polish.depth'],
      sheen: allValues['appearance.polish.sheen'],
      glass: allValues['appearance.polish.glass'],
      glassCanvas: allValues['appearance.polish.glassCanvas'],
      glassCanvasOpacity: allValues['appearance.polish.glassCanvasOpacity']
    },
    customCssEnabled: allValues['theme.customCssEnabled'],
    customCss,
    customCssBytes: utf8ByteLength(customCss),
    overrides,
    resolvedTokens: Object.fromEntries(selected.resolved.tokens)
  }
}

function formatByteCount(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

function formatCssPreview(currentCss: string, nextCss: string): string {
  const currentBytes = utf8ByteLength(currentCss)
  const nextBytes = utf8ByteLength(nextCss)
  if (nextCss.length === 0) {
    return `clear (${formatByteCount(currentBytes)} → 0 B)`
  }
  const lines = nextCss.split(/\r?\n/).length
  const compact = nextCss.trim().replace(/\s+/g, ' ')
  const snippet =
    compact.length > CSS_PREVIEW_MAX_CHARS ? `${compact.slice(0, CSS_PREVIEW_MAX_CHARS)}…` : compact
  const sizeSummary = `${lines} ${lines === 1 ? 'line' : 'lines'}, ${formatByteCount(nextBytes)}`
  const delta = currentBytes > 0 ? ` (was ${formatByteCount(currentBytes)})` : ''
  return `${sizeSummary}${delta}: ${snippet}`
}

function formatOverridesDiff(currentRaw: unknown, nextRaw: unknown): string {
  const current: ThemeOverrides = parseOverrides(currentRaw)
  const next: ThemeOverrides = parseOverrides(nextRaw)
  const allKeys = [...new Set([...Object.keys(current), ...Object.keys(next)])].sort()
  const diffs: string[] = []

  for (const tokenKey of allKeys) {
    const had = Object.hasOwn(current, tokenKey)
    const has = Object.hasOwn(next, tokenKey)
    if (!had && has) {
      diffs.push(`+${tokenKey}=${JSON.stringify(next[tokenKey])}`)
    } else if (had && !has) {
      diffs.push(`-${tokenKey}`)
    } else if (JSON.stringify(current[tokenKey]) !== JSON.stringify(next[tokenKey])) {
      diffs.push(
        `~${tokenKey}: ${JSON.stringify(current[tokenKey])} → ${JSON.stringify(next[tokenKey])}`
      )
    }
  }

  if (diffs.length === 0) return '(no token changes)'
  if (diffs.length <= MAX_OVERRIDE_DIFF_ITEMS) return diffs.join(', ')
  const shown = diffs.slice(0, MAX_OVERRIDE_DIFF_ITEMS).join(', ')
  return `${shown}, … (+${diffs.length - MAX_OVERRIDE_DIFF_ITEMS} more)`
}

function formatProposedChange(
  key: keyof SettingsSchema,
  value: unknown,
  currentValues: SettingsSchema
): string {
  const label = getSettingMeta(key)?.label
  const prefix = label ? `${label} (${key})` : key
  if (key === 'theme.customCss' && typeof value === 'string') {
    return `${prefix} → ${formatCssPreview(currentValues['theme.customCss'] ?? '', value)}`
  }
  if (key === 'theme.overrides') {
    return `${prefix} → ${formatOverridesDiff(currentValues['theme.overrides'], value)}`
  }
  return `${prefix} → ${JSON.stringify(value)}`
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

export const getSettings = defineTool({
  name: 'kleron_get_settings',
  description:
    'Inspect Kleron settings and their current resolved values, defaults, constraints, and ' +
    'Settings tab breadcrumbs. Read-only (no approval required). Filter by keyword `query`, ' +
    'Settings tab `group`, or exact `keys`. Secret keys (API keys, tokens) are completely hidden ' +
    'and never returned. Security and permission-relaxing keys are returned with ' +
    '`writableByAgent: false` so you can see their current state and guide the user to toggle ' +
    'them manually in Settings. When appearance/theme keys match, also returns `activeTheme` ' +
    'with resolved theme tokens, token overrides, Polish flags, and Custom CSS status.',
  inputSchema: {
    query: z
      .string()
      .optional()
      .describe(
        'Case-insensitive keyword search across setting key, label, description, and Settings tab.'
      ),
    group: z
      .string()
      .optional()
      .describe(
        `Filter by Settings tab id or label (${SETTINGS_SECTIONS.map((s) => s.id).join(', ')}).`
      ),
    keys: z
      .array(z.string())
      .optional()
      .describe('Exact setting keys to inspect. Secret/hidden keys are never returned.')
  },
  gate: gateAlways,
  async handler({ query, group, keys }) {
    const mode = settingsService.getMode()
    const allValues = settingsService.getAll()
    const keySet = keys && keys.length > 0 ? new Set(keys) : null
    const groupNeedle = group?.trim().toLowerCase() || ''
    const tokens = query ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : []

    const settings = SETTINGS_METADATA.filter((meta) => {
      if (!isAgentVisibleSetting(meta)) return false
      if (keySet) {
        if (!keySet.has(meta.key)) return false
      } else if (meta.hidden && meta.key !== 'experience.mode') {
        return false
      }

      const section = getSettingsSection(meta.group)
      if (groupNeedle) {
        const groupMatches =
          meta.group.toLowerCase() === groupNeedle || section.label.toLowerCase() === groupNeedle
        if (!groupMatches) return false
      }

      if (tokens.length > 0) {
        const haystack = [
          meta.key,
          meta.label,
          meta.description,
          meta.group,
          section.label,
          section.keywords ?? '',
          meta.item ?? ''
        ]
          .join(' ')
          .toLowerCase()
        if (!tokens.every((token) => haystack.includes(token))) return false
      }

      return true
    }).map((meta) => {
      const enumValues = meta.key === 'experience.mode' ? [...MODE_ORDER] : meta.enum
      return {
        key: meta.key,
        label: meta.label,
        description: meta.description,
        group: meta.group,
        settingsTab: settingsTabBreadcrumb(meta),
        value: allValues[meta.key],
        default: resolveDefault(meta.key, mode),
        valueType: meta.valueType,
        ...(enumValues ? { enum: enumValues } : {}),
        ...(meta.min !== undefined ? { min: meta.min } : {}),
        ...(meta.max !== undefined ? { max: meta.max } : {}),
        ...(meta.step !== undefined ? { step: meta.step } : {}),
        ...(meta.unit ? { unit: meta.unit } : {}),
        ...(meta.tier !== undefined ? { tier: meta.tier } : {}),
        writableByAgent: isAgentWritableSetting(meta)
      }
    })

    const payload: Record<string, unknown> = {
      mode,
      count: settings.length,
      settings
    }
    if (settings.some((s) => isThemeInspectionKey(s.key))) {
      payload.activeTheme = buildActiveThemeSummary(allValues)
    }
    if (settings.length === 0) {
      payload.availableGroups = SETTINGS_SECTIONS.map((s) => ({
        id: s.id,
        label: s.label,
        category: s.category
      }))
    }
    return textResult(JSON.stringify(payload))
  }
})

interface RejectedSetting {
  key: string
  reason: string
  settingsTab?: string
}

export const changeSettings = defineTool({
  name: 'kleron_change_settings',
  description:
    'Propose changes to safe Kleron settings (`writableByAgent: true` in `kleron_get_settings`). ' +
    'Every write requires explicit user approval via an approval card. Secret keys are rejected ' +
    'as unavailable; security, permission-relaxing, and destructive keys are strictly read-only ' +
    'and rejected with the Settings tab where the user can change them manually. Before an ' +
    'experience mode is picked, `experience.mode` is the only key accepted. Call ' +
    '`kleron_get_settings` first when unsure of a key, type, enum, or bounds.',
  inputSchema: {
    changes: z
      .record(z.string(), z.unknown())
      .describe(
        'Map of setting key → new value (e.g. { "theme.name": "nord", "editor.fontSize": 14 }).'
      ),
    reason: z
      .string()
      .optional()
      .describe(
        'Brief user-facing explanation shown in the approval card for why these changes are proposed.'
      )
  },
  gate: gateAlways,
  async handler({ changes, reason }, ctx) {
    const entries = Object.entries(changes)
    if (entries.length === 0) {
      return textResult('No settings were provided to change.', true)
    }

    const preModeError = preModeSettingsError(
      entries.map(([key]) => key),
      modeSelected()
    )
    if (preModeError) return textResult(preModeError, true)

    const proposed: [keyof SettingsSchema, unknown][] = []
    const rejected: RejectedSetting[] = []

    for (const [key, value] of entries) {
      const meta = getSettingMeta(key)
      if (!meta || !isAgentVisibleSetting(meta)) {
        rejected.push({ key, reason: 'Unknown or unavailable setting key.' })
        continue
      }
      if (!isAgentWritableSetting(meta)) {
        const settingsTab = settingsTabBreadcrumb(meta)
        rejected.push({
          key,
          settingsTab,
          reason: `${meta.label} (${key}) is read-only for agents for security or safety reasons. Guide the user to change it manually in ${settingsTab}.`
        })
        continue
      }
      if (key === 'experience.mode' && !isExperienceMode(value)) {
        rejected.push({
          key,
          reason: `experience.mode: must be one of ${MODE_ORDER.join(', ')}`
        })
        continue
      }
      const validationError = validateSettingValue(meta.key, value)
      if (validationError) {
        rejected.push({ key, reason: validationError })
        continue
      }
      proposed.push([meta.key, value])
    }

    if (proposed.length === 0) {
      return textResult(JSON.stringify({ applied: {}, rejected }), true)
    }

    const currentValues = settingsService.getAll()
    const trimmedReason = reason?.trim()
    const summary = proposed.map(([k, v]) => formatProposedChange(k, v, currentValues)).join(', ')
    const reasonSuffix = trimmedReason ? ` Reason: ${trimmedReason}` : ''
    const gate = await gateOr(
      ctx,
      'kleron_change_settings',
      {
        changes: Object.fromEntries(proposed),
        ...(trimmedReason ? { reason: trimmedReason } : {})
      },
      `Agent wants to change settings: ${summary}.${reasonSuffix}`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('change the settings', gate.message)

    const applied: Record<string, unknown> = {}
    try {
      for (const [key, value] of proposed) {
        applySafeSetting(key, value)
        applied[key] = value
      }
    } catch (err) {
      // Surface a partial apply honestly: report what landed plus the failure.
      return textResult(
        JSON.stringify({
          applied,
          ...(rejected.length > 0 ? { rejected } : {}),
          error: errMessage(err)
        }),
        true
      )
    }

    const payload: Record<string, unknown> = { applied }
    if (rejected.length > 0) payload.rejected = rejected
    if ('experience.mode' in applied) {
      payload.note =
        'Kleron now shows the tools for this mode from the next message on. If a tool you ' +
        'need is still missing, ask the user to start a new chat.'
    }
    return textResult(JSON.stringify(payload))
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
