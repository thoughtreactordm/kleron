<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Header -->
    <div class="flex items-center justify-between border-b border-default px-4 py-2 shrink-0">
      <p class="text-sm font-medium">Settings</p>
      <div class="flex items-center gap-1">
        <UButton
          icon="i-lucide-file-json"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Edit as JSON"
          @click="openSettingsJson()"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Close"
          @click="layoutStore.togglePanel('settings')"
        />
      </div>
    </div>

    <!-- Sidebar + content -->
    <div class="flex flex-1 min-h-0">
      <!-- Sidebar nav -->
      <div class="w-56 border-r border-default shrink-0 p-3">
        <UNavigationMenu
          :items="navItems"
          orientation="vertical"
          color="neutral"
          variant="pill"
          class="w-full"
        />
      </div>

      <!-- Content area -->
      <div class="flex-1 p-8 overflow-auto">
        <h2 class="text-lg font-semibold mb-1">{{ currentSection?.label }}</h2>
        <p class="text-sm text-muted mb-6">{{ currentSection?.description }}</p>

        <!-- Startup section -->
        <div
          v-if="activeSection === 'startup'"
          class="space-y-6"
        >
          <UFormField
            label="Reopen last project on startup"
            :description="reopenDescription"
          >
            <USwitch v-model="reopenLastProject" />
          </UFormField>
          <UFormField
            label="Open Timeline on project open"
            :description="openTimelineDescription"
          >
            <USwitch v-model="openTimeline" />
          </UFormField>
        </div>

        <!-- General section -->
        <div
          v-else-if="activeSection === 'general'"
          class="space-y-6"
        >
          <UFormField
            label="Skip delete confirmation"
            description="When enabled, files are deleted immediately without a confirmation dialog."
          >
            <USwitch v-model="skipDeleteConfirm" />
          </UFormField>

          <UFormField
            label="Confirm before checkout"
            description="Show a warning before switching branches when the working directory has uncommitted changes."
          >
            <USwitch v-model="confirmBeforeCheckout" />
          </UFormField>
        </div>

        <!-- Editor section -->
        <div
          v-else-if="activeSection === 'editor'"
          class="space-y-8"
        >
          <!-- Font -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Font</p>
            <div class="space-y-4">
              <UFormField
                label="Font Family"
                description="Font stack used in the code editor."
              >
                <UInput
                  v-model="fontFamily"
                  class="w-full font-mono"
                />
              </UFormField>

              <UFormField
                label="Font Size"
                description="Editor font size in pixels (8–32)."
              >
                <UInput
                  v-model.number="fontSize"
                  type="number"
                  :min="8"
                  :max="32"
                  :step="1"
                  class="w-24"
                />
              </UFormField>

              <UFormField
                label="Font Ligatures"
                description="Enable ligatures for fonts that support them (e.g. Fira Code, JetBrains Mono)."
              >
                <USwitch v-model="fontLigatures" />
              </UFormField>

              <UFormField
                label="Color Theme"
                description="Monaco editor color theme."
              >
                <USelect
                  v-model="theme"
                  :items="MONACO_THEMES"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <!-- Display -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Display</p>
            <div class="space-y-4">
              <UFormField
                label="Minimap"
                description="Show the code minimap on the right side."
              >
                <USwitch v-model="minimap" />
              </UFormField>

              <UFormField
                label="Word Wrap"
                description="How long lines wrap in the editor."
              >
                <USelect
                  v-model="wordWrap"
                  :items="WORD_WRAP_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                label="Line Numbers"
                description="Line number display mode."
              >
                <USelect
                  v-model="lineNumbers"
                  :items="LINE_NUMBERS_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                label="Render Whitespace"
                description="When to render whitespace characters."
              >
                <USelect
                  v-model="renderWhitespace"
                  :items="RENDER_WHITESPACE_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                label="Smooth Scrolling"
                description="Animate scrolling in the editor."
              >
                <USwitch v-model="smoothScrolling" />
              </UFormField>

              <UFormField
                label="Sticky Scroll"
                description="Show sticky class/function scope headers while scrolling."
              >
                <USwitch v-model="stickyScroll" />
              </UFormField>
            </div>
          </div>

          <!-- Cursor -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Cursor</p>
            <div class="space-y-4">
              <UFormField
                label="Cursor Blinking"
                description="Cursor animation style."
              >
                <USelect
                  v-model="cursorBlinking"
                  :items="CURSOR_BLINKING_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                label="Cursor Style"
                description="Cursor shape."
              >
                <USelect
                  v-model="cursorStyle"
                  :items="CURSOR_STYLE_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <!-- Behavior -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Behavior</p>
            <div class="space-y-4">
              <UFormField
                label="Tab Size"
                description="Number of spaces per tab stop (1–8)."
              >
                <UInput
                  v-model.number="tabSize"
                  type="number"
                  :min="1"
                  :max="8"
                  :step="1"
                  class="w-24"
                />
              </UFormField>

              <UFormField
                label="Insert Spaces"
                description="Insert spaces instead of a tab character when pressing Tab."
              >
                <USwitch v-model="insertSpaces" />
              </UFormField>

              <UFormField
                label="Bracket Pair Colorization"
                description="Colorize matching bracket pairs."
              >
                <USwitch v-model="bracketPairColorization" />
              </UFormField>

              <UFormField
                label="Indentation Guides"
                description="Show indentation guide lines."
              >
                <USwitch v-model="guidesIndentation" />
              </UFormField>

              <UFormField
                label="Bracket Pair Guides"
                description="Show bracket pair guide lines."
              >
                <USwitch v-model="guidesBracketPairs" />
              </UFormField>

              <UFormField
                label="Code Folding"
                description="Enable code folding in the gutter."
              >
                <USwitch v-model="folding" />
              </UFormField>

              <UFormField
                label="Linked Editing"
                description="Edit matching HTML/XML tags simultaneously."
              >
                <USwitch v-model="linkedEditing" />
              </UFormField>
            </div>
          </div>

          <!-- Formatting -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
              Formatting
            </p>
            <div class="space-y-4">
              <UFormField
                label="Formatter"
                description="Code formatter engine. Prettier is stable and widely used. Biome is faster with better Vue SFC support (experimental)."
              >
                <USelect
                  v-model="formatter"
                  :items="FORMATTER_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <!-- Auto-save -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Auto-save</p>
            <div class="space-y-4">
              <UFormField
                label="Format on Save"
                description="Auto-format the file on save (requires a language formatter)."
              >
                <USwitch v-model="formatOnSave" />
              </UFormField>

              <UFormField
                label="Format on Paste"
                description="Auto-format content when pasting into the editor."
              >
                <USwitch v-model="formatOnPaste" />
              </UFormField>

              <UFormField
                label="Auto Save"
                description="When to automatically save dirty files."
              >
                <USelect
                  v-model="autoSave"
                  :items="AUTO_SAVE_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                v-if="autoSave === 'afterDelay'"
                label="Auto Save Delay"
                description="Delay in milliseconds before auto-save triggers (100–60000)."
              >
                <UInput
                  v-model.number="autoSaveDelay"
                  type="number"
                  :min="100"
                  :max="60000"
                  :step="100"
                  class="w-32"
                />
              </UFormField>
            </div>
          </div>

          <!-- External Editor -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
              External Editor
            </p>
            <div class="space-y-4">
              <UFormField
                label="Editor Command"
                description="Command used to open files (e.g. code, cursor, subl, zed). Leave blank to use the system default."
              >
                <UInput
                  v-model="externalCommand"
                  placeholder="e.g. code, cursor, subl, zed"
                  class="w-full font-mono"
                />
              </UFormField>

              <UFormField
                label="Editor Arguments"
                description="Argument template for opening at a specific line. Use {file} for the path and {line} for the line number."
              >
                <UInput
                  v-model="externalArgs"
                  placeholder="-g {file}:{line}"
                  class="w-full font-mono"
                />
              </UFormField>
            </div>
          </div>
        </div>

        <!-- Terminal section -->
        <div
          v-else-if="activeSection === 'terminal'"
          class="space-y-8"
        >
          <!-- Layout -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Layout</p>
            <div class="space-y-4">
              <UFormField
                label="Panel Layout"
                description="How the terminal panel is positioned relative to the Explorer and Timeline side panels."
              >
                <USelect
                  v-model="termPanelLayout"
                  :items="TERMINAL_PANEL_LAYOUT_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <!-- Font -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Font</p>
            <div class="space-y-4">
              <UFormField
                label="Font Family"
                description="Font stack used in the terminal (separate from the editor)."
              >
                <UInput
                  v-model="termFontFamily"
                  class="w-full font-mono"
                />
              </UFormField>

              <UFormField
                label="Font Size"
                description="Terminal font size in pixels (8–24)."
              >
                <UInput
                  v-model.number="termFontSize"
                  type="number"
                  :min="8"
                  :max="24"
                  :step="1"
                  class="w-24"
                />
              </UFormField>
            </div>
          </div>

          <!-- Cursor -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Cursor</p>
            <div class="space-y-4">
              <UFormField
                label="Cursor Blink"
                description="Blink the terminal cursor."
              >
                <USwitch v-model="termCursorBlink" />
              </UFormField>

              <UFormField
                label="Cursor Style"
                description="Terminal cursor shape."
              >
                <USelect
                  v-model="termCursorStyle"
                  :items="TERMINAL_CURSOR_STYLE_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <!-- Behavior -->
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Behavior</p>
            <div class="space-y-4">
              <UFormField
                label="Default Shell"
                description="Shell used when opening new terminals. Auto detects the platform default."
              >
                <USelect
                  v-model="termDefaultShell"
                  :items="TERMINAL_SHELL_ITEMS"
                  value-key="value"
                  class="w-48"
                />
              </UFormField>

              <UFormField
                label="Scrollback"
                description="Maximum number of lines retained in the terminal scrollback buffer (100–100000)."
              >
                <UInput
                  v-model.number="termScrollback"
                  type="number"
                  :min="100"
                  :max="100000"
                  :step="100"
                  class="w-32"
                />
              </UFormField>

              <UFormField
                label="Copy on Select"
                description="Automatically copy selected text to the clipboard."
              >
                <USwitch v-model="termCopyOnSelect" />
              </UFormField>

              <UFormField
                label="Right-click Paste"
                description="Paste from clipboard on right-click in the terminal."
              >
                <USwitch v-model="termRightClickPaste" />
              </UFormField>

              <UFormField
                label="Terminal Padding"
                description="Padding in pixels around the terminal content (0–32)."
              >
                <UInput
                  v-model.number="termPadding"
                  type="number"
                  :min="0"
                  :max="32"
                  :step="4"
                  class="w-24"
                />
              </UFormField>
            </div>
          </div>
        </div>

        <!-- Appearance section -->
        <div
          v-else-if="activeSection === 'appearance'"
          class="space-y-6"
        >
          <UFormField
            label="UI Font"
            description="Override the default UI font (Nunito Sans) with a system font. Leave blank for the default."
          >
            <UInput
              v-model="uiFont"
              placeholder="e.g. Inter, Segoe UI"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Visual Style"
            description="App-wide surface dressing layered on top of the selected colors."
          >
            <USelect
              v-model="visualStyle"
              :items="VISUAL_STYLE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <div>
            <p class="text-sm font-medium text-default mb-2">Primary Color</p>
            <p class="text-xs text-muted mb-2">
              Accent color for buttons, active states, and links.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in PRIMARY_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  PRIMARY_SWATCH_CLASSES[c],
                  primaryColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="primaryColor = c"
              >
                <UIcon
                  v-if="primaryColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
            <p
              v-if="primaryMatchesNeutral"
              class="text-xs text-warning mt-2"
            >
              Primary color matches your neutral color — accents may be hard to distinguish.
            </p>
          </div>

          <div>
            <p class="text-sm font-medium text-default mb-2">Secondary Color</p>
            <p class="text-xs text-muted mb-2">
              Alternative accent for secondary actions and badges.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in PRIMARY_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  PRIMARY_SWATCH_CLASSES[c],
                  secondaryColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="secondaryColor = c"
              >
                <UIcon
                  v-if="secondaryColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
            <p
              v-if="secondaryMatchesNeutral"
              class="text-xs text-warning mt-2"
            >
              Secondary color matches your neutral color — accents may be hard to distinguish.
            </p>
          </div>

          <div>
            <p class="text-sm font-medium text-default mb-2">Neutral Color</p>
            <p class="text-xs text-muted mb-2">Base color for backgrounds, text, and borders.</p>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="c in NEUTRAL_COLORS"
                :key="c"
                type="button"
                :class="[
                  'size-8 rounded-md ring-2 transition-colors',
                  NEUTRAL_SWATCH_CLASSES[c],
                  neutralColor === c
                    ? 'ring-primary ring-offset-2 ring-offset-default'
                    : 'ring-transparent hover:ring-default'
                ]"
                :title="c"
                @click="neutralColor = c"
              >
                <UIcon
                  v-if="neutralColor === c"
                  name="i-lucide-check"
                  class="size-4 text-white drop-shadow-md mx-auto block"
                />
              </button>
            </div>
          </div>

          <UFormField
            label="OLED Mode"
            :description="
              dimMode
                ? 'OLED Mode is disabled while Dim Mode is active.'
                : 'Use true-black backgrounds for OLED displays. Deepens backgrounds while preserving your selected theme colors.'
            "
          >
            <USwitch
              v-model="oledMode"
              :disabled="dimMode"
            />
          </UFormField>

          <UFormField
            label="Dim Mode"
            description="Deepen all neutral backgrounds one shade. Preserves theme colors but renders them at darker values. Overrides OLED Mode while active."
          >
            <USwitch v-model="dimMode" />
          </UFormField>

          <UFormField
            label="Match UI"
            description="Auto-derive Monaco editor colors from the active UI palette. When off, uses the Editor color theme."
          >
            <USwitch v-model="editorMatchUI" />
          </UFormField>

          <UFormField
            label="Terminal ANSI Palette"
            description="Curated 16-color palette for terminal output."
          >
            <USelect
              v-model="terminalAnsiPalette"
              :items="ANSI_PALETTE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            label="UI Scale"
            description="Zoom level for the interface."
          >
            <USelect
              v-model="uiScale"
              :items="UI_SCALE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            label="UI Font Size"
            description="Scale multiplier for all text sizes in the interface."
          >
            <USelect
              v-model="uiFontScale"
              :items="UI_FONT_SCALE_ITEMS"
              value-key="value"
              class="w-48"
            />
          </UFormField>

          <UFormField
            label="UI Radius"
            :description="`Base border radius: ${uiRadius} rem`"
          >
            <USlider
              v-model="uiRadius"
              :min="0"
              :max="1"
              :step="0.125"
              tooltip
            />
          </UFormField>
        </div>

        <!-- Keyboard Shortcuts section -->
        <div v-else-if="activeSection === 'shortcuts'">
          <KeyboardShortcutsSettings />
        </div>

        <!-- Layout section -->
        <div
          v-else-if="activeSection === 'layout'"
          class="space-y-6"
        >
          <UFormField
            label="Default Preset"
            description="The panel layout applied when opening the app or switching projects."
          >
            <USelect
              v-model="layoutActivePreset"
              :items="LAYOUT_PRESET_ITEMS"
              value-key="value"
              class="w-40"
            />
          </UFormField>

          <UFormField
            label="Remember per Project"
            description="When enabled, the active layout preset is saved and restored separately for each project."
          >
            <USwitch v-model="layoutRememberPerProject" />
          </UFormField>
        </div>

        <!-- Builder section -->
        <div
          v-else-if="activeSection === 'builder'"
          class="space-y-6"
        >
          <UFormField
            label="Max Concurrent Previews"
            description="Maximum number of live preview sessions. Opening more will transparently sleep the least-recently-active session."
          >
            <UInput
              v-model.number="maxConcurrentPreviews"
              type="number"
              :min="1"
              :max="10"
              class="w-32"
            />
          </UFormField>

          <USeparator class="my-4" />

          <UFormField
            label="Insights Retention Cap"
            description="Maximum events kept in the insights feed. Older events are evicted first (FIFO)."
          >
            <UInput
              v-model.number="insightsRetentionCap"
              type="number"
              :min="100"
              :max="10000"
              :step="100"
              class="w-32"
            />
          </UFormField>

          <UFormField
            label="Default Severity Floor"
            description="Default minimum severity shown in the insights feed."
          >
            <USelect
              v-model="insightsDefaultSeverityFloor"
              :items="severityFloorItems"
              value-key="value"
              class="w-40"
            />
          </UFormField>

          <UFormField
            label="A11y Auto-Rescan on HMR"
            description="Automatically re-run the axe-core accessibility scan after HMR settles."
          >
            <USwitch v-model="insightsA11yAutoRescanOnHmr" />
          </UFormField>
        </div>

        <!-- Preview section -->
        <div
          v-else-if="activeSection === 'preview'"
          class="space-y-8"
        >
          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
              Active Configuration
            </p>
            <div class="space-y-4">
              <UFormField
                label="Active Config"
                description="Select which build configuration to use in the Preview panel"
              >
                <USelect
                  v-model="previewActiveConfig"
                  :items="previewConfigs.map((c) => c.name)"
                  class="w-48"
                />
              </UFormField>
            </div>
          </div>

          <div>
            <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
              Inspection
            </p>
            <div class="space-y-4">
              <UFormField
                label="Capture Screenshots"
                description="Automatically capture an element screenshot when picking in the preview. Can also be toggled from the preview toolbar."
              >
                <USwitch v-model="previewCaptureScreenshots" />
              </UFormField>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-4">
              <p class="text-xs font-semibold uppercase tracking-widest text-muted">
                Build Configurations
              </p>
              <UButton
                size="xs"
                variant="soft"
                icon="i-lucide-plus"
                @click="addPreviewConfig"
                >Add Config</UButton
              >
            </div>
            <div class="space-y-6">
              <div
                v-for="(config, idx) in previewConfigs"
                :key="idx"
                class="rounded-lg border border-default p-4 space-y-3"
              >
                <div class="flex items-center justify-between">
                  <UFormField
                    label="Name"
                    class="flex-1 mr-3"
                  >
                    <UInput
                      :model-value="config.name"
                      class="w-full"
                      @update:model-value="updatePreviewConfig(idx, 'name', $event)"
                    />
                  </UFormField>
                  <UButton
                    v-if="previewConfigs.length > 1"
                    size="xs"
                    color="error"
                    variant="ghost"
                    icon="i-lucide-x"
                    @click="removePreviewConfig(idx)"
                  />
                </div>
                <UFormField
                  label="Command"
                  description="Shell command to run (e.g. npm run dev, npm run storybook)"
                >
                  <UInput
                    :model-value="config.command"
                    class="w-full font-mono"
                    @update:model-value="updatePreviewConfig(idx, 'command', $event)"
                  />
                </UFormField>
                <UFormField
                  label="Working Directory"
                  description="Optional cwd override (for monorepos)"
                >
                  <UInput
                    :model-value="config.cwd || ''"
                    class="w-full font-mono"
                    placeholder="(project root)"
                    @update:model-value="updatePreviewConfig(idx, 'cwd', $event || undefined)"
                  />
                </UFormField>
              </div>
            </div>
          </div>
        </div>

        <!-- Chat section -->
        <div
          v-else-if="activeSection === 'chat'"
          class="space-y-6"
        >
          <UFormField
            label="Default Chat Model"
            description="The agent pre-selected when opening a new chat session."
          >
            <USelect
              v-model="chatDefaultModel"
              :items="chatModelItems"
              value-key="value"
              class="w-64"
            />
          </UFormField>
          <UFormField
            label="GIPHY API Key"
            description="Required for the gag GIF picker in chat. GIPHY search will stay disabled until this is set."
          >
            <UInput
              v-model="chatGiphyApiKey"
              type="password"
              placeholder="Enter your GIPHY API key"
              class="w-full max-w-xl font-mono"
            />
          </UFormField>
        </div>

        <!-- AI / Local Models section -->
        <div
          v-else-if="activeSection === 'ai'"
          class="space-y-4"
        >
          <UCard>
            <div class="space-y-4">
              <div>
                <label class="block text-sm font-medium mb-1">Ollama Base URL</label>
                <UInput
                  :model-value="settingsStore.get('ollama.baseUrl') as string"
                  size="sm"
                  type="url"
                  placeholder="http://localhost:11434"
                  @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
                />
                <p class="text-xs text-muted mt-1">Default: http://localhost:11434</p>
              </div>
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="block text-sm font-medium">Default Model</label>
                  <UButton
                    icon="i-lucide-refresh-cw"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    :loading="ollamaModelsLoading"
                    @click="fetchOllamaModels"
                  />
                </div>
                <USelectMenu
                  :model-value="settingsStore.get('ollama.model') as string"
                  :items="ollamaModelItems"
                  value-key="value"
                  size="sm"
                  placeholder="e.g. llama3.2, mistral"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="settingsStore.set('ollama.model', $event)"
                />
                <p
                  v-if="ollamaModelsError"
                  class="text-xs text-error mt-1"
                >
                  Could not reach Ollama — check the base URL above.
                </p>
                <p
                  v-else-if="!ollamaModelsLoading && ollamaModels.length === 0"
                  class="text-xs text-muted mt-1"
                >
                  No models found. Make sure Ollama is running.
                </p>
              </div>
              <USeparator />
              <p class="text-xs font-medium uppercase tracking-widest text-muted">
                Per-Feature Model Overrides
              </p>
              <div>
                <label class="block text-sm font-medium mb-1">Insights Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.insights ?? ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('insights', $event as string)"
                />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">Tab Naming Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.tabNaming ?? ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('tabNaming', $event as string)"
                />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">Commit Draft Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.commitDraft ??
                    ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('commitDraft', $event as string)"
                />
              </div>
            </div>
          </UCard>
        </div>

        <!-- Pi Agent section -->
        <div
          v-else-if="activeSection === 'pi'"
          class="space-y-4"
        >
          <p class="text-sm text-muted">
            Pi is a unified coding agent harness that normalizes tool use across multiple model
            providers. Models listed here appear in the Chat model picker under the Pi brand. Use
            <code class="text-xs bg-elevated px-1 py-0.5 rounded">provider/model-id</code> format
            (e.g.
            <code class="text-xs bg-elevated px-1 py-0.5 rounded">anthropic/claude-opus-4-7</code>).
          </p>
          <UCard>
            <div class="space-y-3">
              <div
                v-for="(model, idx) in piModels"
                :key="idx"
                class="flex items-center gap-2"
              >
                <USwitch
                  :model-value="model.enabled"
                  size="sm"
                  @update:model-value="updatePiModel(idx, 'enabled', $event)"
                />
                <UInput
                  :model-value="model.id"
                  size="sm"
                  class="flex-1 font-mono"
                  placeholder="provider/model-id"
                  @update:model-value="updatePiModel(idx, 'id', $event)"
                />
                <UInput
                  :model-value="model.label"
                  size="sm"
                  class="w-48"
                  placeholder="Display name"
                  @update:model-value="updatePiModel(idx, 'label', $event)"
                />
                <UButton
                  icon="i-lucide-trash-2"
                  size="xs"
                  variant="ghost"
                  color="error"
                  @click="removePiModel(idx)"
                />
              </div>
              <div class="flex items-center gap-2 pt-2">
                <UButton
                  icon="i-lucide-plus"
                  size="xs"
                  variant="soft"
                  label="Add model"
                  @click="addPiModel"
                />
                <UButton
                  icon="i-lucide-refresh-cw"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  label="Query Pi"
                  :loading="piModelsLoading"
                  @click="fetchPiModels"
                />
              </div>
              <p
                v-if="piModelsError"
                class="text-xs text-error"
              >
                Could not query Pi — make sure it is installed and on PATH.
              </p>
            </div>
          </UCard>
        </div>

        <!-- Wellbeing section -->
        <div
          v-else-if="activeSection === 'wellbeing'"
          class="space-y-8"
        >
          <!-- Master toggle -->
          <UFormField
            label="Enable Wellbeing"
            description="Enable all wellbeing features — reminders, alerts, and timers. Everything below requires this to be on."
          >
            <USwitch v-model="wbEnabled" />
          </UFormField>

          <UFormField
            label="Toast Position"
            description="Where wellbeing toasts appear on screen."
          >
            <USelect
              v-model="wbToastPosition"
              :items="TOAST_POSITION_ITEMS"
              value-key="value"
              class="w-48"
              :disabled="!wbEnabled"
            />
          </UFormField>

          <!-- Preset Timers -->
          <div :class="{ 'opacity-40 pointer-events-none': !wbEnabled }">
            <!-- Hydration -->
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
                Hydration Reminder
              </p>
              <div class="space-y-4">
                <UFormField
                  label="Enabled"
                  description="Periodic reminder to drink water."
                >
                  <USwitch v-model="wbHydrationEnabled" />
                </UFormField>
                <UFormField
                  label="Interval"
                  :description="`Remind every ${wbHydrationInterval} minutes (10–90)`"
                >
                  <USlider
                    v-model="wbHydrationInterval"
                    :min="10"
                    :max="90"
                    :step="5"
                  />
                </UFormField>
                <UFormField
                  label="Brutal Mode"
                  description="Soft-lock the app instead of showing a toast."
                >
                  <USwitch v-model="wbHydrationBrutal" />
                </UFormField>
              </div>
            </div>

            <USeparator class="my-6" />

            <!-- Posture -->
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
                Posture Check
              </p>
              <div class="space-y-4">
                <UFormField
                  label="Enabled"
                  description="Periodic reminder to straighten up and stretch."
                >
                  <USwitch v-model="wbPostureEnabled" />
                </UFormField>
                <UFormField
                  label="Interval"
                  :description="`Remind every ${wbPostureInterval} minutes (5–120)`"
                >
                  <USlider
                    v-model="wbPostureInterval"
                    :min="5"
                    :max="120"
                    :step="5"
                  />
                </UFormField>
                <UFormField
                  label="Brutal Mode"
                  description="Soft-lock the app instead of showing a toast."
                >
                  <USwitch v-model="wbPostureBrutal" />
                </UFormField>
              </div>
            </div>

            <USeparator class="my-6" />

            <!-- Get Up -->
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
                Get Up Timer
              </p>
              <div class="space-y-4">
                <UFormField
                  label="Enabled"
                  description="Permanent reminder to get up and move. Must be manually dismissed."
                >
                  <USwitch v-model="wbGetUpEnabled" />
                </UFormField>
                <UFormField
                  label="Interval"
                  :description="`Remind every ${wbGetUpInterval} minutes (15–240)`"
                >
                  <USlider
                    v-model="wbGetUpInterval"
                    :min="15"
                    :max="240"
                    :step="15"
                  />
                </UFormField>
                <UFormField
                  label="Brutal Mode"
                  description="Soft-lock the app instead of showing a toast."
                >
                  <USwitch v-model="wbGetUpBrutal" />
                </UFormField>
              </div>
            </div>

            <USeparator class="my-6" />

            <!-- Extreme Usage -->
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
                Extreme Usage Alert
              </p>
              <div class="space-y-4">
                <UFormField
                  label="Enabled"
                  description="Alert after cumulative hours of daily usage across sessions."
                >
                  <USwitch v-model="wbExtremeEnabled" />
                </UFormField>
                <UFormField
                  label="Max Hours"
                  :description="`Alert after ${wbExtremeMaxHours} hours (2–16)`"
                >
                  <USlider
                    v-model="wbExtremeMaxHours"
                    :min="2"
                    :max="16"
                    :step="1"
                  />
                </UFormField>
                <UFormField
                  label="Brutal Mode"
                  description="Soft-lock the app instead of showing a toast."
                >
                  <USwitch v-model="wbExtremeBrutal" />
                </UFormField>
              </div>
            </div>

            <USeparator class="my-6" />

            <!-- Dynamic Timers -->
            <div>
              <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
                Custom Timers
              </p>
              <p class="text-xs text-muted mb-4">
                Up to 5 custom timers with configurable names, messages, intervals, and alert
                colors.
              </p>

              <div class="space-y-3">
                <div
                  v-for="timer in dynamicTimerList"
                  :key="timer.id"
                  class="rounded-lg border border-default p-4 space-y-3"
                >
                  <div class="flex items-center justify-between">
                    <USwitch
                      :model-value="timer.enabled"
                      @update:model-value="updateDynamicTimer(timer.id, { enabled: $event })"
                    />
                    <UButton
                      icon="i-lucide-trash-2"
                      size="xs"
                      variant="ghost"
                      color="error"
                      @click="removeDynamicTimer(timer.id)"
                    />
                  </div>
                  <UFormField label="Name">
                    <UInput
                      :model-value="timer.name"
                      placeholder="Timer name"
                      class="w-full"
                      @update:model-value="updateDynamicTimer(timer.id, { name: $event as string })"
                    />
                  </UFormField>
                  <UFormField label="Message">
                    <UInput
                      :model-value="timer.message"
                      placeholder="Reminder message"
                      class="w-full"
                      @update:model-value="
                        updateDynamicTimer(timer.id, { message: $event as string })
                      "
                    />
                  </UFormField>
                  <UFormField
                    label="Interval"
                    :description="`Every ${timer.intervalMinutes} minutes (1–480)`"
                  >
                    <USlider
                      :model-value="timer.intervalMinutes"
                      :min="1"
                      :max="480"
                      :step="1"
                      @update:model-value="
                        updateDynamicTimer(timer.id, { intervalMinutes: $event as number })
                      "
                    />
                  </UFormField>
                  <UFormField label="Alert Color">
                    <USelect
                      :model-value="timer.color"
                      :items="ALERT_COLOR_ITEMS"
                      value-key="value"
                      class="w-40"
                      @update:model-value="updateDynamicTimer(timer.id, { color: $event })"
                    />
                  </UFormField>
                  <UFormField
                    label="Brutal Mode"
                    description="Soft-lock the app when this timer fires."
                  >
                    <USwitch
                      :model-value="timer.brutalMode"
                      @update:model-value="updateDynamicTimer(timer.id, { brutalMode: $event })"
                    />
                  </UFormField>
                </div>
              </div>

              <UButton
                v-if="dynamicTimerList.length < 5"
                icon="i-lucide-plus"
                label="Add Timer"
                variant="outline"
                color="neutral"
                class="mt-3"
                @click="addDynamicTimer"
              />
            </div>
          </div>
        </div>

        <!-- Widgets section -->
        <div
          v-else-if="activeSection === 'widgets'"
          class="space-y-6"
        >
          <div
            v-if="widgetStore.allWidgets.length === 0"
            class="rounded-lg border border-default p-6 text-sm text-muted text-center"
          >
            <UIcon
              name="i-lucide-blocks"
              class="size-6 mx-auto mb-2"
            />
            No widgets registered yet.
          </div>
          <template v-else>
            <!-- Built-in Widgets -->
            <div
              v-if="builtinWidgets.length > 0"
              class="space-y-3"
            >
              <div class="flex items-center gap-2 pb-1 border-b border-default">
                <UIcon
                  name="i-lucide-box"
                  class="size-4 text-muted"
                />
                <h4 class="text-xs font-semibold uppercase tracking-wide text-muted">Built-in</h4>
              </div>
              <div
                v-for="widget in builtinWidgets"
                :key="widget.manifest.id"
                class="flex items-center justify-between rounded-lg border border-default px-4 py-3"
              >
                <div class="flex items-center gap-3 min-w-0">
                  <UIcon
                    :name="widget.manifest.icon"
                    class="size-5 shrink-0 text-muted"
                  />
                  <div class="min-w-0">
                    <p class="text-sm font-medium truncate">{{ widget.manifest.name }}</p>
                    <p class="text-xs text-muted truncate">
                      by {{ widget.manifest.author }} ·
                      {{ widget.manifest.type === 'thin' ? 'Status' : 'Interactive' }}
                    </p>
                  </div>
                </div>
                <USwitch
                  :model-value="widgetStore.isWidgetEnabled(widget.manifest.id)"
                  @update:model-value="widgetStore.toggleWidget(widget.manifest.id, $event)"
                />
              </div>
            </div>

            <!-- Custom / External Widgets -->
            <div
              v-if="externalWidgets.length > 0"
              class="space-y-3"
            >
              <div class="flex items-center gap-2 pb-1 border-b border-primary/30">
                <UIcon
                  name="i-lucide-puzzle"
                  class="size-4 text-primary"
                />
                <h4 class="text-xs font-semibold uppercase tracking-wide text-primary">Custom</h4>
                <span class="ml-auto text-[10px] text-muted">~/.allurbase/widgets/</span>
              </div>
              <div
                v-for="widget in externalWidgets"
                :key="widget.manifest.id"
                class="flex items-center justify-between rounded-lg border border-primary/20 px-4 py-3"
              >
                <div class="flex items-center gap-3 min-w-0">
                  <UIcon
                    :name="widget.manifest.icon"
                    class="size-5 shrink-0 text-primary"
                  />
                  <div class="min-w-0">
                    <p class="text-sm font-medium truncate">{{ widget.manifest.name }}</p>
                    <p class="text-xs text-muted truncate">
                      by {{ widget.manifest.author }} ·
                      {{ widget.manifest.type === 'thin' ? 'Status' : 'Interactive' }}
                      <a
                        v-if="widget.manifest.url"
                        :href="widget.manifest.url"
                        class="text-primary hover:underline ml-1"
                        @click.prevent="openExternalUrl(widget.manifest.url!)"
                        >↗ Source</a
                      >
                    </p>
                  </div>
                </div>
                <USwitch
                  :model-value="widgetStore.isWidgetEnabled(widget.manifest.id)"
                  @update:model-value="widgetStore.toggleWidget(widget.manifest.id, $event)"
                />
              </div>
            </div>

            <div
              v-if="externalWidgets.length === 0"
              class="rounded-lg border border-dashed border-default p-4 text-xs text-muted text-center"
            >
              <UIcon
                name="i-lucide-puzzle"
                class="size-4 mx-auto mb-1"
              />
              No custom widgets installed. Drop widget folders into
              <code class="font-mono text-[11px] bg-elevated px-1 py-0.5 rounded"
                >~/.allurbase/widgets/</code
              >
              to add them.
            </div>
          </template>
        </div>

        <!-- Placeholder for other sections -->
        <div
          v-else
          class="rounded-lg border border-default p-6 text-sm text-muted text-center"
        >
          <UIcon
            name="i-lucide-construction"
            class="size-6 mx-auto mb-2"
          />
          {{ currentSection?.label }} settings coming in a future update.
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'
import { MONACO_THEMES } from '@renderer/monaco'
import type {
  AppearanceVisualStyle,
  TailwindColor,
  TailwindNeutral,
  SettingsSchema
} from '@shared/settings/schema'
import KeyboardShortcutsSettings from '@renderer/components/KeyboardShortcutsSettings.vue'
import { useOllama } from '@renderer/composables/useOllama'
import type { DynamicTimerConfig, AlertColor } from '@shared/wellbeing'
import { ALERT_COLORS, MAX_DYNAMIC_TIMERS } from '@shared/wellbeing'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { VISUAL_STYLE_ITEMS } from '@renderer/theme/appearanceDressings'
import type { TerminalShellId } from '@shared/terminalShell'
import { useWidgetStore } from '@renderer/stores/widgets'
import type { PreviewBuildConfig } from '@shared/previewConfig'

