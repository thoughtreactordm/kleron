// familiar/policy — PolicyGate core (spec-familiar §5.7, §6, D13, D14).
// Electron-free; brand wiring (hooks, ACP, HTTP runTool) maps into `PolicyCall`.

export { classify, type Classification, type ClassifyOptions } from './classify'
export { evaluate, payloadHash, PolicyGate, type PolicyGateOptions } from './gate'
export { parseShell, type ShellParse, type ShellSegment } from './shell'
export { DEFAULT_TIERS, HARD_NEVER, tierFor } from '../../../shared/familiar/tiers'
export type * from './types'
