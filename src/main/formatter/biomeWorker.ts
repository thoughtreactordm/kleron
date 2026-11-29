// =============================================================================
// Biome worker — runs the @biomejs/wasm-nodejs WASM formatter in a worker
// thread so heavy formatting never blocks the Electron main thread.
// =============================================================================
// Extracted verbatim from src/main/index.ts. The worker source string
// (BIOME_WORKER_CODE), the request/timeout plumbing, and the crash-recovery
// reset are preserved byte-for-byte — the embedded `\\/\\/` comment-stripping
// regex MUST stay exactly as written.
// =============================================================================

import { createRequire } from 'module'

const nodeRequire = createRequire(__filename)

// Biome formatting IPC — runs WASM in a worker thread to avoid blocking main
const { Worker: NodeWorker } = nodeRequire('worker_threads') as typeof import('worker_threads')

let biomeWorker: import('worker_threads').Worker | null = null
let biomeInitialized = false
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
    const path = require('path');
    const fs = require('fs');

    let workspace = null;
    let projectKey = null;

    parentPort.on('message', (msg) => {
      if (msg.type === 'init') {
        try {
          const wasm = require(workerData.wasmModulePath);
          wasm.main();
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

          const biomeNames = ['biome.json', 'biome.jsonc'];
          for (const name of biomeNames) {
            const configPath = path.join(msg.projectPath || '.', name);
            try {
              const raw = fs.readFileSync(configPath, 'utf-8');
              const cleaned = raw.replace(/\\/\\/.*$/gm, '');
              const config = JSON.parse(cleaned);
              workspace.updateSettings({
                projectKey,
                configuration: config,
                workspaceDirectory: msg.projectPath || './'
              });
              break;
            } catch {
              // this candidate config file is missing or not valid JSON: try the next name
            }
          }

          parentPort.postMessage({ id: msg.id, ok: true });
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
        for (const p of biomePending.values()) {
          clearTimeout(p.timer)
          p.resolve({ ok: false, error: `Worker crashed: ${err.message}` })
        }
        biomePending.clear()
        biomeWorker = null
        biomeInitialized = false
      })
    }

    const id = ++biomeRequestId
    const timer = setTimeout(() => {
      biomePending.delete(id)
      resolve({ ok: false, error: 'Biome format timed out (10s)' })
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

export function isBiomeInitialized(): boolean {
  return biomeInitialized
}

export async function initBiome(
  projectPath: string
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const initResult = await sendToBiomeWorker({
    type: 'init',
    projectPath
  })
  if (initResult.ok) {
    biomeInitialized = true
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
