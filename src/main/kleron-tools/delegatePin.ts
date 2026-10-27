// delegatePin.ts — a Familiar run's delegate calls stay on its mandate's
// routing profile (spec-familiar D9, WS31-27). Electron-free: the profile
// lookup is injected, so vitest drives it without the settings service.

import { TIERS, type RoutingProfile } from '../../shared/delegate/route'

export type DelegatePin = { profile?: string } | { refused: string }

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * The routing profile a `kleron_delegate` call routes through. `pinned` is
 * the session's mandate profile from the Familiar tool bridge: undefined for
 * any session that isn't a live run, which passes `args.profile` through;
 * null for the default profile. A pinned call that omits `profile` uses the
 * pin; one naming another profile, or a `model` off the pinned ladder while
 * routing is on, is refused with the reason, so the run's spend stays on the
 * ladder you approved.
 */
export function pinDelegateProfile(
  pinned: string | null | undefined,
  args: { profile?: string; model?: string },
  deps: {
    /** `resolveRoutingProfile`: throws for a profile that doesn't exist. */
    resolve(requested?: string | null): { id: string; profile: RoutingProfile }
    routerOn(): boolean
  }
): DelegatePin {
  if (pinned === undefined) return { profile: args.profile }
  let own: { id: string; profile: RoutingProfile }
  try {
    own = deps.resolve(pinned)
  } catch (err) {
    return {
      refused:
        `This Familiar run's routing profile is gone (${errText(err)}), so it can't delegate. ` +
        'Finish without delegating; the owner can pick a profile in the mandate form.'
    }
  }
  const asked = args.profile?.trim()
  if (asked) {
    let other: { id: string; profile: RoutingProfile }
    try {
      other = deps.resolve(asked)
    } catch (err) {
      return { refused: errText(err) }
    }
    if (other.id !== own.id) {
      return {
        refused:
          `This Familiar run delegates through its mandate's "${own.profile.name}" routing ` +
          `profile only, so "${other.profile.name}" was refused. Omit profile.`
      }
    }
  }
  const model = args.model?.trim()
  if (model && deps.routerOn()) {
    const ladder = TIERS.flatMap((t) => own.profile.ladder[t])
    if (!ladder.includes(model)) {
      return {
        refused:
          `"${model}" isn't on the "${own.profile.name}" routing profile this Familiar run is ` +
          `held to. Omit model to let it route` +
          (ladder.length ? `, or pick one of: ${ladder.join(', ')}.` : '.')
      }
    }
  }
  return { profile: own.id }
}
