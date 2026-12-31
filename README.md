# Void editor (Tauri + CodeMirror 6)

## Run
Arch: `sudo pacman -S webkit2gtk-4.1 base-devel rust nodejs npm`
Then:
    npm install
    __NV_DISABLE_EXPLICIT_SYNC=1 npm run tauri dev   # env var avoids blank window on NVIDIA/Wayland
    npm run tauri build                                  # release binary
Tests: `npm test` (pybrace logic), `npm run build` (typecheck + bundle).

## Keys
^e next occurrence / add cursor, ^+l all occurrences (with nothing selected, ^e and ^+l first take the word around the cursor, so ^+l alone selects every occurrence of it; both match the way the find box does: !c match case and !w whole word decide whether `Foo` also finds `foo` and `foo` also finds `foobar`), ^!up/down add cursor above/below,
^click or ^drag new cursor, middle button (drag) a cursor on every line from the press to the release (never pastes), ^d delete line, ^z / ^+z undo / redo, ^u / ^+u cursor undo / redo (one step per move, including ^e and ^+l, restoring every cursor), ^a select all,
^f find (!r regex, !w word, !c case), ^+f find+replace, ^+\ matching bracket,
+!right / +!left grow/shrink selection by bracket section, ^up/^down (and !up/!down) indent-jump,
^+i format (pybrace blank lines), ^+p command palette, ^o open, ^s save, ^+s save as.

## Layout
src/pybrace-core.ts  pure pybrace logic (ported from the VS Code extension)
src/pybrace.ts       CodeMirror decorations: hidden ':' + "{ ", virtual "}" widgets
src/main.ts          editor setup, keymap, file ops, palette
src-tauri/           Rust shell (read_text / write_text commands, dialog plugin)

## More keys
^k o open folder (the picker starts in ~), ^p go to file in workspace, ^+o go to symbol in the file (needs a language server), ^+t reopen the last closed file, ^tab / ^+tab next / previous file, ^k u close all, ^w close file,
^\ split right (same file, kept in sync), ^!left / ^!right move the active tab to the split on that side
(creates a split if there is none, removes a split that becomes empty), !left / !right go back / forward through the
cursor history (same as the browser back / forward keys and the mouse side buttons), +!o show the active file in the file manager, +!i puts a cursor at the end of each
selected line (also in the palette as "Add Cursors to Line Ends"), ^+!f find and replace in all files (below), ^k m choose the active file's language (below), ^+j maximize / restore the terminal panes.
^c / ^x without a selection copy / cut the whole line; pasting that puts it above the cursor's line.
F8 / !f8 select the next / previous error, warning or info of the file (wraps around), and the palette has "Go to Next Error", "Go to Next Warning" and "Go to Next Info" for one kind only; the status bar shows how many of each the active file has, next to Ln/Col. ^/ toggles comments in JSON/JSONC (`//`) and in `#` comment files (shell, nix, toml, Makefile, ...); for a file type with no known comment syntax it says so instead of selecting everything. ^' cycles the string under the cursor through ' " ` (re-escaping what is inside). The palette has "Format Selection as Case" for lowercase, UPPERCASE, Title, Sentence, swap, camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, Train-Case, dot.case and path/case (on the selection, or the word under each cursor). ^+enter inserts a line above, ^g goes to a line, Insert toggles overtype (block cursor). Tab / +tab / ^] / ^[ indent by the `indent` setting. In the search panel ^!enter replaces all. Syntax highlighting also follows the `#!` line for files with no known extension.

`e file1 file2` run from a terminal inside the editor opens the files in that same window (a folder, or a run from outside the editor, still opens a new window). This assumes `e` starts this binary with its environment inherited.

## Icons
Put the icon theme extension's folder under `public/icons/` (keep its layout) and set `ICON_THEME_PATH` in `src/config.ts`
to its theme json. A tiny built-in theme is in `public/icons/icon-theme.json`. A `.foldericon.png` in a folder is used as
that folder's icon (and for everything below it) in tabs and in the ^p list.

## Settings
`~/.config/dev.rsa17826.void-editor/settings.jsonc` and `<workspace>/.void/settings.jsonc` (JSONC: comments and trailing commas are fine; the workspace one wins; a `settings.json` is still read where there is no `.jsonc` next to it):
    { "files.exclude": { "**/*.pyc": true, "**/.git": false } }
Same globs as VS Code (`**`, `*`, `?`, `{a,b}`). Read on every ^p. Alt + wheel scrolls 4x faster.

