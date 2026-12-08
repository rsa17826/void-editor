# Void editor (Tauri + CodeMirror 6)

## Run
Arch: `sudo pacman -S webkit2gtk-4.1 base-devel rust nodejs npm`
Then:
    npm install
    WEBKIT_DISABLE_DMABUF_RENDERER=1 npm run tauri dev   # env var avoids blank window on NVIDIA/Wayland
    npm run tauri build                                  # release binary
Tests: `npm test` (pybrace logic), `npm run build` (typecheck + bundle).

## Keys
^e next occurrence / add cursor, ^+l all occurrences, ^!up/down add cursor above/below,
^click or ^drag new cursor, ^d delete line, ^z / ^+z undo / redo, ^u cursor undo, ^a select all,
^f find (!r regex, !w word, !c case), ^+f find+replace, ^+\ matching bracket,
+!right / +!left grow/shrink selection by bracket section, ^up/^down (and !up/!down) indent-jump,
^+i format (pybrace blank lines), ^+p command palette, ^o open, ^s save, ^+s save as.

## Layout
src/pybrace-core.ts  pure pybrace logic (ported from the VS Code extension)
src/pybrace.ts       CodeMirror decorations: hidden ':' + "{ ", virtual "}" widgets
src/main.ts          editor setup, keymap, file ops, palette
src-tauri/           Rust shell (read_text / write_text commands, dialog plugin)

## More keys
^k o open folder, ^p go to file in workspace, ^tab / ^+tab next / previous file, ^k u close all, ^w close file,
^\ split right (same file, kept in sync), ^!left / ^!right move the active tab to the split on that side
(creates a split if there is none, removes a split that becomes empty), !left / !right focus the split on that side,
+!i cursor at the end of each selected line.

## Icons
Put the icon theme extension's folder under `public/icons/` (keep its layout) and set `ICON_THEME_PATH` in `src/config.ts`
to its theme json. A tiny built-in theme is in `public/icons/icon-theme.json`. A `.foldericon.png` in a folder is used as
that folder's icon (and for everything below it) in tabs and in the ^p list.

## Settings
`~/.config/dev.rsa17826.void-editor/settings.json` and `<workspace>/.void/settings.json` (strict JSON, the workspace one wins):
    { "files.exclude": { "**/*.pyc": true, "**/.git": false } }
Same globs as VS Code (`**`, `*`, `?`, `{a,b}`). Read on every ^p. Alt + wheel scrolls 4x faster.

## auto-regex and formatters
Rules go in comments of the file you edit (`# @name`, `# @regex`, `# @replace`, `# @flags`, `# @full`, `# @untilfail`, `# @file`,
`# @js` ... `# @endjs`, `# @info/@warn/@error` + `@errgroup`, `# @endregex`), in `<workspace>/replace.regex`, and in
`~/.config/dev.rsa17826.void-editor/replace.regex` (read fresh every time). They are applied on save and by the format key;
`@info/@warn/@error` rules show as squiggles and gutter markers while you type. Not ported: @js shadow-file language features,
prettier for @js blocks, `@` completion, folding, and the TextMate grammar for rule files.

settings.json (global or `<workspace>/.void/settings.json`):
    {
      "formatters": { "py": ["autoregex", "ruff", "pybrace"], "*": ["autoregex"] },
      "formatterDefs": { "ruff": { "program": "ruff", "args": ["format", "--stdin-filename", "{file}", "-"] } },
      "autoregex.onSave": true
    }
Alt+Shift+G runs the steps for the file's extension in the listed order. Steps are "autoregex", "pybrace", or a key of formatterDefs.

## Launch arguments

`void-editor path/to/folder_or_file [more files...]` — the first directory becomes the workspace, files are opened as tabs. During development: `cargo tauri dev -- -- <path>`, or run the built binary directly.

## Text replace and owoify

- `textreplace.json` (flat `{"KEY": "replacement"}`) is read from `<configDir>/textreplace.json` and `<workspace>/textreplace.json`; the workspace file wins. Replacements are display-only (the file is unchanged); longer keys win. It reloads on window focus and on saving the file. Commands: "Text Replace: Reload", "Text Replace: Open / Create textreplace.json".
- Owoify is display-only too, on by default; toggle with the "Owoify: Toggle" command or the `"owoify.enabled"` setting. Lines over 2000 characters are skipped, and words inside textreplace matches are left alone.

## Focus

Hovering a split focuses it (unless the palette is open).

