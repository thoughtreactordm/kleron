// ---------------------------------------------------------------------------
// Shared Settings Schema — backward-compatible barrel
// ---------------------------------------------------------------------------
// Split into sibling files for maintainability; this barrel preserves the
// historical `@shared/settings/schema` import surface (types, defaults, metadata).
// ---------------------------------------------------------------------------

export * from './types'
export { SETTINGS_DEFAULTS } from './defaults'
export { SETTINGS_METADATA } from './metadata'