## Find and replace in all files
^+!f opens a box under the editors that stays open while you edit; it searches the workspace and all open files (unsaved
edits included). Enter / +Enter or up / down in the box go through the matches, clicking one (or F4 / +F4 in the editor)
goes there, Enter in the replace field replaces the selected match, ^!Enter replaces all (asks first). !c !w !r as in the
find box. Replacing saves the file; an unopened file is rewritten directly (no format or auto-regex on save, no undo).
File texts and matches are cached: only files that changed on disk or in the editor are read and searched again.

## Language of a file
^k m picks the language of the active file: highlighting, indent, formatters and language servers follow it. It is kept
until the editor quits. New files are Python until you pick something else; picking one for an unsaved file also starts
that language's servers.

## Opening files
A new window given only files that are all in one folder opens that folder too.

## Math on selections

Ctrl+Shift+M or the palette command "Math on Selections" (ported from the VS Code extension, `src/selmath.ts`): select text, run it, type an equation. Every number in the selection(s) is replaced by the result, exactly (no floating point errors): `$` is the number (put in front for you when missing, so `/2` is `$/2`), `i` its index. Supports `+ - * / % ^ **`, parentheses, hex, `floor ceil round int`, and duration units (`1h`, `/m`). A comparison like `$>3` keeps only the matching numbers selected instead of editing. The new numbers end up selected.

## Sort lines

`!s,!a` / `!s,!d` (Alt+S then Alt+A / Alt+D) or the palette commands "Sort Lines Ascending (natural)" / "Sort Lines Descending (natural)" (ported from the VS Code extension "line-sorter", `src/linesort.ts`). Numbers inside lines compare as numbers (`a2` before `a10`, negatives and decimals too). Lines touched by a selection are ordered by the part of each line inside the selection; separate selections are sorted separately; with nothing selected the whole file is sorted. Cursors stay on the same text when its line moves.

## Indent

