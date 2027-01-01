// One canonical builder for the delegator steer, shared by Claude and ACP sessions. It reads
// settings and verifies the optional wiki playbook doc against the project's PM root or cwd, only
// when the wiki is enabled.
import { routingProfileSummaries } from '../../../shared/delegate/route'
import type { DelegatorAssertiveness } from '../../../shared/settings/types'
import { settingsService } from '../SettingsService'
import { getPmRoot } from '../projectState'
import {
  delegationPlaybookExists,
  delegationPlaybookGuidance,
  delegatorGuidance,
  normalizePlaybookWikiDoc
} from './delegatorGuidance'

export interface SessionDelegatorSteerOptions {
  cwd?: string
  projectRoot?: string
  disabledNativeSubagentTool?: string
}

/**
 * Resolve the delegator steer for a session whose Kleron MCP tools are
 * attached, or null when the delegator is off (or at `suggest` with no
 * configured playbook doc).
 */
export function currentDelegatorSteer(opts: SessionDelegatorSteerOptions = {}): string | null {
  let enabled = false
  try {
    enabled = settingsService.get('agents.delegator.enabled') === true
  } catch {
    return null
  }
  if (!enabled) return null

  let level: DelegatorAssertiveness = 'insist'
  let routerEnabled = false
  let steeringApplied = true
  let routingProfiles: ReturnType<typeof routingProfileSummaries> = []
  let wikiEnabled = true
  let rawPlaybook = ''
  try {
    const v = settingsService.get('agents.delegator.assertiveness') as DelegatorAssertiveness
    if (v === 'suggest' || v === 'encourage' || v === 'insist' || v === 'force') level = v
    routerEnabled = settingsService.get('agents.delegator.router.enabled') === true
    routingProfiles = routingProfileSummaries(
      settingsService.get('agents.delegator.router.profiles'),
      settingsService.get('agents.delegator.router.activeProfile')
    )
    steeringApplied =
      settingsService.get('agents.delegator.steering.enabled') !== false &&
      settingsService.get('agents.delegator.steering.mode') !== 'warn'
    wikiEnabled = settingsService.get('wiki.enabled') !== false
    rawPlaybook = String(settingsService.get('agents.delegator.playbookWikiDoc') ?? '')
  } catch {
    // keep safe defaults
  }

  let pmRoot: string | undefined
  try {
    pmRoot = getPmRoot() ?? undefined
  } catch {
    pmRoot = undefined
  }

  const normalizedPlaybook = normalizePlaybookWikiDoc(rawPlaybook)
  const playbookWikiDoc =
    wikiEnabled &&
    normalizedPlaybook &&
    delegationPlaybookExists(normalizedPlaybook, [opts.projectRoot, pmRoot, opts.cwd])
      ? normalizedPlaybook
      : undefined

  if (level === 'suggest') {
    return playbookWikiDoc ? delegationPlaybookGuidance(playbookWikiDoc) : null
  }

  return delegatorGuidance(level, {
    disabledNativeSubagentTool: opts.disabledNativeSubagentTool,
    routerEnabled,
    routingProfiles,
    steeringApplied,
    ...(playbookWikiDoc ? { playbookWikiDoc } : {})
  })
}
