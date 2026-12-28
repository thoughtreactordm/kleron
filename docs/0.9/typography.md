# Application Typography

Application UI typography uses semantic classes defined in `src/renderer/src/assets/main.css`.
Use the role that describes the text instead of assembling a new size and weight combination.

| Role | Class | Treatment | Use |
| --- | --- | --- | --- |
| Page title | `type-page-title` | 18px, semibold | Settings pages and primary views |
| Panel title | `type-panel-title` | 14px, semibold | Panel, sidebar, and modal headers |
| Section label | `type-section-label` | 12px, semibold, uppercase, widest tracking | Groups within a panel or page |
| Item title | `type-item-title` | 14px, medium | Rows, cards, form labels, and emphasized controls |
| Supporting text | `type-supporting` | 12px, normal | Descriptions and secondary metadata |
| Micro label | `type-micro` | 11px, medium | Rare space-constrained metadata (keyboard hints, compact footnotes) — not badges, workspace/workstream labels, or short codes |
| Display value | `type-display` | 24px, bold | Statistics and prominent values |

## Badges

`UBadge` `xs` and `sm` sizes are floored to `--type-size-micro` (`11px`, scaling with `--kleron-type-base-size`) in `scripts/nuxtUiOptions.ts` instead of Nuxt UI's built-in 8px/10px defaults, keeping badges compact beside 12px/14px UI copy while staying readable in proportional sans. `md` remains `text-xs` (`12px`). Do not shrink badge text with `type-micro` or arbitrary sizes.

## Monospace (`font-mono`)

Reserve `font-mono` for genuine technical strings where fixed-width alignment or literal syntax matters:

- **Use `font-mono` for:** git branches and worktrees, commit SHAs, code/diffs/selectors/HTML/TeX, shell commands and flags, file paths and line references, JSON/logs/stack traces, environment variable names, and config keys/CSS tokens.
- **Do not use `font-mono` for:** workspace, space, or workstream labels; short codes (card IDs like `WS43-1`, ticket keys like `PROJ-123`); model names; status/attribution/filter badges; counts, percentages, versions, or timers (use `tabular-nums` in the body font instead); or prose/captions.
- **Never pair `type-micro` with `font-mono`:** monospace text stays at `text-xs` (`12px`) or larger.

Markdown, editor, code-preview, terminal, Dockview, and brand typography are independent systems.
They should not be used as precedents for application chrome.

Do not add arbitrary `text-[Npx]` utilities or recreate a role with Tailwind size and weight
utilities. Run `npm run audit:typography` when changing UI typography.
