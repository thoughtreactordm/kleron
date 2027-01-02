import { app } from 'electron'
import { broadcast } from '../../services/windowBroadcast'
import { createKiroCatalogStore, discoverKiroCatalog } from './catalog'
import { spawnKiroProcess } from './kiroProcess'

/**
 * The Kiro model/mode catalog, discovered through a throwaway session and kept current by live
 * sessions. Every change is pushed to the renderer. Apart from `session.ts`, because the delegate
 * roster reads it and that module pulls in the delegate service itself.
 */
export const kiroCatalog = createKiroCatalogStore({
  discover: () =>
    discoverKiroCatalog({
      spawn: spawnKiroProcess,
      clientVersion: () => app.getVersion(),
      log: (event, meta) => console.log(`[KiroCatalog] ${JSON.stringify({ event, ...meta })}`)
    }),
  onChange: (result) => broadcast('kiro:catalogChanged', result)
})