const layoutStore = useLayoutStore()

// Swatch Tailwind classes (full strings required for Tailwind purge)
const PRIMARY_SWATCH_CLASSES: Record<TailwindColor, string> = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  lime: 'bg-lime-500',
  green: 'bg-green-500',
  emerald: 'bg-emerald-500',
  teal: 'bg-teal-500',
  cyan: 'bg-cyan-500',
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  violet: 'bg-violet-500',
  purple: 'bg-purple-500',
  fuchsia: 'bg-fuchsia-500',
  pink: 'bg-pink-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
  gray: 'bg-gray-500',
  zinc: 'bg-zinc-500',
  neutral: 'bg-neutral-500',
  stone: 'bg-stone-500',
  mist: 'bg-mist-500',
  mauve: 'bg-mauve-500',
  taupe: 'bg-taupe-500',
  olive: 'bg-olive-500'
}

const NEUTRAL_SWATCH_CLASSES: Record<TailwindNeutral, string> = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  lime: 'bg-lime-500',
  green: 'bg-green-500',
  emerald: 'bg-emerald-500',
  teal: 'bg-teal-500',
  cyan: 'bg-cyan-500',
  sky: 'bg-sky-500',
  blue: 'bg-blue-500',
  indigo: 'bg-indigo-500',
  violet: 'bg-violet-500',
  purple: 'bg-purple-500',
  fuchsia: 'bg-fuchsia-500',
  pink: 'bg-pink-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
  gray: 'bg-gray-500',
  zinc: 'bg-zinc-500',
  neutral: 'bg-neutral-500',
  stone: 'bg-stone-500',
  mist: 'bg-mist-500',
  mauve: 'bg-mauve-500',
  taupe: 'bg-taupe-500',
  olive: 'bg-olive-500'
}

