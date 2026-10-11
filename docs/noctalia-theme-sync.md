# Noctalia theme sync (Linux)

In **Settings → Appearance → Color Source**, select **Noctalia**, then choose
**Set up Noctalia**. Setup detects the configuration format; if both versions
are installed, choose **Quickshell v4** or **Noctalia v5+** explicitly.

- **Quickshell v4:** enable **User templates** in Noctalia's **Settings → Color
  Scheme → Templates**, then change the color scheme to generate the palette.
- **Noctalia v5+:** reload Noctalia's configuration and apply a color scheme.

The status changes from **Waiting for Noctalia** to **Synced with Noctalia** when
the palette is available. Subsequent palette changes apply live to Kleron's
interface, editor/preview surfaces, native window background, and terminal
background. Main and popout windows receive the same updates.

Both light and dark variants are exported. Kleron's **Color Mode** selects the
variant; **System** follows the operating system's light/dark signal. Sync does
not independently track Noctalia's mode toggle. Syntax highlighting and terminal
ANSI presets remain separate choices. Success, warning, and info colors retain
their existing semantic palettes.

Noctalia's imported colors take precedence over matching theme overrides and
dark-surface refinements. Fonts, sizing, shape, motion, and other overrides still
apply. Choosing **Kleron** again restores the saved theme and overrides.

## Configuration

Setup installs `templates/kleron.json` under Noctalia's configuration directory.
For v4, it appends `[templates.kleron]` to `user-templates.toml`. For v5, it creates
`kleron.toml` with `[theme.templates.user.kleron]`.

The configuration directory respects `XDG_CONFIG_HOME`, with
`NOCTALIA_CONFIG_DIR` taking precedence for v4 and `NOCTALIA_CONFIG_HOME` for v5.
The v5 conflict check also respects `NOCTALIA_STATE_HOME` / `XDG_STATE_HOME` for
the GUI-managed `settings.toml` overlay.

The template exports to `$XDG_STATE_HOME/kleron/noctalia-palette.json`
(default `~/.local/state/kleron/`). Development and packaged builds share this
path, so either one can run setup and both stay in sync.

Setup preserves other template entries and comments, and can be repeated. A
`kleron` entry that points at Kleron's template but exports elsewhere (from an
older Kleron) is repointed to the shared path. Setup refuses to replace a
customized template, a `kleron` entry Kleron did not create, a disabled entry,
or a v5 Kleron entry declared in another configuration file. Resolve the reported
conflict before retrying. No shell commands or hooks are installed or executed.

## Recovery and removal

Incomplete or invalid palette writes retain the last valid palette for the
current session. If none has loaded, Kleron shows its saved theme. Regenerate the
palette in Noctalia and use **Retry sync** if needed.

Switching Color Source to **Kleron** stops watching the file. To remove the export
entirely, also remove the `kleron` template entry from Noctalia's configuration
and delete its template file. Disabling sync does not edit Noctalia's files.

The command palette includes **Settings: Noctalia Theme Sync** on Linux. Assign
an optional shortcut to **Appearance: Noctalia Settings** in Keyboard Shortcuts.

## Implementation references

- [Quickshell v4 user templates](https://docs.noctalia.dev/noctalia-shell-legacy/theming/user-templates/)
- [Noctalia v5 app theming](https://docs.noctalia.dev/noctalia/theming/app-theming/)
- [Noctalia v5 template reference](https://docs.noctalia.dev/noctalia/theming/templates/)

The exported template has been rendered with Noctalia's v4.7.7 Python template
engine and its output validated by Kleron's palette parser. Automated tests also
cover installation conflicts, token mapping, live file replacement, invalid
content, and disabling/re-enabling sync. A live desktop smoke test is still
needed for each supported shell version.
