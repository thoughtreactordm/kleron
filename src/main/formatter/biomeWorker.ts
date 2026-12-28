// Runs the Biome WASM formatter in a worker thread so heavy formatting never blocks the Electron
// main thread.

import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { stripJsonComments } from '../services/SettingsService'
import { recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'

const nodeRequire = createRequire(__filename)

const { Worker: NodeWorker } = nodeRequire('worker_threads') as typeof import('worker_threads')

let biomeWorker: import('worker_threads').Worker | null = null
/** The project and config the worker was initialised with (`initKey`). */
let biomeInitializedKey: string | null = null
let biomeRequestId = 0
const biomePending = new Map<
  number,
  {
    resolve: (v: { ok: boolean; code?: string; error?: string }) => void
    timer: ReturnType<typeof setTimeout>
  }
>()

const BIOME_WORKER_CODE = `
    const { parentPort, workerData } = require('worker_threads');

    let workspace = null;
    let projectKey = null;

    parentPort.on('message', (msg) => {
      if (msg.type === 'init') {
        try {
          const wasm = require(workerData.wasmModulePath);
          wasm.main();
          if (workspace) workspace.free();
          workspace = new wasm.Workspace();
          const result = workspace.openProject({
            path: msg.projectPath || '.',
            openUninitialized: true
          });
          projectKey = result.projectKey;
          workspace.updateSettings({
            projectKey,
            configuration: {
              formatter: { indentStyle: 'space', indentWidth: 2, lineWidth: 100 },
              html: { experimentalFullSupportEnabled: true }
            },
            workspaceDirectory: msg.projectPath || './'
          });

          let rejected;
          if (msg.config) {
            try {
              workspace.updateSettings({
                projectKey,
                configuration: msg.config,
                workspaceDirectory: msg.projectPath || './'
              });
            } catch (err) {
              // surfaced: logged by initBiome; the defaults above stay in place
              rejected = err.message || String(err);
            }
          }

          parentPort.postMessage({ id: msg.id, ok: true, error: rejected });
        } catch (err) {
          // surfaced: posted back to the caller as ok:false with the error text
          parentPort.postMessage({ id: msg.id, ok: false, error: err.message || String(err) });
        }
      } else if (msg.type === 'format') {
        try {
          if (!workspace) {
            parentPort.postMessage({ id: msg.id, ok: false, error: 'Biome not initialized' });
            return;
          }
          const filePath = msg.filePath || ('biome_format_' + Date.now() + msg.ext);
          workspace.openFile({
            projectKey,
            path: filePath,
            content: { type: 'fromClient', content: msg.source, version: 0 }
          });
          try {
            const result = workspace.formatFile({ projectKey, path: filePath });
            parentPort.postMessage({ id: msg.id, ok: true, code: result.code });
          } finally {
            workspace.closeFile({ projectKey, path: filePath });
          }
        } catch (err) {
          // surfaced: posted back to the caller as ok:false with the error text
          parentPort.postMessage({ id: msg.id, ok: false, error: err.message || String(err) });
        }
      }
    });
  `

/** Drop the worker and fail whatever waits on it; the next request starts a fresh one. */
function resetBiomeWorker(error: string): void {
  for (const p of biomePending.values()) {
    clearTimeout(p.timer)
    p.resolve({ ok: false, error })
  }
  biomePending.clear()
  biomeWorker = null
  biomeInitializedKey = null
}

function sendToBiomeWorker(
  msg: Record<string, unknown>,
  timeout = 10000
): Promise<{ ok: boolean; code?: string; error?: string }> {
  return new Promise((resolve) => {
    if (!biomeWorker) {
      biomeWorker = new NodeWorker(BIOME_WORKER_CODE, {
        eval: true,
        workerData: { wasmModulePath: nodeRequire.resolve('@biomejs/wasm-nodejs') }
      })
      biomeWorker.on(
        'message',
        (response: { id: number; ok: boolean; code?: string; error?: string }) => {
          const pending = biomePending.get(response.id)
          if (pending) {
            clearTimeout(pending.timer)
            biomePending.delete(response.id)
            pending.resolve(response)
          }
        }
      )
      biomeWorker.on('error', (err) => {
        console.error('[biome-worker] Worker error:', err)
        resetBiomeWorker(`Worker crashed: ${err.message}`)
      })
    }

    const id = ++biomeRequestId
    const timer = setTimeout(() => {
      void biomeWorker?.terminate()
      resetBiomeWorker('Biome format timed out (10s)')
    }, timeout)
    biomePending.set(id, { resolve, timer })
    biomeWorker.postMessage({ ...msg, id })
  })
}

const biomeExtMap: Record<string, string> = {
  typescript: '.ts',
  javascript: '.js',
  json: '.json',
  jsonc: '.jsonc',
  css: '.css',
  html: '.html',
  vue: '.vue'
}

const BIOME_CONFIG_NAMES = ['biome.json', 'biome.jsonc']

function modifiedAt(filePath: string): number | undefined {
  try {
    return fs.statSync(filePath).mtimeMs
  } catch {
    // no such file, or one readBiomeConfig reports as unreadable
    return undefined
  }
}

function initKey(projectPath: string): string {
  const mtimes = BIOME_CONFIG_NAMES.map((name) => modifiedAt(path.join(projectPath, name)))
  return JSON.stringify([projectPath, ...mtimes])
}

/** Biome allows a comma before a closing bracket; a comma inside a string stays. */
function stripTrailingCommas(json: string): string {
  return json.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (match) => (match === ',' ? '' : match))
}

/** False again once the project changes or its config file is edited. */
export function isBiomeInitialized(projectPath: string): boolean {
  return biomeInitializedKey === initKey(projectPath)
}

/** The project's Biome config, or null when it has none that parses. */
export function readBiomeConfig(projectPath: string): Record<string, unknown> | null {
  for (const name of BIOME_CONFIG_NAMES) {
    const configPath = path.join(projectPath, name)
    try {
      return JSON.parse(
        stripTrailingCommas(stripJsonComments(fs.readFileSync(configPath, 'utf-8')))
      )
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        recordDiagnostic({
          level: 'warn',
          tag: 'formatter:config',
          msg: 'could not read the Biome config',
          data: { configPath, error: serializeError(err) }
        })
      }
    }
  }
  return null
}

export async function initBiome(
  projectPath: string
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const key = initKey(projectPath)
  const initResult = await sendToBiomeWorker({
    type: 'init',
    projectPath,
    config: readBiomeConfig(projectPath)
  })
  if (initResult.ok) {
    biomeInitializedKey = key
  }
  if (initResult.ok && initResult.error) {
    recordDiagnostic({
      level: 'warn',
      tag: 'formatter:config',
      msg: 'Biome rejected the project config; using defaults',
      data: { projectPath, error: initResult.error }
    })
  }
  return initResult
}

export function formatWithBiome(msg: {
  source: string
  filePath: string | null
  ext: string
}): Promise<{ ok: boolean; code?: string; error?: string }> {
  return sendToBiomeWorker({
    type: 'format',
    ...msg
  })
}

export { biomeExtMap }
