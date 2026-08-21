// PROJECT-SCOPED, but already handled: this is a deprecated alias of the markdown
// store, which registers its own `onProjectClose` teardown (clears open docs on
// switch). No separate lifecycle registration belongs here.
/** @deprecated Use useMarkdownStore from './markdown' */
export { useMarkdownStore as useSpecStore } from './markdown'
