import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { is } from '@electron-toolkit/utils'
import { JsonFileStore } from './JsonFileStore'
import type { AppStore } from './schema'
import { appStoreFields, defaults } from './schema'

const FILE_NAME = 'kleron-config.json'

let instance: JsonFileStore<AppStore> | null = null

/**
 * Built on first use, not at import: `main/index.ts` imports this module before
 * it applies the `-dev` userData suffix, so an import-time path would point dev
 * builds at the packaged profile's file.
 */
function open(): JsonFileStore<AppStore> {
  if (instance) return instance
  const filePath = path.join(app.getPath('userData'), FILE_NAME)
  if (is.dev) seedDevFromPackaged(filePath)
  instance = new JsonFileStore(filePath, defaults, appStoreFields)

  // WS29-1: the Explorer's AI filter was removed; drop the views it saved.
  instance.delete('insights.savedViews')
  return instance
}

/**
 * Until WS16-23 dev builds read and wrote the packaged profile's file. The
 * first dev launch after that fix starts from a copy of it, so recent
 * projects and saved workspaces don't vanish; from then on the two diverge.
 */
function seedDevFromPackaged(devPath: string): void {
  const userData = path.dirname(devPath)
  if (!userData.endsWith('-dev') || fs.existsSync(devPath)) return
  const packagedPath = path.join(userData.slice(0, -'-dev'.length), FILE_NAME)
  try {
    fs.mkdirSync(userData, { recursive: true })
    fs.copyFileSync(packagedPath, devPath, fs.constants.COPYFILE_EXCL)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[store] could not seed the dev store from the packaged profile:', err)
    }
  }
}

export const store = {
  get: ((key: string) => open().get(key)) as JsonFileStore<AppStore>['get'],
  set: ((key: string, value: unknown) => open().set(key, value)) as JsonFileStore<AppStore>['set'],
  has: (key: string): boolean => open().has(key),
  delete: (key: string): void => open().delete(key)
}
