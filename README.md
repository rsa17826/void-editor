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