const PRIMARY_COLORS = Object.keys(PRIMARY_SWATCH_CLASSES) as TailwindColor[]
const NEUTRAL_COLORS = Object.keys(NEUTRAL_SWATCH_CLASSES) as TailwindNeutral[]

const ANSI_PALETTE_ITEMS = [
  { label: 'Default', value: 'default' },
  { label: 'Solarized', value: 'solarized' },
  { label: 'One Dark', value: 'oneDark' },
  { label: 'Dracula', value: 'dracula' }
]

const UI_SCALE_ITEMS = [
  { label: '80%', value: 0.8 },
  { label: '90%', value: 0.9 },
  { label: '100%', value: 1.0 },
  { label: '110%', value: 1.1 },
  { label: '120%', value: 1.2 }
]

const UI_FONT_SCALE_ITEMS = [
  { label: 'Default (1x)', value: 1 },
  { label: '1.1x', value: 1.1 },
  { label: '1.15x', value: 1.15 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '2x', value: 2 },
  { label: '3x', value: 3 },
  { label: '4x', value: 4 }
]

const WORD_WRAP_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
  { label: 'Bounded', value: 'bounded' }
]

const LINE_NUMBERS_ITEMS = [
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' },
  { label: 'Relative', value: 'relative' }
]

const RENDER_WHITESPACE_ITEMS = [
  { label: 'None', value: 'none' },
  { label: 'Boundary', value: 'boundary' },
  { label: 'All', value: 'all' }
]

