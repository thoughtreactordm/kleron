// delegatePin.ts — a Familiar run's delegate calls stay on its directive's
// routing profile (spec-familiar D9, WS31-27). Electron-free: the profile
// lookup is injected, so vitest drives it without the settings service.

import { TIERS, belowFloor, ladderTierOf, type RoutingProfile } from '../../shared/delegate/route'

export type DelegatePin = { profile?: string } | { refused: string }

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * The routing profile a `kleron_delegate` call routes through. `pinned` is
 * the session's directive profile from the Familiar tool bridge: undefined for
 * any session that isn't a live run, which passes `args.profile` through;
 * null for the default profile. A pinned call that omits `profile` uses the
 * pin; one naming another profile, or a `model` off the pinned ladder (or
 * below its floor) while routing is on, is refused with the reason, so the
 * run's spend stays on the ladder you approved. A floored profile needs
 * routing on: only the router holds the floor (spec-familiar-sidekick SK8).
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
    // surfaced: returned as the refusal the tool reports to the agent
    return {
      refused:
        `This Familiar run's routing profile is gone (${errText(err)}), so it can't delegate. ` +
        'Finish without delegating; the owner can pick a profile in the directive form.'
    }
  }
  const asked = args.profile?.trim()
  if (asked) {
    let other: { id: string; profile: RoutingProfile }
    try {
      other = deps.resolve(asked)
    } catch (err) {
      // surfaced: returned as the refusal the tool reports to the agent
      return { refused: errText(err) }
    }
    if (other.id !== own.id) {
      return {
        refused:
          `This Familiar run delegates through its directive's "${own.profile.name}" routing ` +
          `profile only, so "${other.profile.name}" was refused. Omit profile.`
      }
    }
  }
  const floor = own.profile.minTier
  const model = args.model?.trim()
  if (floor !== 'local' && !deps.routerOn()) {
    return {
      refused:
        `This Familiar run's "${own.profile.name}" routing profile has a ${floor} floor, which ` +
        'only smart routing can hold, and smart routing is off. Finish without delegating.'
    }
  }
  if (model && deps.routerOn()) {
    // On the ladder, at or above the profile's floor (SK8).
    const ladder = TIERS.filter((t) => !belowFloor(t, floor)).flatMap((t) => own.profile.ladder[t])
    if (!ladder.includes(model)) {
      const below = ladderTierOf(own.profile.ladder, model)
      return {
        refused:
          (below
            ? `"${model}" is a ${below} model, below the ${floor} floor of the ` +
              `"${own.profile.name}" routing profile this Familiar run is held to.`
            : `"${model}" isn't on the "${own.profile.name}" routing profile this Familiar run ` +
              'is held to.') +
          ' Omit model to let it route' +
          (ladder.length ? `, or pick one of: ${ladder.join(', ')}.` : '.')
      }
    }
  }
  return { profile: own.id }
}
