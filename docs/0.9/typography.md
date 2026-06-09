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
| Micro label | `type-micro` | 11px, medium | Badges and space-constrained metadata |
| Display value | `type-display` | 24px, bold | Statistics and prominent values |

Markdown, editor, code-preview, terminal, Dockview, and brand typography are independent systems.
They should not be used as precedents for application chrome.

Do not add arbitrary `text-[Npx]` utilities or recreate a role with Tailwind size and weight
utilities. Run `npm run audit:typography` when changing UI typography.
