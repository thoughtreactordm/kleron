// previewTarget.ts — which folder the agent-facing preview targets, and whether
// an agent may start a preview there (WS18-6, spec D2–D4).

import { getActiveRepoPath, getPmRoot } from '../services/projectState'
import { previewConfigService } from '../services/PreviewConfigService'
import { settingsService } from '../services/SettingsService'
import { resolvePreviewRootFrom } from '../../shared/preview/previewRoot'
import { detectSupportSync } from './previewSupportDetection'
import type { ProjectSupport } from '../../shared/preview/preview'
import type { WorkingDirScope } from '../../shared/settings/types'

/** The preview target root — the same rule the renderer's usePreviewRoot applies. */
export function getPreviewTargetRoot(): string | null {
  let scope: WorkingDirScope = 'activeRepo'
  try {
    scope = settingsService.get('preview.defaultCwd') as WorkingDirScope
  } catch {
    // settings unreadable → default scope
  }
  return resolvePreviewRootFrom(getPmRoot(), getActiveRepoPath(), scope)
}

export interface PreviewTargetInfo {
  root: string
  support: ProjectSupport
  /** The user saved a preview config for this folder (they chose the command). */
  hasConfig: boolean
  /** Agents may start a preview here: a saved config, or detection says `web` (D2). */
  trusted: boolean
}

/** Detection + config for a target root. fs-only and cheap enough for the spawn path. */
export function describePreviewTarget(root: string): PreviewTargetInfo {
  const support = detectSupportSync(root)
  const hasConfig = previewConfigService.has(root)
  return { root, support, hasConfig, trusted: hasConfig || support.previewable === 'web' }
}