const CURSOR_BLINKING_ITEMS = [
  { label: 'Blink', value: 'blink' },
  { label: 'Smooth', value: 'smooth' },
  { label: 'Phase', value: 'phase' },
  { label: 'Expand', value: 'expand' },
  { label: 'Solid', value: 'solid' }
]

const CURSOR_STYLE_ITEMS = [
  { label: 'Line', value: 'line' },
  { label: 'Block', value: 'block' },
  { label: 'Underline', value: 'underline' }
]

const AUTO_SAVE_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'After Delay', value: 'afterDelay' },
  { label: 'On Focus Change', value: 'onFocusChange' }
]

const FORMATTER_ITEMS = [
  { label: 'Prettier', value: 'prettier' },
  { label: 'Biome', value: 'biome' }
]

const TERMINAL_CURSOR_STYLE_ITEMS = [
  { label: 'Block', value: 'block' },
  { label: 'Underline', value: 'underline' },
  { label: 'Bar', value: 'bar' }
]

const TERMINAL_PANEL_LAYOUT_ITEMS = [
  { label: 'Full Bottom', value: 'full-bottom' },
  { label: 'Contain', value: 'contain' },
  { label: 'Push Explorer', value: 'push-explorer' },
  { label: 'Push Timeline', value: 'push-timeline' }
]

