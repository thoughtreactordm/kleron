// The squad's weekly allowance (spec-settings-squad SQ8): one label, clamp and setter for its
// three editors, the Caps row, Meet your squad (SquadMeet) and RaiseAllowancePopover.
import { useSettingsStore } from '@renderer/stores/settings'
import { settingBounds, settingLabel, settingNumberValue } from './useSettingsFields'

export const ALLOWANCE_KEY = 'familiar.squad.allowanceUsdPerWeek'

export const ALLOWANCE_FORMAT: Intl.NumberFormatOptions = {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2
}

/** The input's value as the allowance to store: clamped, and the default when cleared. */
export const allowanceValue = (usd: number | null | undefined): number =>
  settingNumberValue(ALLOWANCE_KEY, usd)

export function useSquadAllowance(): {
  label: string
  bounds: ReturnType<typeof settingBounds>
  format: Intl.NumberFormatOptions
  /** Write the allowance. Resolves false when the write failed (the store reports it). */
  set: (usd: number | null | undefined, errorTitle?: string) => Promise<boolean>
} {
  const settings = useSettingsStore()
  return {
    label: settingLabel(ALLOWANCE_KEY),
    bounds: settingBounds(ALLOWANCE_KEY),
    format: ALLOWANCE_FORMAT,
    set: (usd, errorTitle) => settings.set(ALLOWANCE_KEY, allowanceValue(usd), { errorTitle })
  }
}
