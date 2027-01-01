// catalog/blocked - models Kleron refuses to pull, trust or load. Ships with the app; starts empty.
import { modelKey } from './modelName'
import type { BlockedModel } from './types'

/** A list of blocked models that can be updated after release. Main checks the signature. */
export interface YankManifest {
  version: 1
  issuedAt: string
  entries: BlockedModel[]
  /** Ed25519 over `yankPayload`, in base64. */
  signature: string
}

export const BLOCKED_MODELS: readonly BlockedModel[] = []

const optionalText = (v: unknown): boolean => v === undefined || (typeof v === 'string' && v !== '')

function isBlockedModel(v: unknown): v is BlockedModel {
  if (typeof v !== 'object' || v === null) return false
  const { name, digest, reason } = v as Partial<BlockedModel>
  return (
    typeof reason === 'string' &&
    optionalText(name) &&
    optionalText(digest) &&
    (name !== undefined || digest !== undefined)
  )
}

/** The manifest without unknown fields, or null when its shape is wrong. */
export function parseYankManifest(raw: unknown): YankManifest | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { version, issuedAt, entries, signature } = raw as Partial<YankManifest>
  if (version !== 1 || typeof issuedAt !== 'string' || Number.isNaN(Date.parse(issuedAt))) {
    return null
  }
  if (typeof signature !== 'string' || !Array.isArray(entries)) return null
  if (!entries.every(isBlockedModel)) return null
  return { version, issuedAt, entries, signature }
}

/** What gets signed: fixed field order and no spacing, so any signer gets the same text. */
export function yankPayload({
  version,
  issuedAt,
  entries
}: Omit<YankManifest, 'signature'>): string {
  return JSON.stringify({
    version,
    issuedAt,
    entries: entries.map(({ name, digest, reason }) => ({ name, digest, reason }))
  })
}

/** Why a model is blocked, by name or by content digest, or undefined when it isn't. */
export function blockedReason(
  model: string,
  digest?: string,
  list: readonly BlockedModel[] = BLOCKED_MODELS
): string | undefined {
  const key = modelKey(model)
  return list.find(
    (b) =>
      (b.name !== undefined && modelKey(b.name) === key) ||
      (b.digest !== undefined && digest !== undefined && b.digest === digest)
  )?.reason
}
