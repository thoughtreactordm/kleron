import { useCommandRegistry } from '../useCommandRegistry'
import { openSettingsAt } from '../openSettingsAt'
import { useRemoteStore } from '@renderer/stores/remote'

/**
 * The two remote actions worth a command (R1-1). Pairing opens Settings, where
 * the code and its QR live; disconnecting needs nothing on screen, so it is the
 * one that earns its place in the palette.
 */
export function useRemoteCommands(): void {
  const { registerAction } = useCommandRegistry()

  registerAction('remote.pairDevice', () => {
    openSettingsAt({ section: 'remote' })
  })

  registerAction('remote.disconnectAll', () => {
    void useRemoteStore().disconnectAll()
  })
}
