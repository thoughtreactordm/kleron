import { TIERS, type RoutingProfile } from '@shared/delegate/route'
import { formatSettingValue } from '@renderer/composables/useSettingsFields'
import { TIER_LABEL } from './delegateTier'

/**
 * The per-profile settings on the Smart Routing page (spec-settings-routing RS7, RS14).
 * They live inside one record key, so they have no metadata of their own: this table is
 * their label and description for both the page and settings search, and `note` is the
 * "Peer Cap: On" text a search match shows on each profile row.
 */
export interface ProfileField {
  field: Exclude<keyof RoutingProfile, 'name' | 'description'>
  label: string
  description: string
  note: (p: RoutingProfile) => string
}

const onOff = (v: boolean): string => formatSettingValue(v)

export const PROFILE_FIELDS: readonly ProfileField[] = [
  {
    field: 'ladder',
    label: 'Tier Ladder',
    description:
      'Ordered models per tier. The router takes the first runnable model that can do the task, and escalates up the ladder on failure.',
    note: (p) => {
      const n = TIERS.reduce((sum, t) => sum + p.ladder[t].length, 0)
      return `${n} model${n === 1 ? '' : 's'}`
    }
  },
  {
    field: 'confidenceThreshold',
    label: 'Confidence Threshold',
    description:
      'When the task profile is less sure than this, the router moves the task up one tier to be safe.',
    note: (p) => p.confidenceThreshold.toFixed(2)
  },
  {
    field: 'escalateOnFailure',
    label: 'Escalate on Failure',
    description: 'Rerun a failed or timed-out delegate once on the next model up the ladder.',
    note: (p) => onOff(p.escalateOnFailure)
  },
  {
    field: 'minTier',
    label: 'Delegate Floor',
    description: 'The cheapest tier a delegate on this profile may use, Familiar runs included.',
    note: (p) => (p.minTier === 'local' ? 'No floor' : TIER_LABEL[p.minTier])
  },
  {
    field: 'preferLocal',
    label: 'Prefer Local Models',
    description:
      'Send local- or cheap-tier tasks to a local (Ollama) model whenever one in the ladder can take them.',
    note: (p) => onOff(p.preferLocal)
  },
  {
    field: 'familiarLocal',
    label: 'Local Models for Familiar Runs',
    description:
      'Let Familiar runs on this profile use local-tier models. Off, they skip the local tier.',
    note: (p) => onOff(p.familiarLocal)
  },
  {
    field: 'peerCap',
    label: 'Peer Cap',
    description:
      'Keep auto-routed delegates at least one tier below the calling agent. A maxTier hint lifts it.',
    note: (p) => onOff(p.peerCap)
  }
]

/** A profile field's settings-search entry id, and the anchor its row carries. */
export function profileFieldKey(field: ProfileField['field']): string {
  return `routing.profile.${field}`
}
