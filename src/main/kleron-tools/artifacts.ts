import * as path from 'node:path'
import { broadcast } from '../services/windowBroadcast'
import {
  captureArtifactScreenshot,
  type ArtifactScreenshotResult
} from '../services/artifacts/artifactScreenshot'
import { artifactConsoleLog, summarizeConsole } from '../services/artifacts/artifactConsoleLog'
import {
  CREATE_ARTIFACT_DESCRIPTION,
  createArtifactShape,
  SCREENSHOT_ARTIFACT_DESCRIPTION,
  screenshotArtifactShape
} from './artifactToolSchemas'
import { ARTIFACT_OPEN_CHANNEL } from '../../shared/artifacts'
import type { ArtifactStoreService } from '../services/artifacts/ArtifactStoreService'
import {
  slog,
  textResult,
  errMessage,
  declined,
  gateOr,
  defineTool,
  artifactsFor,
  toolRoot,
  boundRoot,
  isHubVaultCtx
} from './core'
import { hubVaultService } from '../services/HubVaultService'
import { getCurrentProjectPath } from '../services/projectState'
import { gateArtifacts } from './gate'

export const KLERON_OPEN_ARTIFACT_CHANNEL = ARTIFACT_OPEN_CHANNEL

export const createArtifact = defineTool({
  name: 'kleron_create_artifact',
  description: CREATE_ARTIFACT_DESCRIPTION,
  inputSchema: createArtifactShape,
  hubScope: 'write-or-hub',
  gate: gateArtifacts,
  async handler({ id, type, title, path: sourcePath, network }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_create_artifact',
      { id, type, title, path: sourcePath, network },
      id
        ? `Agent wants to publish a new version of artifact "${title}"`
        : `Agent wants to create a ${type} artifact: "${title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the artifact', gate.message)

    const hubVault = isHubVaultCtx(ctx)
    // Hub vault's store root is ~/.kleron/hub/artifacts, not the agent's cwd;
    // resolve relative paths against ctx.cwd so ArtifactStoreService finds them.
    const resolvedSource =
      hubVault && !path.isAbsolute(sourcePath) && ctx.cwd
        ? path.resolve(ctx.cwd, sourcePath)
        : sourcePath

    let result: ReturnType<ArtifactStoreService['ingest']>
    try {
      result = artifactsFor(ctx).ingest({ id, type, title, path: resolvedSource, network })
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }

    if (hubVault) hubVaultService.notifyChanged()

    const openPayload = {
      id: result.id,
      type: result.meta.type,
      title: result.meta.title,
      version: result.version
    }
    // A bound session's or Hub chat's artifact shouldn't hijack a dockview panel in a Space behind the Hub.
    const openRequested = !ctx.hub && !boundRoot(ctx)
    if (openRequested) broadcast(KLERON_OPEN_ARTIFACT_CHANNEL, openPayload)
    // Separate from the open broadcast: that one routes a panel, while this one lands a persisted
    // card in the chat the tool call came from, so the artifact stays reachable after a restart.
    ctx.emit({
      type: 'agent:artifact',
      message: `Artifact published: ${result.meta.title}`,
      artifact: openPayload
    })
    slog('open-artifact-broadcast', {
      conversationId: ctx.conversationId,
      id: result.id,
      version: result.version,
      changed: result.changed
    })

    return textResult(
      JSON.stringify({
        id: result.id,
        version: result.version,
        type: result.meta.type,
        title: result.meta.title,
        // False when the source was byte-identical to the latest version, so no
        // new version was written — tell the model rather than implying a bump.
        changed: result.changed,
        channel: KLERON_OPEN_ARTIFACT_CHANNEL,
        openRequested
      })
    )
  }
})

/**
 * Artifacts mount in a `WebContentsView` rather than a sandboxed iframe. Deliberately not behind
 * `gateOr`: an agent must be able to spot its own visual defect and ship a fixed version
 * unattended, and a permission prompt on a read-only look would put a human back in that loop.
 */
export const screenshotArtifact = defineTool({
  name: 'kleron_screenshot_artifact',
  description: SCREENSHOT_ARTIFACT_DESCRIPTION,
  inputSchema: screenshotArtifactShape,
  hubScope: 'read-or-hub',
  gate: gateArtifacts,
  async handler({ id, version }, ctx) {
    // The capture mounts through the window's artifact protocol, which serves
    // the open project and registered extra stores (including the Hub vault).
    if (!isHubVaultCtx(ctx) && toolRoot(ctx) !== getCurrentProjectPath()) {
      return textResult(
        'Artifact screenshots only work for the project open in the Kleron window or the Hub vault.',
        true
      )
    }
    const meta = artifactsFor(ctx).get(id)

    let shot: ArtifactScreenshotResult
    try {
      shot = await captureArtifactScreenshot(id, version ?? 'latest')
    } catch (err) {
      // Even a failed capture reports the console: a page that threw during load
      // often can't be painted, and the exception is the answer the agent needs.
      const failedConsole = summarizeConsole(artifactConsoleLog.read(id))
      return textResult(
        JSON.stringify({ id, error: errMessage(err), console: failedConsole }),
        true
      )
    }

    const consoleSummary = summarizeConsole(artifactConsoleLog.read(id))
    slog('artifact-screenshot', {
      conversationId: ctx.conversationId,
      id,
      version: shot.version,
      bytes: shot.bytes,
      errorCount: consoleSummary.errorCount
    })

    return {
      content: JSON.stringify({
        id,
        title: meta?.title,
        version: shot.version,
        width: shot.width,
        height: shot.height,
        // Both a fallback for models that can't see the image block and the
        // handle a user needs to open the capture themselves.
        screenshotPath: shot.path,
        downscaled: shot.downscaled,
        console: consoleSummary
      }),
      isError: false,
      images: [{ base64: shot.base64, mimeType: shot.mimeType }]
    }
  }
})
