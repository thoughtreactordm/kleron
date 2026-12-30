// keepAwakeGate - the shared awake policy for chat turns and delegate jobs: held while work runs, off on battery.
import {
  createKeepAwakeGate,
  holdAwake,
  isOnBattery,
  onPowerSourceChange,
  type AwakeHolder
} from '../platform/keepAwake'
import { settingsService } from './SettingsService'

const gate = createKeepAwakeGate({
  enabled: () => settingsService.get('familiar.keepAwake') === true,
  onBattery: isOnBattery,
  hold: holdAwake
})

let watching = false

/** Watched from the first hold on, so launch does nothing for it. */
function watchForChanges(): void {
  if (watching) return
  watching = true
  settingsService.onChange(gate.refresh)
  onPowerSourceChange(gate.refresh)
}

export const keepAwakeGate: AwakeHolder = {
  hold(reason) {
    watchForChanges()
    return gate.hold(reason)
  }
}
