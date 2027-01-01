/** What a warning in the chat offers to do about its cause. */
export interface WarningAction {
  kind: 'trust-muse-folder'
  folder: string
}

export type MuseTrustReply = { ok: true; folder: string } | { ok: false; error: string }
