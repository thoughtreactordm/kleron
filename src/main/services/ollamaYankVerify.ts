// ollamaYankVerify - adds signed updates to the list of blocked models that ships with Kleron.
import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  BLOCKED_MODELS,
  blockedReason as reasonIn,
  parseYankManifest,
  yankPayload
} from '../../shared/catalog/blocked'
import type { BlockedModel } from '../../shared/catalog/types'
import { serializeError } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

/** PEM of the release key. While it is empty no manifest can be valid, so only the shipped list counts. */
const YANK_PUBLIC_KEY = ''

let active: readonly BlockedModel[] = BLOCKED_MODELS

/** The entries of a manifest signed with `publicKey`. Throws when anything about it is wrong. */
export function verifyYankManifest(raw: unknown, publicKey: string | KeyObject): BlockedModel[] {
  const manifest = parseYankManifest(raw)
  if (!manifest) throw new Error('not a blocked-model manifest')
  if (!publicKey) throw new Error('this build has no key to check it with')
  const key = typeof publicKey === 'string' ? createPublicKey(publicKey) : publicKey
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('the key is not an Ed25519 key')
  const signature = Buffer.from(manifest.signature, 'base64')
  if (!verify(null, Buffer.from(yankPayload(manifest)), key, signature)) {
    throw new Error('the signature does not match')
  }
  return manifest.entries
}

/** Reads `blocked.json` from the catalog folder. A bad one is reported and leaves the shipped list. */
export function openBlockedModels(
  dir: string,
  publicKey: string | KeyObject = YANK_PUBLIC_KEY
): void {
  active = BLOCKED_MODELS
  const file = path.join(dir, 'blocked.json')
  if (!fs.existsSync(file)) return
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    active = [...BLOCKED_MODELS, ...verifyYankManifest(raw, publicKey)]
  } catch (err) {
    recordDiagnostic({
      level: 'error',
      tag: 'ollama:catalog',
      msg: 'refused an update to the blocked-model list; using the one that ships with Kleron',
      data: { file: path.basename(file), error: serializeError(err) }
    })
  }
}

export function blockedReason(model: string, digest?: string): string | undefined {
  return reasonIn(model, digest, active)
}
