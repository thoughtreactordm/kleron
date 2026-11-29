// ---------------------------------------------------------------------------
// Piper path resolution — dev vs packaged, per-platform/arch, self-healing
// ---------------------------------------------------------------------------
//
// Layout is identical under the piper root in both dev and packaged builds:
//   <root>/piper(.exe)        the executable
//   <root>/espeak-ng-data/    phoneme data (REQUIRED — missing = broken audio)
//   <root>/*.so | *.dylib     bundled shared libs (onnxruntime, phonemize)
//   <voicesDir>/<id>.onnx     voice model + sibling <id>.onnx.json config
//
// Dev   → resources/piper/<platform>-<arch>/ and resources/voices/
// Packaged → process.resourcesPath/piper/ and process.resourcesPath/voices/
//            (electron-builder copies the matching platform dir via extraResources)

import { isMac, isWindows, isLinux } from '@shared/platform'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { SpeechVoice } from '../../../shared/speech/types'
import { EspeakDataMissingError, PiperBinaryNotFoundError, VoiceNotFoundError } from './errors'

/** Bundled default voice shipped in every installer. */
export const DEFAULT_PIPER_VOICE = 'en_US-lessac-medium'

export function resolvePiperRoot(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'piper')
    : path.join(app.getAppPath(), 'resources', 'piper', `${process.platform}-${process.arch}`)
}

export function resolveVoicesDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'voices')
    : path.join(app.getAppPath(), 'resources', 'voices')
}

/** Resolve + validate the Piper executable, self-healing the exec bit. */
export function resolvePiperBinary(): string {
  // Explicit suffix, not resolveExecutable: this is a fixed bundled path checked
  // with existsSync, not a PATH lookup, and the bundle always ships `.exe`.
  const exe = isWindows() ? 'piper.exe' : 'piper'
  const bin = path.join(resolvePiperRoot(), exe)
  if (!fs.existsSync(bin)) throw new PiperBinaryNotFoundError(bin)
  if (!isWindows()) {
    try {
      fs.accessSync(bin, fs.constants.X_OK)
    } catch {
      // zip/extraResources extraction can drop the executable bit — restore it.
      fs.chmodSync(bin, 0o755)
    }
  }
  return bin
}

/** Resolve + validate the espeak-ng-data directory (the #1 silent Piper failure). */
export function resolveEspeakDataDir(): string {
  const dir = path.join(resolvePiperRoot(), 'espeak-ng-data')
  if (!fs.existsSync(dir)) throw new EspeakDataMissingError(dir)
  return dir
}

export function resolveVoice(voiceId: string): { onnx: string; config: string } {
  const id = voiceId || DEFAULT_PIPER_VOICE
  const onnx = path.join(resolveVoicesDir(), `${id}.onnx`)
  const config = `${onnx}.json`
  if (!fs.existsSync(onnx)) throw new VoiceNotFoundError(id)
  return { onnx, config }
}

/**
 * Env additions so the dynamic linker finds the bundled shared libs that ship
 * alongside the Piper binary (Linux LD_LIBRARY_PATH / macOS DYLD_LIBRARY_PATH).
 */
export function piperLibraryEnv(): NodeJS.ProcessEnv {
  const root = resolvePiperRoot()
  if (isLinux()) {
    return {
      LD_LIBRARY_PATH: [root, process.env.LD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)
    }
  }
  if (isMac()) {
    return {
      DYLD_LIBRARY_PATH: [root, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(path.delimiter)
    }
  }
  return {}
}

/** Enumerate installed voices by scanning the voices dir for `*.onnx` models. */
export function listInstalledVoices(): SpeechVoice[] {
  const dir = resolveVoicesDir()
  let entries: string[]
  try {
    entries = fs.readdirSync(dir)
  } catch {
    // voices dir not created yet: no voices installed
    return []
  }
  return entries
    .filter((f) => f.endsWith('.onnx'))
    .map((f) => {
      const id = f.slice(0, -'.onnx'.length)
      // Piper voice ids follow `<lang>_<REGION>-<name>-<quality>` (e.g. en_US-lessac-medium).
      const lang = id.split('-')[0]?.replace('_', '-') ?? ''
      return { id, label: id, lang }
    })
}
