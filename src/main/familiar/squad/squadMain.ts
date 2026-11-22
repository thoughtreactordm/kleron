// familiar/squad/squadMain.ts — runs the SquadRoster on `~/.kleron/familiars/`
// (spec-familiar-squad R21) while `familiar.enabled`, the squad's master switch
// (§10.1). Turning Familiar on for the first time is when Vivi and Cid appear.

import { app } from 'electron'
import path from 'path'
import { settingsService } from '../../services/SettingsService'
import { SquadRoster } from './SquadRoster'

let roster: SquadRoster | null = null
let unsubscribe: (() => void) | null = null

/** `~/.kleron/familiars`, outside every repo. */
export function familiarsDir(): string {
  return path.join(app.getPath('home'), '.kleron', 'familiars')
}

function apply(): void {
  const on = settingsService.get('familiar.enabled')
  if (on && !roster) {
    roster = new SquadRoster(familiarsDir())
    roster.start().catch((err) => console.warn('[squad] failed to start:', err))
  } else if (!on && roster) {
    roster.stop()
    roster = null
  }
}

/** Follow `familiar.enabled` from now on (call once, after settings load). */
export function installSquadRoster(): void {
  if (unsubscribe) return
  unsubscribe = settingsService.onChange(apply)
  apply()
}

/** The loaded squad, or null while Familiar is off. */
export function getSquadRoster(): SquadRoster | null {
  return roster
}

export function disposeSquadRoster(): void {
  unsubscribe?.()
  unsubscribe = null
  roster?.stop()
  roster = null
}
