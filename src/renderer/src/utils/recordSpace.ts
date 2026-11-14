import type { SpaceUpsert } from '@shared/spaces'
import { notifyError } from './notifyError'

/**
 * Record an open in the space registry (WS35-1). The open itself already
 * succeeded, so a failure here is reported, never thrown.
 */
export async function recordSpace(input: SpaceUpsert): Promise<void> {
  try {
    await window.api.spacesUpsert(input)
  } catch (err) {
    notifyError({
      title: `Couldn't add ${input.name} to your spaces`,
      error: err,
      description: 'It is open, but may be missing from the Hub until you open it again.'
    })
  }
}
