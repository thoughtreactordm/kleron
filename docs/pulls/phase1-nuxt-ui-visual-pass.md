# Phase 1 — Nuxt UI Visual Pass

**Branch:** `nuxt-ui-visual-pass` → `main`

## Summary

Replace ad-hoc raw HTML elements and custom-styled buttons across four components with their proper Nuxt UI equivalents. No behavioral changes — this is purely a cosmetic/consistency pass to align with the component library.

## Chunks

### 1. SpecToolbar — `USeparator`

- Replaced a raw `<div class="...border...">` divider with `<USeparator orientation="vertical" />`.

### 2. Welcome — `UCard`

- Wrapped the action buttons group and the recent-projects section in `<UCard>` components for consistent surface elevation and padding.

### 3. TerminalPanel — `UTabs`

- Replaced the hand-rolled tab strip (manual `<button>` loop, border-b active indicator, inline close/add controls) with `<UTabs>`.
- The `add_tab` sentinel item in the tab list triggers `handleNewTerminal()` via `onTabSelect`.
- Exit-code badges rendered via the `#trailing` slot using `<UBadge>`.
- Close-panel button moved to `#list-trailing` slot.
- `unmount-on-hide="false"` preserves live terminal processes across tab switches.

### 4. Settings — `UNavigationMenu`

- Replaced the manual `<nav>` + `<button>` loop (with inline `:class` active state) with `<UNavigationMenu orientation="vertical" variant="pill" color="neutral">`.
- Active state and `onSelect` handler wired through the `navItems` computed array.

## Test Plan

- [ ] Terminal tabs: create, switch, close tabs; verify `+` tab opens new terminal; verify exit badge shows on dead tabs; verify close-panel `×` works
- [ ] Settings nav: clicking each section changes the content area; active section is visually highlighted
- [ ] SpecToolbar divider renders correctly in light and dark themes
- [ ] Welcome cards render correctly on first launch and with recent projects populated