## Language servers (Go)

`.go` files get syntax highlighting and, through `gopls` (in the flake shell), diagnostics in the gutter, F12 go to definition (also Alt+click), Shift+F12 find references. Servers are configured in settings:

```json
{ "lsp": { "go": { "command": "gopls", "args": [], "extensions": ["go"], "languageId": "go", "initOptions": { "ui.semanticTokens": true } } } }
```

Add another entry (e.g. `rust-analyzer`) to get the same features for other languages; highlighting for them still needs a CodeMirror language package. The server root is the open folder, or the file's folder if none is open.

Ctrl+N new file. Ctrl+U / Ctrl+Shift+U (and the BrowserBack/BrowserForward keys, XF86Back/Forward) move through the cross-file cursor history. Mouse back/forward buttons (or the Navigate Back/Forward commands) walk a cursor history shared by all files; Alt+Up/Down move lines, Shift+Alt+Up/Down duplicate them.

Also: hover shows token info, F2 renames the token under the cursor (edits open as unsaved buffers), autocomplete pops up while typing (Enter/Tab accepts), F12 on a definition shows its references, and jumps only scroll when the target is outside the middle 66% of the view, then centre it.

## Terminal

Ctrl+` shows/hides a terminal panel at the bottom (the shells keep running while hidden). Ctrl+\ while a terminal is focused splits it; the command palette has "Terminal: New" and "Terminal: Kill" (kills the focused terminal; the panel closes with the last one). Terminals start in the open folder using `$SHELL`. Ctrl+P and Ctrl+Shift+P work from inside a terminal.

## Semantic colours

With a language server, functions, variables, parameters, classes/types, properties and namespaces get distinct colours (`.tok-*` in `src/style.css`), and code the server reports as unused (diagnostic tag "unnecessary", or "declared and not used") is dimmed (`.lsp-unused`).

## Background image and sticker

In settings: `"background.image": "/path/bg.png"`, `"background.sticker": "/path/sticker.png"`, `"background.dim": 0.3` (0..1, darkens the background so text stays readable). Paths are absolute or relative to the config folder; png, jpg, webp, gif and svg work. The image is fixed behind all panes (they turn transparent), the sticker is pinned bottom right and ignores the mouse. Takes effect on startup / opening a folder. Hovering a terminal focuses it, like the editor splits.

## Editing extras

- Double-click a bracket or quote: selects what it encloses, without the tokens on the token's inner half, with them on the outer half. Double-click whitespace inside a bracket or quote pair selects the pair's contents. (Quotes are paired per line; triple-quoted strings are not special-cased.)
- Ctrl+X with nothing selected cuts the whole line (newline included) to the clipboard; Ctrl+D deletes it.
- Typing `(`, `[`, `{`, `"`, `'` or a backtick over a selection wraps it.
- Terminal: Ctrl+C (or Ctrl+Shift+C) copies when text is selected; with no selection Ctrl+C interrupts the command.
- Formatters in `formatterDefs` must read stdin and print to stdout (an empty result for a non-empty file is rejected). nixfmt: `{ "program": "nixfmt", "args": ["--filename", "{file}", "-"] }`.
- `nix run . -- path/to/file_or_folder` builds and runs the packaged editor (`nix build` gives `./result/bin/void-editor`); `nix develop` gives the dev shell. The package has one placeholder hash (`npmDeps`, `lib.fakeHash`): run `nix build` once, copy the `got:` hash from the error into `flake.nix`. If you change `package-lock.json`, repeat. Cargo dependencies come from `src-tauri/Cargo.lock` (keep it committed and in sync).

## More keys

Ctrl+. opens the language server's code actions for the selection/cursor (quick fixes, refactors); Ctrl+, opens (and creates, if missing) the user `settings.json`, and saving it re-applies background, owoify and language-server settings. Files changed by other programs are reloaded within a second; if you have unsaved edits in that file you are asked first.

Settings files may contain `//` and `/* */` comments and trailing commas. A broken settings file never blocks saving or opening files; the error is shown in the status bar. Code-action commands that the server expects the editor to run itself are handled in `CLIENT_COMMANDS` (`src/main.ts`; currently `json.sort`).

Syntax highlighting (CodeMirror language packages): Python, Go, JSON, JS/TS/JSX/TSX, CSS, HTML, Markdown, YAML, Rust. Language-server diagnostics are stored in the editor state and mapped through every edit, so they follow the text while the server catches up; a publish for an older version of the text is ignored.