const settingsStore = useSettingsStore()
const terminalStore = useTerminalStore()
const widgetStore = useWidgetStore()
const builtinWidgets = computed(() => widgetStore.allWidgets.filter((w) => w.source === 'builtin'))
const externalWidgets = computed(() =>
  widgetStore.allWidgets.filter((w) => w.source === 'external')
)
function openExternalUrl(url: string): void {
  window.api.widgetsOpenExternal(url)
}

const { agents } = useAgentConfig()

const chatModelItems = computed(() => agents.value.map((a) => ({ label: a.label, value: a.id })))

const TERMINAL_SHELL_ITEMS = computed(() => {
  const discovered = terminalStore.shells.map((shell) => ({
    label: shell.default ? `${shell.label} (default)` : shell.label,
    value: shell.id
  }))
  return [{ label: 'Auto', value: 'auto' }, ...discovered]
})

onMounted(() => {
  void terminalStore.loadShells()
})

// ── Builder ──────────────────────────────────────────────────────────────��──
const maxConcurrentPreviews = computed({
  get: () => settingsStore.get('builder.maxConcurrentPreviews') as number,
  set: (v: number) => settingsStore.set('builder.maxConcurrentPreviews', v)
})

// ── Builder — Insights Strip ─────────────────────────────────────────────────
const insightsRetentionCap = computed({
  get: () => settingsStore.get('builder.insights.retentionCap') as number,
  set: (v: number) => settingsStore.set('builder.insights.retentionCap', v)
})

