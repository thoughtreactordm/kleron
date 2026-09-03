/**
 * Shared UTabs styling for in-panel sub-tabs (Editor / Terminal / Wiki / Markdown).
 *
 * Reproduces the Wiki "folder tab" look — rounded top, themed active background
 * that connects to the content below, and a hidden sliding underline — so every
 * in-panel tab strip reads the same. Pair with `variant="link"`, `color="neutral"`,
 * `size="xs"`. Per-panel `:ui` overrides can be merged on top (e.g. an extra
 * `content` class) since Vue shallow-merges object props at the call site.
 *
 * The close button is rendered per-panel in the `#trailing` slot and is always
 * visible by design (fixes the Wiki strip's old hide-on-unfocused behaviour).
 */
export const PANEL_TABS_UI = {
  root: "items-stretch",
  // `border-default` only colours the bottom border the link variant already draws.
  list: "p-0 shrink-0 gap-0.5 px-1 pt-1 border-default",
  // Hide the sliding underline; the active trigger's background is the indicator.
  indicator: "hidden",
  trigger: [
    "max-w-48 rounded-t-md rounded-b-none border border-transparent",
    "data-[state=active]:bg-default data-[state=active]:border-default data-[state=active]:border-b-transparent",
  ].join(" "),
  content: "flex-1 min-h-0 relative",
};
