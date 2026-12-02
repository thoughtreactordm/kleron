// shared/familiar/connectors.ts — the chat app as Settings sees it
// (spec-familiar-connectors §3.5, §5): the pairing code and the connection.

/** A `/pair` code waiting to be typed in the chat app (spec-familiar-connectors §3.5). */
export interface ConnectorPairCode {
  code: string
  expiresAt: number
}

/** Settings → Familiar → Chat app: the connection, the bot and the pairing (spec-familiar-connectors §5). */
export interface FamiliarConnectorStatus {
  provider: 'discord' | 'telegram'
  state: 'off' | 'connecting' | 'connected' | 'error'
  /** Why it's in `error`. */
  message?: string
  /** The bot the saved token belongs to; null without a token, or when it was refused. */
  bot: { name: string; inviteUrl: string } | null
  /** Why the token couldn't be checked. */
  tokenError?: string
  paired: { guildId?: string; channelId: string; pairedAt: number } | null
  pending: ConnectorPairCode | null
}