const insightsA11yAutoRescanOnHmr = computed({
  get: () => settingsStore.get('builder.insights.a11yAutoRescanOnHmr') as boolean,
  set: (v: boolean) => settingsStore.set('builder.insights.a11yAutoRescanOnHmr', v)
})

const insightsDefaultSeverityFloor = computed({
  get: () => settingsStore.get('builder.insights.defaultSeverityFloor') as string,
  set: (v: string) => settingsStore.set('builder.insights.defaultSeverityFloor', v)
})

const severityFloorItems = [
  { label: 'Info (show all)', value: 'info' },
  { label: 'Warnings & Errors', value: 'warn' },
  { label: 'Errors only', value: 'error' }
]

// ── Preview ───────────────────────────────────────────────────────────────────
const previewConfigs = computed({
  get: () => settingsStore.get('preview.configs') as PreviewBuildConfig[],
  set: (v: PreviewBuildConfig[]) => settingsStore.set('preview.configs', v)
})

const previewActiveConfig = computed({
  get: () => settingsStore.get('preview.activeConfig') as string,
  set: (v: string) => settingsStore.set('preview.activeConfig', v)
})

const previewCaptureScreenshots = computed({
  get: () => settingsStore.get('preview.captureScreenshots') as boolean,
  set: (v: boolean) => settingsStore.set('preview.captureScreenshots', v)
})

function addPreviewConfig(): void {
  const configs = [...previewConfigs.value]
  configs.push({ name: `Config ${configs.length + 1}`, command: '' })
  previewConfigs.value = configs
}

function removePreviewConfig(idx: number): void {
  const configs = [...previewConfigs.value]
  const removed = configs.splice(idx, 1)[0]
  previewConfigs.value = configs
  if (previewActiveConfig.value === removed.name && configs.length > 0) {
    previewActiveConfig.value = configs[0].name
  }
}

function updatePreviewConfig(
  idx: number,
  field: keyof PreviewBuildConfig,
  value: string | undefined
): void {
  const configs = [...previewConfigs.value]
  configs[idx] = { ...configs[idx], [field]: value }
  previewConfigs.value = configs
}

// ── Layout ────────────────────────────────────────────────────────────────────
const LAYOUT_PRESET_ITEMS = [
  { label: 'Planning', value: 'Planning' },
  { label: 'Building', value: 'Building' },
  { label: 'Debugging', value: 'Debugging' },
  { label: 'Review', value: 'Review' }
]

const layoutActivePreset = computed({
  get: () => settingsStore.get('layout.activePreset') as string,
  set: (v: string) => settingsStore.set('layout.activePreset', v)
})

const layoutRememberPerProject = computed({
  get: () => settingsStore.get('layout.rememberPerProject') as boolean,
  set: (v: boolean) => settingsStore.set('layout.rememberPerProject', v)
})

// ── Chat ─────────────────────────────────────────────────────────────────────
const chatDefaultModel = computed({
  get: () => settingsStore.get('chat.defaultModel') as string,
  set: (v: string) => settingsStore.set('chat.defaultModel', v)
})

// ── Startup ──────────────────────────────────────────────────────────────────
const chatGiphyApiKey = computed({
  get: () => settingsStore.get('chat.giphyApiKey') as string,
  set: (v: string) => settingsStore.set('chat.giphyApiKey', v)
})

const reopenLastProject = computed({
  get: () => settingsStore.get('startup.reopenLastProject'),
  set: (v: boolean) => settingsStore.set('startup.reopenLastProject', v)
})
const openTimeline = computed({
  get: () => settingsStore.get('startup.openTimeline'),
  set: (v: boolean) => settingsStore.set('startup.openTimeline', v)
})

// ── General ──────────────────────────────────────────────────────────────────
const skipDeleteConfirm = computed({
  get: () => settingsStore.get('general.skipDeleteConfirm'),
  set: (v: boolean) => settingsStore.set('general.skipDeleteConfirm', v)
})

const confirmBeforeCheckout = computed({
  get: () => settingsStore.get('general.confirmBeforeCheckout'),
  set: (v: boolean) => settingsStore.set('general.confirmBeforeCheckout', v)
})

// ── Editor — Font ─────────────────────────────────────────────────────────────
const fontFamily = computed({
  get: () => settingsStore.get('editor.fontFamily'),
  set: (v: string) => settingsStore.set('editor.fontFamily', v)
})

const fontSize = computed({
  get: () => settingsStore.get('editor.fontSize'),
  set: (v: number) => settingsStore.set('editor.fontSize', v)
})

const fontLigatures = computed({
  get: () => settingsStore.get('editor.fontLigatures'),
  set: (v: boolean) => settingsStore.set('editor.fontLigatures', v)
})

const theme = computed({
  get: () => settingsStore.get('editor.theme'),
  set: (v: string) => settingsStore.set('editor.theme', v)
})

// ── Editor — Display ──────────────────────────────────────────────────────────
const minimap = computed({
  get: () => settingsStore.get('editor.minimap'),
  set: (v: boolean) => settingsStore.set('editor.minimap', v)
})

const wordWrap = computed({
  get: () => settingsStore.get('editor.wordWrap'),
  set: (v: string) => settingsStore.set('editor.wordWrap', v as SettingsSchema['editor.wordWrap'])
})

const lineNumbers = computed({
  get: () => settingsStore.get('editor.lineNumbers'),
  set: (v: string) =>
    settingsStore.set('editor.lineNumbers', v as SettingsSchema['editor.lineNumbers'])
})

const renderWhitespace = computed({
  get: () => settingsStore.get('editor.renderWhitespace'),
  set: (v: string) =>
    settingsStore.set('editor.renderWhitespace', v as SettingsSchema['editor.renderWhitespace'])
})

const smoothScrolling = computed({
  get: () => settingsStore.get('editor.smoothScrolling'),
  set: (v: boolean) => settingsStore.set('editor.smoothScrolling', v)
})

const stickyScroll = computed({
  get: () => settingsStore.get('editor.stickyScroll'),
  set: (v: boolean) => settingsStore.set('editor.stickyScroll', v)
})

// ── Editor — Cursor ───────────────────────────────────────────────────────────
const cursorBlinking = computed({
  get: () => settingsStore.get('editor.cursorBlinking'),
  set: (v: string) =>
    settingsStore.set('editor.cursorBlinking', v as SettingsSchema['editor.cursorBlinking'])
})

const cursorStyle = computed({
  get: () => settingsStore.get('editor.cursorStyle'),
  set: (v: string) =>
    settingsStore.set('editor.cursorStyle', v as SettingsSchema['editor.cursorStyle'])
})

