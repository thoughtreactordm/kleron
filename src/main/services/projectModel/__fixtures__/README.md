# Project-model fixtures

Two sample projects for the `ProjectModelService` tests (WS3-15 onward). The rules they exercise are locked in the `spec-widget-sdk-inspectors` wiki doc, §7.

- `web-app/`: `json-file` (`category`), `json-dir` (`product`, with an external `$ref`, a `oneOf` and formats) and `sqlite` (`order`). Tests build `dev.db` from `dev.sql` into a temp dir; `dev.db` is gitignored.
- `story-vault/`: front-matter `character`, `place` and `event`. `story/places/coast/saltmarsh.md` checks that ids are basenames under `**`. The event files mix quoted and unquoted dates, and the characters mix flow and block lists.

Every record validates against its schema, and every relation resolves. Prettier skips this folder (`.prettierignore`) so the YAML and JSON styles stay as written.
