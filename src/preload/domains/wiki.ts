import { invokeIpc, onIpc } from '../ipc'
import type { ProseImageSource, ProseRef, ProseState } from '@shared/prose'
import type { SpaceTag } from '@shared/spaces'
import type { WikiDocCreate, WikiDocUpdate } from '@shared/wiki'

export const wikiApi = {
  // Wiki store (0.9 — .kleron/wiki project knowledge base)
  wikiList: () => invokeIpc('wiki:list'),
  wikiRead: (name: string) => invokeIpc('wiki:read', name),
  wikiCreate: (input: WikiDocCreate) => invokeIpc('wiki:create', input),
  wikiUpdate: (name: string, patch: WikiDocUpdate) => invokeIpc('wiki:update', name, patch),
  wikiDelete: (name: string) => invokeIpc('wiki:delete', name),
  wikiSearch: (query: string) => invokeIpc('wiki:search', query),
  wikiResolveLink: (target: string) => invokeIpc('wiki:resolveLink', target),
  wikiGetBacklinks: (target: string) => invokeIpc('wiki:getBacklinks', target),
  wikiGetIndex: () => invokeIpc('wiki:getIndex'),
  wikiResolveAnchor: (ref: string) => invokeIpc('wiki:resolveAnchor', ref),
  wikiEnsureAnchor: (doc: string, heading: string) => invokeIpc('wiki:ensureAnchor', doc, heading),
  onWikiChanged: (callback: (tag?: SpaceTag) => void): (() => void) =>
    onIpc('wiki:changed', callback),
  // Prose navigator state (WS27-2 — .kleron/prose.json + local Recent)
  proseGetConfig: () => invokeIpc('prose:get-config'),
  prosePin: (ref: ProseRef, label?: string) => invokeIpc('prose:pin', ref, label),
  proseUnpin: (pinId: string) => invokeIpc('prose:unpin', pinId),
  proseSetPinLabel: (pinId: string, label: string | null) =>
    invokeIpc('prose:set-pin-label', pinId, label),
  proseSetFavorite: (ref: ProseRef, favorite: boolean) =>
    invokeIpc('prose:set-favorite', ref, favorite),
  proseSetOrder: (folder: ProseRef, names: string[]) => invokeIpc('prose:set-order', folder, names),
  proseCreateDoc: (folder: ProseRef, input: string) => invokeIpc('prose:create-doc', folder, input),
  proseCreateFolder: (folder: ProseRef, name: string) =>
    invokeIpc('prose:create-folder', folder, name),
  proseMove: (from: ProseRef, toFolder: ProseRef, name: string, order?: string[]) =>
    invokeIpc('prose:move', from, toFolder, name, order),
  proseTrash: (ref: ProseRef) => invokeIpc('prose:trash', ref),
  proseTouchRecent: (ref: ProseRef) => invokeIpc('prose:touch-recent', ref),
  proseSearch: (query: string) => invokeIpc('prose:search', query),
  proseListDocs: (folder: ProseRef) => invokeIpc('prose:list-docs', folder),
  proseSaveImage: (doc: ProseRef, source: ProseImageSource) =>
    invokeIpc('prose:save-image', doc, source),
  prosePromotePlan: (ref: ProseRef) => invokeIpc('prose:promote-plan', ref),
  prosePromote: (ref: ProseRef, name: string) => invokeIpc('prose:promote', ref, name),
  proseAiStart: (prompt: string) => invokeIpc('prose:ai-start', prompt),
  proseAiAwait: (jobId: string) => invokeIpc('prose:ai-await', jobId),
  proseAiCancel: (jobId: string) => invokeIpc('prose:ai-cancel', jobId),
  onProseConfigChanged: (callback: (state: ProseState, tag?: SpaceTag) => void): (() => void) =>
    onIpc('prose:config-changed', callback)
}