// ── Editor — Behavior ─────────────────────────────────────────────────────────
const tabSize = computed({
  get: () => settingsStore.get('editor.tabSize'),
  set: (v: number) => settingsStore.set('editor.tabSize', v)
})

const insertSpaces = computed({
  get: () => settingsStore.get('editor.insertSpaces'),
  set: (v: boolean) => settingsStore.set('editor.insertSpaces', v)
})

const bracketPairColorization = computed({
  get: () => settingsStore.get('editor.bracketPairColorization'),
  set: (v: boolean) => settingsStore.set('editor.bracketPairColorization', v)
})

const guidesIndentation = computed({
  get: () => settingsStore.get('editor.guides.indentation'),
  set: (v: boolean) => settingsStore.set('editor.guides.indentation', v)
})

const guidesBracketPairs = computed({
  get: () => settingsStore.get('editor.guides.bracketPairs'),
  set: (v: boolean) => settingsStore.set('editor.guides.bracketPairs', v)
})

const folding = computed({
  get: () => settingsStore.get('editor.folding'),
  set: (v: boolean) => settingsStore.set('editor.folding', v)
})

const linkedEditing = computed({
  get: () => settingsStore.get('editor.linkedEditing'),
  set: (v: boolean) => settingsStore.set('editor.linkedEditing', v)
})

// ── Editor — Auto-save ────────────────────────────────────────────────────────
const formatOnSave = computed({
  get: () => settingsStore.get('editor.formatOnSave'),
  set: (v: boolean) => settingsStore.set('editor.formatOnSave', v)
})

const formatOnPaste = computed({
  get: () => settingsStore.get('editor.formatOnPaste'),
  set: (v: boolean) => settingsStore.set('editor.formatOnPaste', v)
})

const formatter = computed({
  get: () => settingsStore.get('editor.formatter'),
  set: (v: string) => settingsStore.set('editor.formatter', v as 'prettier' | 'biome')
})

const autoSave = computed({
  get: () => settingsStore.get('editor.autoSave'),
  set: (v: string) => settingsStore.set('editor.autoSave', v as SettingsSchema['editor.autoSave'])
})

const autoSaveDelay = computed({
  get: () => settingsStore.get('editor.autoSaveDelay'),
  set: (v: number) => settingsStore.set('editor.autoSaveDelay', v)
})

// ── Editor — External Editor ──────────────────────────────────────────────────
const externalCommand = computed({
  get: () => settingsStore.get('editor.externalCommand') as string,
  set: (v: string) => settingsStore.set('editor.externalCommand', v)
})

const externalArgs = computed({
  get: () => settingsStore.get('editor.externalArgs') as string,
  set: (v: string) => settingsStore.set('editor.externalArgs', v)
})

// ── Terminal ──────────────────────────────────────────────────────────────────
const termFontFamily = computed({
  get: () => settingsStore.get('terminal.fontFamily'),
  set: (v: string) => settingsStore.set('terminal.fontFamily', v)
})

const termFontSize = computed({
  get: () => settingsStore.get('terminal.fontSize'),
  set: (v: number) => settingsStore.set('terminal.fontSize', v)
})

const termDefaultShell = computed({
  get: () => settingsStore.get('terminal.defaultShell'),
  set: (v: string) => settingsStore.set('terminal.defaultShell', v as TerminalShellId)
})

const termCursorBlink = computed({
  get: () => settingsStore.get('terminal.cursorBlink'),
  set: (v: boolean) => settingsStore.set('terminal.cursorBlink', v)
})

const termCursorStyle = computed({
  get: () => settingsStore.get('terminal.cursorStyle'),
  set: (v: string) =>
    settingsStore.set('terminal.cursorStyle', v as SettingsSchema['terminal.cursorStyle'])
})

const termScrollback = computed({
  get: () => settingsStore.get('terminal.scrollback'),
  set: (v: number) => settingsStore.set('terminal.scrollback', v)
})

const termCopyOnSelect = computed({
  get: () => settingsStore.get('terminal.copyOnSelect'),
  set: (v: boolean) => settingsStore.set('terminal.copyOnSelect', v)
})

const termRightClickPaste = computed({
  get: () => settingsStore.get('terminal.rightClickPaste'),
  set: (v: boolean) => settingsStore.set('terminal.rightClickPaste', v)
})

const termPadding = computed({
  get: () => settingsStore.get('terminal.padding'),
  set: (v: number) => settingsStore.set('terminal.padding', v)
})

const termPanelLayout = computed({
  get: () => settingsStore.get('terminal.panelLayout'),
  set: (v: string) =>
    settingsStore.set('terminal.panelLayout', v as SettingsSchema['terminal.panelLayout'])
})

// ── Appearance ────────────────────────────────────────────────────────────────
const primaryColor = computed({
  get: () => settingsStore.get('appearance.primaryColor'),
  set: (v: TailwindColor) => settingsStore.set('appearance.primaryColor', v)
})

const secondaryColor = computed({
  get: () => settingsStore.get('appearance.secondaryColor'),
  set: (v: TailwindColor) => settingsStore.set('appearance.secondaryColor', v)
})

const neutralColor = computed({
  get: () => settingsStore.get('appearance.neutralColor'),
  set: (v: TailwindNeutral) => settingsStore.set('appearance.neutralColor', v)
})

const primaryMatchesNeutral = computed(() => primaryColor.value === neutralColor.value)
const secondaryMatchesNeutral = computed(() => secondaryColor.value === neutralColor.value)

const uiFont = computed({
  get: () => settingsStore.get('appearance.uiFont'),
  set: (v: string) => settingsStore.set('appearance.uiFont', v)
})

const visualStyle = computed({
  get: () => settingsStore.get('appearance.visualStyle'),
  set: (v: AppearanceVisualStyle) => settingsStore.set('appearance.visualStyle', v)
})

const oledMode = computed({
  get: () => settingsStore.get('appearance.oledMode'),
  set: (v: boolean) => settingsStore.set('appearance.oledMode', v)
})

const dimMode = computed({
  get: () => settingsStore.get('appearance.dimMode'),
  set: (v: boolean) => settingsStore.set('appearance.dimMode', v)
})

const editorMatchUI = computed({
  get: () => settingsStore.get('appearance.editorMatchUI'),
  set: (v: boolean) => settingsStore.set('appearance.editorMatchUI', v)
})

const terminalAnsiPalette = computed({
  get: () => settingsStore.get('appearance.terminalAnsiPalette'),
  set: (v: string) => settingsStore.set('appearance.terminalAnsiPalette', v)
})

const uiScale = computed({
  get: () => settingsStore.get('appearance.uiScale'),
  set: (v: number) => settingsStore.set('appearance.uiScale', v)
})

const uiFontScale = computed({
  get: () => settingsStore.get('appearance.uiFontScale'),
  set: (v: number) => settingsStore.set('appearance.uiFontScale', v)
})

const uiRadius = computed({
  get: () => settingsStore.get('appearance.uiRadius'),
  set: (v: number | number[]) =>
    settingsStore.set('appearance.uiRadius', Array.isArray(v) ? v[0] : v)
})

// ── Wellbeing ────────────────────────────────────────────────────────────────
const wbEnabled = computed({
  get: () => settingsStore.get('wellbeing.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.enabled', v)
})

const TOAST_POSITION_ITEMS = [
  { label: 'Top Left', value: 'top-left' },
  { label: 'Top Center', value: 'top-center' },
  { label: 'Top Right', value: 'top-right' },
  { label: 'Bottom Left', value: 'bottom-left' },
  { label: 'Bottom Center', value: 'bottom-center' },
  { label: 'Bottom Right', value: 'bottom-right' }
]

const wbToastPosition = computed({
  get: () => settingsStore.get('wellbeing.toastPosition'),
  set: (v: string) =>
    settingsStore.set('wellbeing.toastPosition', v as SettingsSchema['wellbeing.toastPosition'])
})

