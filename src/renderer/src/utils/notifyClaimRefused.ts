import { describeClaimHolder, type ClaimHolder } from '@shared/spaces'
import { notifyError } from './notifyError'

/**
 * The one notice for an open refused because another Kleron instance holds the
 * project (H28). It names that instance: the packaged build or a dev build,
 * with its pid.
 */
export function notifyClaimRefused(name: string, holder: ClaimHolder | null): void {
  notifyError({
    title: `${name} is already open`,
    description: `It is open in ${describeClaimHolder(holder)}. Switch to that window.`,
    icon: 'i-lucide-lock'
  })
}
