// modeSteer.ts — the experience-mode steer every brand's system prompt carries
// (WS24-4, spec § 4.4). Before a mode is picked it teaches the agent to help
// the user choose one; after, it names the features the mode (or the user)
// switched off so the agent doesn't suggest them.

import {
  EXPERIENCE_MODE_COPY,
  MODE_ORDER,
  SETTINGS_METADATA,
  type SettingsSchema,
  type StoredExperienceMode
} from '../../shared/settings'
import { settingsService } from '../services/SettingsService'
import { squadSessionSteer } from '../familiar/squad/squadThreads'
import { currentDelegatorSteer } from '../services/delegate/sessionDelegatorSteer'

/**
 * Labels of the switched-off features: tiered booleans that are on by default
 * but resolve off. Features that are off by default everywhere (speech,
 * delegator, ...) are left out — they are not something the mode removed.
 */
function disabledFeatures(get: (key: keyof SettingsSchema) => unknown): string[] {
  return SETTINGS_METADATA.filter(
    (meta) =>
      meta.valueType === 'boolean' &&
      typeof meta.tier === 'object' &&
      'min' in meta.tier &&
      meta.default === true &&
      get(meta.key) === false
  ).map((meta) => meta.label)
}

/** The steer for `mode`, reading resolved settings through `get`. */
export function experienceModeSteer(
  mode: StoredExperienceMode,
  get: (key: keyof SettingsSchema) => unknown
): string {
  if (mode === 'unset') {
    const modes = MODE_ORDER.map(
      (m) => `- ${EXPERIENCE_MODE_COPY[m].label} (\`${m}\`): ${EXPERIENCE_MODE_COPY[m].description}`
    )
    return [
      'Kleron has no experience mode yet, so its project tools stay hidden until the user picks one:',
      ...modes,
      'Help the user choose: if it is unclear how they want to work, ask. Recommend one mode, and ' +
        'once they agree apply it with kleron_change_settings { "changes": { "experience.mode": "<mode>" } }. ' +
        'Until then do not try to open or create projects or change other settings.'
    ].join('\n')
  }

  const { label } = EXPERIENCE_MODE_COPY[mode]
  const off = disabledFeatures(get)
  if (off.length === 0) return `Kleron is in ${label} mode. Every feature is available.`
  return (
    `Kleron is in ${label} mode. These features are off: ${off.join(', ')}. ` +
    'Do not use or suggest them. If the user asks for one, tell them they can turn it on in ' +
    'Settings or switch experience mode.'
  )
}

/**
 * Set when a chat runs in a Kleron isolation worktree (WS24-13): its edits land
 * in the project only when the user applies them, so the agent must not claim
 * they're already there.
 */
export function worktreeIsolationSteer(cwd: string | undefined): string | null {
  if (!cwd || !/[\\/]\.claude[\\/]worktrees[\\/]/.test(cwd)) return null
  return (
    "You are working in an isolated git worktree, not in the user's project checkout. Your " +
    'changes stay here until the user reviews them and chooses Apply in Kleron, which stages ' +
    'them in the project. Never say your changes are already in the project, committed, or ' +
    'live. Say they are ready for the user to review and apply.'
  )
}

/**
 * The steer for the current settings, plus the isolation note when `cwd` (the
 * session's working directory) is a Kleron worktree.
 */
export function currentExperienceModeSteer(cwd?: string): string | null {
  let steer: string | null
  try {
    steer = experienceModeSteer(settingsService.getMode(), (key) => settingsService.get(key))
  } catch {
    // settings not readable yet: the prompt simply goes without a mode steer
    steer = null
  }
  const isolation = worktreeIsolationSteer(cwd)
  return [steer, isolation].filter(Boolean).join('\n\n') || null
}

/**
 * Standing workspace-confinement guidance for ACP sessions where a rejected
 * permission ask ends the turn without carrying the policy reason back to
 * the agent.
 */
export const WORKSPACE_BOUNDARY_STEER =
  'Workspace boundary: Kleron confines file reads, edits, and shell commands to the active workspace. ' +
  'If you need a file outside the workspace, do not call a file tool on it — tell the user the exact path ' +
  'and suggest pinning it in chat or copying it into the workspace.'

/**
 * What a session's system prompt carries from Kleron's own state: the mode
 * steer above, plus the squad's for a Hub chat (a Familiar's thread, or a Hub
 * chat that can pass messages to the squad; spec-familiar-squad §7).
 */
export function sessionSteer(
  cwd?: string,
  conversationId?: string,
  opts?: { projectRoot?: string; includeDelegator?: boolean; workspaceBoundary?: boolean }
): string | null {
  return (
    [
      currentExperienceModeSteer(cwd),
      opts?.includeDelegator ? currentDelegatorSteer({ cwd, projectRoot: opts.projectRoot }) : null,
      opts?.workspaceBoundary ? WORKSPACE_BOUNDARY_STEER : null,
      squadSessionSteer(conversationId)
    ]
      .filter(Boolean)
      .join('\n\n') || null
  )
}