const wbHydrationEnabled = computed({
  get: () => settingsStore.get('wellbeing.hydration.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.hydration.enabled', v)
})
const wbHydrationInterval = computed({
  get: () => settingsStore.get('wellbeing.hydration.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.hydration.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbHydrationBrutal = computed({
  get: () => settingsStore.get('wellbeing.hydration.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.hydration.brutalMode', v)
})

const wbPostureEnabled = computed({
  get: () => settingsStore.get('wellbeing.posture.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.posture.enabled', v)
})
const wbPostureInterval = computed({
  get: () => settingsStore.get('wellbeing.posture.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.posture.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbPostureBrutal = computed({
  get: () => settingsStore.get('wellbeing.posture.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.posture.brutalMode', v)
})

const wbGetUpEnabled = computed({
  get: () => settingsStore.get('wellbeing.getUp.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.getUp.enabled', v)
})
const wbGetUpInterval = computed({
  get: () => settingsStore.get('wellbeing.getUp.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.getUp.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbGetUpBrutal = computed({
  get: () => settingsStore.get('wellbeing.getUp.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.getUp.brutalMode', v)
})

const wbExtremeEnabled = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.extremeUsage.enabled', v)
})
const wbExtremeMaxHours = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.maxHours'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.extremeUsage.maxHours', Array.isArray(v) ? v[0] : v)
})
const wbExtremeBrutal = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.extremeUsage.brutalMode', v)
})

const ALERT_COLOR_ITEMS = ALERT_COLORS.map((c) => ({
  label: c.charAt(0).toUpperCase() + c.slice(1),
  value: c
}))

const dynamicTimerList = computed(() => {
  const timers = settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
  return Object.values(timers)
})

function addDynamicTimer(): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  if (Object.keys(timers).length >= MAX_DYNAMIC_TIMERS) return
  const id = crypto.randomUUID()
  timers[id] = {
    id,
    name: 'New Timer',
    message: 'Time for a break!',
    color: 'info' as AlertColor,
    intervalMinutes: 30,
    brutalMode: false,
    enabled: false
  }
  settingsStore.set('wellbeing.dynamicTimers', timers)
}

function removeDynamicTimer(id: string): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  delete timers[id]
  settingsStore.set('wellbeing.dynamicTimers', timers)
}

function updateDynamicTimer(id: string, patch: Partial<DynamicTimerConfig>): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  if (!timers[id]) return
  timers[id] = { ...timers[id], ...patch }
  settingsStore.set('wellbeing.dynamicTimers', timers)
}

const reopenDescription =
  'When enabled, the last opened project reopens automatically on app launch.'
const openTimelineDescription =
  'Automatically open the Timeline panel whenever a project is opened.'

const sections = [
  {
    id: 'startup',
    label: 'Startup',
    icon: 'i-lucide-rocket',
    description: 'App launch behavior and welcome screen.'
  },
  {
    id: 'general',
    label: 'General',
    icon: 'i-lucide-sliders-horizontal',
    description: 'App-wide preferences and defaults.'
  },
  {
    id: 'editor',
    label: 'Editor',
    icon: 'i-lucide-code-2',
    description: 'Monaco editor display, cursor, and behavior settings.'
  },
  {
    id: 'terminal',
    label: 'Terminal',
    icon: 'i-lucide-terminal',
    description: 'Terminal font, cursor, shell, and behavior settings.'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'i-lucide-palette',
    description: 'Theme colors, font size, and UI density.'
  },
  {
    id: 'layout',
    label: 'Layout',
    icon: 'i-lucide-layout-dashboard',
    description: 'Panel layout presets and per-project persistence.'
  },
  {
    id: 'builder',
    label: 'Builder',
    icon: 'i-lucide-construction',
    description: 'Preview session limits and Builder Mode behavior.'
  },
  {
    id: 'preview',
    label: 'Preview',
    icon: 'i-lucide-play',
    description: 'Named build configurations for the preview dev server.'
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: 'i-lucide-message-square',
    description: 'Default model and behavior for the Chat view.'
  },
  {
    id: 'ai',
    label: 'AI / Local Models',
    icon: 'simple-icons:ollama',
    description: 'Configure Ollama and per-feature model settings.'
  },
  {
    id: 'pi',
    label: 'Pi Agent',
    icon: 'i-lucide-pi',
    description: 'Manage Pi coding agent models available in the Chat model picker.'
  },
  {
    id: 'wellbeing',
    label: 'Wellbeing',
    icon: 'i-lucide-heart-pulse',
    description: 'Reminders, alerts, and timers for healthy work habits.'
  },
  {
    id: 'widgets',
    label: 'Widgets',
    icon: 'i-lucide-blocks',
    description: 'Toggle widgets shown in the bottom bar.'
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: 'i-lucide-plug',
    description: 'Manage MCP servers and tool access.'
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: 'i-lucide-keyboard',
    description: 'View and customize keyboard bindings.'
  }
]

function openSettingsJson(): void {
  window.api.settingsOpenFile()
}

function updateModelOverride(feature: string, value: string): void {
  const current = (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
  const updated = { ...current }
  if (value.trim()) {
    updated[feature] = value.trim()
  } else {
    delete updated[feature]
  }
  settingsStore.set('ollama.models', updated)
}

// ── Ollama model list ─────────────────────────────────────────────────────────
const ollama = useOllama()
const ollamaModels = ref<string[]>([])
const ollamaModelsLoading = ref(false)
const ollamaModelsError = ref(false)

const ollamaModelItems = computed(() => ollamaModels.value.map((m) => ({ label: m, value: m })))

const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...ollamaModelItems.value
])

async function fetchOllamaModels(): Promise<void> {
  ollamaModelsLoading.value = true
  ollamaModelsError.value = false
  try {
    const models = await ollama.listModels()
    ollamaModels.value = models.map((m) => m.name).sort()
  } catch {
    ollamaModelsError.value = true
  } finally {
    ollamaModelsLoading.value = false
  }
}

// ── Pi model list ────────────────────────────────────────────────────────────

interface PiModelEntry {
  id: string
  label: string
  enabled: boolean
}

const piModels = computed(() => (settingsStore.get('pi.models') as PiModelEntry[]) ?? [])

const piModelsLoading = ref(false)
const piModelsError = ref(false)

function clonePiModels(): PiModelEntry[] {
  return piModels.value.map((m) => ({ ...m }))
}

function updatePiModel(idx: number, field: keyof PiModelEntry, value: string | boolean): void {
  const models = clonePiModels()
  models[idx] = { ...models[idx], [field]: value }
  settingsStore.set('pi.models', models)
}

function addPiModel(): void {
  settingsStore.set('pi.models', [...clonePiModels(), { id: '', label: '', enabled: true }])
}

function removePiModel(idx: number): void {
  const models = clonePiModels()
  models.splice(idx, 1)
  settingsStore.set('pi.models', models)
}

async function fetchPiModels(): Promise<void> {
  piModelsLoading.value = true
  piModelsError.value = false
  try {
    const res = await window.api.piListModels()
    if (!res.ok) throw new Error(res.error)
    const existing = new Set(piModels.value.map((m) => m.id))
    const newModels: PiModelEntry[] = []
    for (const entry of res.result) {
      const id = `${entry.provider}/${entry.model}`
      if (!existing.has(id)) {
        newModels.push({ id, label: entry.model, enabled: false })
      }
    }
    if (newModels.length > 0) {
      settingsStore.set('pi.models', [...clonePiModels(), ...newModels])
    }
  } catch {
    piModelsError.value = true
  } finally {
    piModelsLoading.value = false
  }
}

const activeSection = ref('startup')
const currentSection = computed(() => sections.find((s) => s.id === activeSection.value))

watch(activeSection, (section) => {
  if (section === 'ai' && ollamaModels.value.length === 0 && !ollamaModelsLoading.value) {
    fetchOllamaModels()
  }
})

const navItems = computed<NavigationMenuItem[]>(() =>
  sections.map((s) => ({
    label: s.label,
    icon: s.icon,
    value: s.id,
    active: activeSection.value === s.id,
    onSelect: () => {
      activeSection.value = s.id
    }
  }))
)
</script>