`"indent": { "*": 4, "js": 2, "ts": 2, "json": 2, "html": 2, "go": -2 }` in settings.jsonc: spaces per indent by file extension (or `"#!sh"` for files whose first line is `#!/bin/sh` / `#!/usr/bin/env sh`; the extension wins), `"*"` for the rest (required, 4 by default). A negative number indents with a tab character that is drawn that many columns wide (`-2` = `\t` shown as 2). It sets what Tab, +tab, ^], ^[ and the indent after Enter use, and the width existing tabs are drawn at.

## auto-regex and formatters
Rules go in comments of the file you edit (`# @name`, `# @regex`, `# @replace`, `# @flags`, `# @full`, `# @untilfail`, `# @file`,
`# @js` ... `# @endjs`, `# @info/@warn/@error` + `@errgroup`, `# @endregex`), in `<workspace>/replace.regex`, and in
`~/.config/dev.rsa17826.void-editor/replace.regex` (read fresh every time). They are applied on save and by the format key;
`@info/@warn/@error` rules show as squiggles and gutter markers while you type. Any number of `@replace` lines after an `@info/@warn/@error` are fixes for it: each is its own button in the squiggle's tooltip and its own entry in ^. (code actions), and replaces the whole match (`$1` etc. work); nothing is replaced on save or format for such a rule. Without an `@info/@warn/@error` only the first `@replace` is used. Not ported: @js shadow-file language features,
prettier for @js blocks, `@` completion, folding, and the TextMate grammar for rule files.

settings.jsonc (global or `<workspace>/.void/settings.jsonc`):
    {
      "formatters": { "py": ["autoregex", "ruff", "pybrace"], "*": ["autoregex"] },
      "formatterDefs": { "ruff": { "program": "ruff", "args": ["format", "--stdin-filename", "{file}", "-"] } },
      "autoregex.onSave": true
    }
Alt+Shift+G runs the steps for the file in the listed order. They are looked up by the file's extension first, then by its `#!` line (`"#!sh": ["shfmt", "autoregex"]` is used for a file starting with `#!/bin/sh`, `#!/usr/bin/sh` or `#!/usr/bin/env sh`, whatever it is called), then `"*"`. Steps are "autoregex", "pybrace", or a key of formatterDefs.

## Launch arguments

`void-editor path/to/folder_or_file [more files...]` — the first directory becomes the workspace, files are opened as tabs. During development: `cargo tauri dev -- -- <path>`, or run the built binary directly.

## Text replace and owoify

- `textreplace.json` (flat `{"KEY": "replacement"}`) is read from `<configDir>/textreplace.json` and `<workspace>/textreplace.json`; the workspace file wins. Replacements are display-only (the file is unchanged); longer keys win. It reloads on window focus and on saving the file. Commands: "Text Replace: Reload", "Text Replace: Open / Create textreplace.json".
- Owoify is display-only too, on by default; toggle with the "Owoify: Toggle" command or the `"owoify.enabled"` setting. Lines over 2000 characters are skipped, and words inside textreplace matches are left alone. It also applies to the UI text: the status bar messages, tab names, palette entries, diagnostic tooltips and hover docs (copying owoified UI text gives the real words). Typing in the palette matches either the real or the owoified text.

## Focus

Hovering a split focuses it (unless the palette is open).

## Language servers (Go)

`.go` files get syntax highlighting and, through `gopls` (in the flake shell), diagnostics in the gutter, F12 go to definition (also Alt+click), Shift+F12 find references. Servers are configured in settings:

```json
{ "lsp": { "go": { "command": "gopls", "args": [], "extensions": ["go"], "languageId": "go", "initOptions": { "ui.semanticTokens": true } } } }
```

Add another entry (e.g. `rust-analyzer`) to get the same features for other languages; highlighting for them still needs a CodeMirror language package. The server root is the open folder, or the file's folder if none is open.

A file can have more than one server: every `lsp` entry whose `extensions` contains the file's extension runs for it, and so does every entry whose `"#!"` list (interpreter names such as `["sh", "bash"]`; `#!/bin/sh` and `#!/usr/bin/env sh` both give `sh`) contains the interpreter on the file's first line (an entry needs `extensions` and/or `"#!"`). Typing or removing the `#!` line starts or stops the servers for that file. A server is also used for a file when `"*"` is in its `extensions`; that matches every file, (for something like a spell checker). Settings order decides which one is "first". Diagnostics, hover text, completions and code actions from all of them are combined (code actions run on the server that offered them); definitions and references are merged without duplicates; semantic colours come from every server that has them; rename and anything else goes to the first. A server that is missing or fails to start is reported once and the others keep working.

```jsonc
{ "lsp": { "typos": { "command": "typos-lsp", "args": [], "extensions": ["*"], "languageId": "plaintext" } } }
```

Ctrl+N new file. Ctrl+U / Ctrl+Shift+U (and the BrowserBack/BrowserForward keys, XF86Back/Forward) move through the cross-file cursor history. Mouse back/forward buttons (or the Navigate Back/Forward commands) walk a cursor history shared by all files; Alt+Up/Down move lines, Shift+Alt+Up/Down duplicate them.

Also: hover shows token info, F2 renames the token under the cursor (the language server is asked first, so a token that cannot be renamed says so before a name is typed; edits open as unsaved buffers), the text of hover tooltips can be selected and copied (it hides when you start typing), autocomplete pops up while typing (Enter/Tab accepts), F12 on a definition shows its references, and jumps only scroll when the target is outside the middle 66% of the view, then centre it.

## Terminal

Ctrl+` shows/hides a terminal panel at the bottom (the shells keep running while hidden). Ctrl+\ while a terminal is focused splits it; the command palette has "Terminal: New" and "Terminal: Kill" (kills the focused terminal; the panel closes with the last one). Terminals start in the open folder using `$SHELL`. Ctrl+\ splits to the right of the focused terminal. The shortcuts that are not about one file (^n, ^o, ^k o, ^k u, ^p, ^+p, ^+o, ^+t, ^+!f, ^, and ^tab / ^+tab) work from inside a terminal; ^k followed by any other key reaches the shell as ^k, then that key. Closing the picker (Esc) gives the focus back to the terminal it was opened from.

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

Ctrl+. opens the language server's code actions for the selection/cursor (quick fixes, refactors); Ctrl+, opens (and creates, if missing, copying an old `settings.json` into it) the user `settings.jsonc`, and saving it re-applies background, owoify and language-server settings. A file counts as unsaved only while its text differs from what is on disk (typing and then undoing leaves it saved), and it is saved when the focus leaves its editor for a terminal, another split or another window. Errors in the status bar start with the time they happened. Double click the message to copy it. Files changed by other programs are reloaded within a second; if you have unsaved edits in that file you are asked first.

Settings files may contain `//` and `/* */` comments and trailing commas. A broken settings file never blocks saving or opening files; the error is shown in the status bar. Code-action commands that the server expects the editor to run itself are handled in `CLIENT_COMMANDS` (`src/main.ts`; currently `json.sort`).

Syntax highlighting (CodeMirror language packages): Python, Go, JSON, JS/TS/JSX/TSX, CSS, HTML, Markdown, YAML, Rust. Language-server diagnostics are stored in the editor state and mapped through every edit, so they follow the text while the server catches up; a publish for an older version of the text is ignored.


### Colours in text

`#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa` are drawn with that colour as their background (any file type). ANSI escape sequences (a real ESC character, or written as `\e`, `\x1b`, `\033`, `\u001b`, `ESC` or `␛`, followed by `[...m`) colour the text after them like a terminal would: 16 / 256 / true colours, bold, dim, italic, underline and strikethrough, carried over following lines until reset. The sequences themselves are dimmed.
