import "./style.css"
import { inputLog } from "./inputlog.ts"
import { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, Prec, StateEffect, Text, Transaction } from "@codemirror/state"
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type ViewUpdate,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection, scrollPastEnd,
  gutters,
  type KeyBinding,
} from "@codemirror/view"
import {
  copyLineDown,
  copyLineUp,
  moveLineDown,
  moveLineUp,
  cursorMatchingBracket,
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  selectAll,
  selectLine,
  toggleComment,
} from "@codemirror/commands"
import {
  bracketMatching,
  indentOnInput,
} from "@codemirror/language"
import {
  SearchQuery,
  gotoLine,
  getSearchQuery,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  replaceAll,
  setSearchQuery,
} from "@codemirror/search"
import { python } from "@codemirror/lang-python"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { homeDir } from "@tauri-apps/api/path"
import { ask, open, save } from "@tauri-apps/plugin-dialog"
import { cursorsAtLineEnds, deleteLines, insertLineAbove } from "./lines.ts"
import { selectAllOccurrences, selectNextOccurrence } from "./occurrences.ts"
import { nextDiagnosticOfSeverity } from "./diagnostics.ts"
import { fileIconUrl, folderIconUrlFor, iconImg, initIconTheme, loadFolderIcons } from "./icons.ts"
import { makeExcluder, prunableNames } from "./glob.ts"
import { configDir, DEFAULT_INDENT, loadSettings } from "./settings.ts"
import { indentExtension, indentFor } from "./indent.ts"
import { extOf, sharedFolder, shebangInterpreter } from "./filekind.ts"
import { allModes, type Mode } from "./modes.ts"
import { SearchPanel, type SearchTarget } from "./searchpanel.ts"
import { replaceInDiskText, textOf, type Replacement } from "./search-core.ts"
import { equationFrom, MATH_PROMPT, mathOnSelections, requireSelection } from "./selmath.ts"
import { CASES, changeCase } from "./textcase.ts"
import { toggleQuotes } from "./quotes.ts"
import { sortSelectedLines } from "./linesort.ts"
import { overtypeInput, toggleOvertype } from "./overtype.ts"
import { colorsExtension } from "./colors.ts"
import { installOwoCopy, owoEnabled, owoExtension, owoNodes, owoText, setOwoEnabled } from "./owo.ts"
import { refreshDecorations, setTextReplace, textReplaceExtension } from "./textreplace.ts"
import { runFormatters } from "./format.ts"
import { runAutoRegex } from "./autoregex-io.ts"
import { type Diagnostic, forEachDiagnostic, forceLinting, linter, lintGutter, nextDiagnostic, previousDiagnostic } from "@codemirror/lint"
import { type Fix, fixText } from "./autoregex.ts"
import { go } from "@codemirror/lang-go"
import { json } from "@codemirror/lang-json"
import { javascript } from "@codemirror/lang-javascript"
import { css } from "@codemirror/lang-css"
import { html } from "@codemirror/lang-html"
import { markdown } from "@codemirror/lang-markdown"
import { yaml } from "@codemirror/lang-yaml"
import { rust } from "@codemirror/lang-rust"
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, type Completion, type CompletionContext } from "@codemirror/autocomplete"
import { hoverTooltip } from "@codemirror/view"
import { pairSelectOnDoubleClick } from "./pairselect.ts"
import { copyCursorLines, copyLines, hasSelection, pasteClipboard, pasteCopiedLines } from "./linecopy.ts"
import { applyBackground } from "./background.ts"
import { lspDecoField, lspOffset, setDiags, setSemantic, type LspDiag } from "./lspdecos.ts"
import { configureTerminals, focusTerminal, killTerminal, newTerminal, sendToFocusedTerminal, terminalHasFocus, terminalVisible, toggleTerminal, toggleTerminalMaximized } from "./terminal.ts"
import { contentChanges } from "./lspsync.ts"
import { LspManager, pathToUri, uriToPath, type LspDiagnostic, type LspLocation } from "./lsp.ts"
import { voidTheme } from "./theme.ts"
import { textChanges } from "./textdiff.ts"
import { copyToClipboard } from "./termkeys.ts"
import { formatPython, pybraceExtension, pybraceField } from "./pybrace.ts"
import {
  indentJumpDown,
  indentJumpUp,
  selectIndentJumpDown,
  selectIndentJumpUp,
} from "./indent-jump.ts"
import {
  expandBracketSection,
  resetExpandHistory,
  shrinkBracketSection,
} from "./brackets.ts"

// ---- Errors are shown, never swallowed -----------------------------------
const errorEl = document.getElementById("error")!
const infoEl = document.getElementById("info")!
const editorsEl = document.getElementById("editors")!

/** The message shown in the status bar right now, without its timestamp ("" when none), and when it was shown. */
let shownError = ""
let shownAt = ""
const pad2 = (n: number) => String(n).padStart(2, "0")

/** The text of something thrown: Tauri commands reject with a plain string, not an Error. */
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Shows `msg` with the time it happened; an empty message clears the status bar. */
function showErrorToUser(msg: string): void {
  shownError = msg
  if (msg === "") {
    shownAt = ""
    errorEl.title = ""
    return renderError()
  }
  const now = new Date()
  shownAt = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
  errorEl.title = `${now.toLocaleString()}\n${msg}` // the bar cuts long messages off
  renderError()
}

/** Draws the status bar message (owoified when that is on; the tooltip keeps the real text). */
function renderError(): void {
  if (shownError === "") errorEl.replaceChildren()
  else errorEl.replaceChildren(`${shownAt}  `, ...owoNodes(shownError))
}

// Double click on the message copies it (the real text, without the time and not owoified). The bar itself cannot be
// selected: clicks outside the panes are kept from taking the focus away.
errorEl.addEventListener("dblclick", () => {
  if (shownError === "") return
  copyToClipboard(shownError)
})

/** Redraws the UI text that is owoified (after owoify was switched on or off). */
function refreshOwoUi(): void {
  renderError()
  groups.forEach(renderTabs)
  if (!paletteEl.hidden && promptResolve === null) renderPicker()
  searchPanel.redraw()
}
window.addEventListener("error", (e) => showErrorToUser(e.message))

// Ctrl+V in the find box, the palette and other text fields (the editor and the terminals have their own).
window.addEventListener("keydown", (e) => {
  const field = e.target
  if (!(field instanceof HTMLInputElement) || !e.ctrlKey || e.altKey || e.code !== "KeyV") return
  e.preventDefault()
  void invoke<string>("clipboard_text").then((text) => {
    field.setRangeText(text.replace(/[\r\n]+/g, " "), field.selectionStart!, field.selectionEnd!, "end")
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
})
window.addEventListener("unhandledrejection", (e) =>
  showErrorToUser(String(e.reason?.message ?? e.reason)),
)

// ---- Buffers, groups (splits) and workspace -------------------------------------
interface Buffer {
  key: string // buffers with the same key are views of one file and stay in sync
  path: string | null // null = untitled
  state: EditorState
  dirty: boolean
  /** Where the tab was scrolled to when it was left (a position in the text plus an offset, so it survives height re-measuring); null until then. */
  scroll: StateEffect<unknown> | null
  /** The interpreter on the file's "#!" line that the language and indent of `state` were chosen with. */
  interpreter: string | null
}

interface Group {
  buffers: Buffer[]
  active: Buffer
  view: EditorView
  el: HTMLElement
  tabsEl: HTMLElement
}

const groups: Group[] = []
let focused: Group
/** Keys of the files an autosave is writing right now. */
const autosaving = new Set<string>()
let workspace: string | null = null
let untitledCount = 0

const baseName = (p: string) => p.split(/[\\/]/).pop()!

// ---- The language chosen with ^k m -------------------------------------------
/** Buffer key -> the chosen language. A saved file keeps it until the editor quits, even when its tab is closed. */
const chosenModes = new Map<string, Mode>()
/** Buffer key of an untitled buffer with a chosen language -> the path its language servers know it by (no such file exists). */
const untitledPaths = new Map<string, string>()

/**
 * The path that decides what kind of file a buffer is (highlighting, indent, formatters, rules): its own, or with a chosen
 * language one that ends in that language's extension. Null for an untitled buffer with no choice (treated as python).
 */
function kindPath(path: string | null, key: string): string | null {
  const mode = chosenModes.get(key)
  if (mode === undefined) return path
  return path === null ? `untitled.${mode.ext}` : `${path}.${mode.ext}`
}

/** The path language servers know a buffer by, or null when they cannot have it. */
const lspPathOf = (b: Buffer) => b.path ?? untitledPaths.get(b.key) ?? null

const nameOf = (b: Buffer) => (b.path === null ? `untitled.${chosenModes.get(b.key)?.ext ?? "py"}` : baseName(b.path))
const allBuffers = () => groups.flatMap((g) => g.buffers)
const groupOfView = (v: EditorView) => groups.find((g) => g.view === v)!
const bufferOfLspPath = (path: string) => allBuffers().find((b) => lspPathOf(b) === path)

/**
 * Buffer key -> the text last read from or written to disk (empty for a new untitled buffer).
 * A buffer counts as unsaved exactly when its text differs from this, so editing and then undoing is not "unsaved".
 */
const diskDocs = new Map<string, Text>()

/** The current text of a buffer: its view's while it is shown, its stored state's otherwise. */
const liveDoc = (b: Buffer): Text => (groups.find((g) => g.active === b)?.view.state ?? b.state).doc

/** Marks changes copied from another view of the same file, so they are not copied back. */
const synced = Annotation.define<boolean>()

// ---- Language (python gets the pybrace decorations) -----------------------
const languageSlot = new Compartment()

// ---- Indent (per file type, from the "indent" setting) -----------------------
const indentSlot = new Compartment()
let indentTable = DEFAULT_INDENT

/** Re-applies the indent setting to every open buffer (their file type may also have changed). */
function reconfigureIndent(): void {
  for (const g of groups) {
    for (const b of g.buffers) {
      const doc = (b === g.active ? g.view.state : b.state).doc
      const effects = indentSlot.reconfigure(indentExtension(indentTable, kindPath(b.path, b.key), doc.line(1).text))
      if (b === g.active) g.view.dispatch({ effects })
      else b.state = b.state.update({ effects }).state
    }
  }
}

/** Comment syntax for file types whose CodeMirror language has none (or there is no language at all), for ^/. */
const commentTokens = (tokens: { line?: string; block?: { open: string; close: string } }) =>
  EditorState.languageData.of(() => [{ commentTokens: tokens }])
const HASH_COMMENT = new Set(["sh", "bash", "zsh", "ksh", "fish", "nix", "toml", "conf", "cfg", "env", "rb", "pl", "r", "just", "make", "mk", "dockerfile", "makefile", "justfile", "gitignore"])
const C_COMMENT = { line: "//", block: { open: "/*", close: "*/" } }

/** Which interpreters run which file type, for files whose extension says nothing: the extension that type would have. */
function extensionOfInterpreter(interpreter: string): string | undefined {
  if (["sh", "bash", "zsh", "dash", "ksh", "fish"].includes(interpreter)) return "sh"
  if (interpreter.startsWith("python") || interpreter.startsWith("pypy")) return "py"
  if (["node", "nodejs", "deno", "bun"].includes(interpreter)) return "js"
  if (interpreter === "ruby") return "rb"
  if (interpreter === "perl") return "pl"
  return undefined
}

/** The editor language of a file: by its extension, else (extension unknown) by the interpreter on its "#!" line. */
function languageFor(bufferPath: string | null, key: string, firstLine: string) {
  const path = kindPath(bufferPath, key)
  if (path === null) return [python(), pybraceExtension]
  // A chosen language is not overruled by the "#!" line.
  const chosen = chosenModes.get(key)
  if (chosen !== undefined) return languageForExtension(chosen.ext, "") ?? []
  const base = path.slice(path.lastIndexOf("/") + 1).toLowerCase()
  const byExtension = languageForExtension(extOf(path).toLowerCase(), base)
  if (byExtension !== null) return byExtension
  const interpreter = shebangInterpreter(firstLine)
  const ext = interpreter === null ? undefined : extensionOfInterpreter(interpreter)
  return (ext === undefined ? null : languageForExtension(ext, "")) ?? []
}

/** The language for an extension (and file name), or null when that extension is not known. */
function languageForExtension(ext: string, base: string) {
  switch (ext) {
    case "py": return [python(), pybraceExtension]
    case "go": return [go()]
    // JSON itself has no comments, but these are read with them allowed (tsconfig, settings.jsonc, ...).
    case "json": case "jsonc": case "json5": return [json(), commentTokens(C_COMMENT)]
    case "jsonl": return [json()]
    case "ts": return [javascript({ typescript: true })]
    case "tsx": return [javascript({ typescript: true, jsx: true })]
    case "jsx": return [javascript({ jsx: true })]
    case "js": case "mjs": case "cjs": return [javascript()]
    case "css": return [css()]
    case "html": case "htm": return [html()]
    case "md": case "markdown": return [markdown()]
    case "yml": case "yaml": return [yaml()]
    case "rs": return [rust()]
    default: return HASH_COMMENT.has(ext) || HASH_COMMENT.has(base) ? [commentTokens({ line: "#" })] : null
  }
}

/**
 * Re-chooses the language and indent of `g`'s active buffer when the interpreter on its "#!" line is no longer the one they
 * were chosen with (the line was typed, changed or removed, or the buffer was edited while it was in the background).
 */
function syncFileKind(g: Group): void {
  const buf = g.active
  const firstLine = g.view.state.doc.line(1).text
  const interpreter = shebangInterpreter(firstLine)
  if (interpreter === buf.interpreter) return
  buf.interpreter = interpreter
  g.view.dispatch({
    effects: [languageSlot.reconfigure(languageFor(buf.path, buf.key, firstLine)), indentSlot.reconfigure(indentExtension(indentTable, kindPath(buf.path, buf.key), firstLine))],
  })
}

/** The indent of the buffer language servers know as `path`. */
function indentOfLspPath(path: string): number {
  const buf = bufferOfLspPath(path)
  if (buf === undefined) throw new Error(`${path} is not open`)
  return indentFor(indentTable, kindPath(buf.path, buf.key), liveDoc(buf).line(1).text)
}

/** Shows the active file in the desktop's file manager. */
async function revealActiveFile(): Promise<void> {
  const path = focused.active.path
  if (path === null) throw new Error("This file has not been saved yet, so it is not in any folder")
  await invoke("reveal_in_file_manager", { path })
}

/** Selects the next diagnostic of one severity in the focused file, or says there is none. */
function gotoNextDiagnostic(severity: "error" | "warning" | "info"): void {
  if (!nextDiagnosticOfSeverity(focused.view, severity)) showErrorToUser(`No ${severity}s in this file`)
}

/** A diagnostic's message for its tooltip, owoified like the rest of the UI text. */
function owoMessage(message: string): Node {
  const el = document.createElement("span")
  el.append(...owoNodes(message))
  return el
}

function toggleCommentOrError(view: EditorView): boolean {
  if (toggleComment(view)) return true
  throw new Error("No comment syntax known for this file type")
}

/** Replaces the numbers in the selection(s) with the result of an equation, or narrows the selections to the numbers a comparison keeps. */
async function runMathOnSelections(): Promise<void> {
  const view = focused.view
  requireSelection(view)
  const raw = await promptText(MATH_PROMPT, "")
  if (raw === null) return
  if (raw.trim() === "") throw new Error("Math on Selections: enter an equation")
  mathOnSelections(view, equationFrom(raw))
}

/** Ctrl+X with nothing selected cuts the whole line(s), newline included; otherwise the normal cut. */
function cutOrDeleteLines(view: EditorView): boolean {
  if (hasSelection(view)) return false
  copyCursorLines(view)
  return deleteLines(view)
}

/** Typing a bracket or quote over a selection wraps it instead of replacing it. */
const SURROUND: Record<string, string> = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" }
const surroundSelection = EditorView.inputHandler.of((view, _from, _to, text) => {
  const close = SURROUND[text]
  if (close === undefined || view.state.selection.ranges.every((r) => r.empty)) return false
  view.dispatch(
    view.state.changeByRange((r) =>
      r.empty
        ? { changes: { from: r.from, insert: text }, range: EditorSelection.cursor(r.from + text.length) }
        : {
            changes: [
              { from: r.from, insert: text },
              { from: r.to, insert: close },
            ],
            range: EditorSelection.range(r.from + text.length, r.to + text.length),
          },
    ),
    { userEvent: "input.type", scrollIntoView: true },
  )
  return true
})

// ---- Language servers -------------------------------------------------------------
const lsp = new LspManager()
const lspRoot = (path: string) => workspace ?? path.slice(0, path.lastIndexOf("/"))

// Semantic colouring (function / variable / class ...), diagnostics and dimmed unused code, all from the language server.
function toLspDiags(doc: Text, items: LspDiagnostic[], server: string): LspDiag[] {
  return items.map((d) => ({
    from: lspOffset(doc, d.range.start),
    to: lspOffset(doc, d.range.end),
    severity: (d.severity ?? 1) as LspDiag["severity"],
    message: d.message,
    source: d.source,
    tags: d.tags,
    server,
  }))
}

/** Hand the server's latest diagnostics for `path` to every buffer showing it (does nothing while they are stale). */
function applyDiagnostics(path: string): void {
  // A server whose diagnostics are for an older version of the text is left out; it publishes again for the current one.
  const sets = lsp.diagnosticsByServer(path, lspRoot(path))
  if (sets.length === 0) return
  const effectsFor = (doc: Text) => sets.map((s) => setDiags.of({ server: s.server, diags: toLspDiags(doc, s.items, s.server) }))
  for (const b of allBuffers()) {
    if (lspPathOf(b) !== path) continue
    const shown = groups.find((g) => g.active === b)
    if (shown) {
      shown.view.dispatch({ effects: effectsFor(shown.view.state.doc) })
      forceLinting(shown.view)
    } else b.state = b.state.update({ effects: effectsFor(b.state.doc) }).state
  }
}

const semanticTimers = new Map<string, number>()
/** Fetch semantic tokens shortly after a change; servers still loading the project answer with none, so retry a few times. */
function scheduleSemantic(path: string, attempt = 0, delay = 250): void {
  clearTimeout(semanticTimers.get(path))
  semanticTimers.set(
    path,
    window.setTimeout(async () => {
      if (!lsp.handles(path)) return // its language was changed meanwhile
      const res = await lsp.semanticTokens(path, lspRoot(path))
      if (res === null || res.version !== lsp.currentVersion(path)) return
      let anyText = false
      for (const b of allBuffers()) {
        if (lspPathOf(b) !== path) continue
        const shown = groups.find((g) => g.active === b)
        const doc = (shown ? shown.view.state : b.state).doc
        anyText = doc.length > 0
        const marks = res.tokens.map((t) =>
          Decoration.mark({ class: `tok-${t.type}` }).range(
            lspOffset(doc, { line: t.line, character: t.start }),
            lspOffset(doc, { line: t.line, character: t.start + t.length }),
          ),
        )
        const effects = [setSemantic.of(Decoration.set(marks, true))]
        if (shown) shown.view.dispatch({ effects })
        else b.state = b.state.update({ effects }).state
      }
      if (res.tokens.length === 0 && anyText && attempt < 3) scheduleSemantic(path, attempt + 1, 800 * (attempt + 1))
    }, delay),
  )
}

lsp.onDiagnostics = (path) => {
  applyDiagnostics(path)
  scheduleSemantic(path)
}

function lspPosition(view: EditorView) {
  const head = view.state.selection.main.head
  const line = view.state.doc.lineAt(head)
  return { line: line.number - 1, character: head - line.from }
}

async function gotoLocation(loc: LspLocation): Promise<void> {
  // Prefer the file's tab in the focused split, then any other split, and only then open it here.
  await showLspPath(loc.path)
  const view = focused.view
  const doc = view.state.doc
  const at = (p: { line: number; character: number }) => lspOffset(doc, p)
  const from = at(loc.range.start)
  revealSelection(view, from, at(loc.range.end))
}

/** Brings the file up: its tab in the focused split, else in any other split, else it is opened here. */
async function showLspPath(path: string): Promise<void> {
  const inFocused = focused.buffers.find((b) => lspPathOf(b) === path)
  if (inFocused) return activate(focused, inFocused)
  const other = bufferOfLspPath(path)
  if (other) return activateBuffer(other)
  await openPath(path)
}

/** True when `pos` is drawn inside the middle 66% of the editor's viewport. */
function inMiddleOfViewport(view: EditorView, pos: number): boolean {
  const coords = view.coordsAtPos(pos)
  const box = view.scrollDOM.getBoundingClientRect()
  return coords !== null && coords.top >= box.top + box.height * 0.17 && coords.bottom <= box.top + box.height * 0.83
}

/** Select anchor..head; scroll only when the cursor is outside the middle 66% of the viewport, then centre it. */
function revealSelection(view: EditorView, anchor: number, head: number): void {
  view.dispatch({
    selection: { anchor, head },
    effects: inMiddleOfViewport(view, head) ? [] : EditorView.scrollIntoView(head, { y: "center" }),
  })
  view.focus()
}

// ---- Cursor history across all files (mouse back / forward) --------------------------
interface NavEntry {
  key: string
  /** The whole selection, so going back restores multiple cursors / selections too. */
  ranges: { anchor: number; head: number }[]
  main: number
}
const nav: NavEntry[] = []
let navIdx = -1
let navigating = false

const sameRanges = (a: NavEntry, b: NavEntry) =>
  a.main === b.main && a.ranges.length === b.ranges.length && a.ranges.every((r, i) => r.anchor === b.ranges[i].anchor && r.head === b.ranges[i].head)

/** Whether `a` -> `b` is only a small move (every range stays on its line and keeps being empty / not empty). */
function minorMove(doc: Text, a: NavEntry, b: NavEntry): boolean {
  return (
    a.key === b.key &&
    a.main === b.main &&
    a.ranges.length === b.ranges.length &&
    a.ranges.every((r, i) => {
      const o = b.ranges[i]
      return doc.lineAt(Math.min(r.head, doc.length)).number === doc.lineAt(o.head).number && (r.anchor === r.head) === (o.anchor === o.head)
    })
  )
}

/** `userEvent` is that of the transaction that moved the cursor: finding occurrences is always its own history entry. */
function navRecord(key: string, state: EditorState, userEvent = ""): void {
  if (navigating) return
  const sel = state.selection
  const e: NavEntry = { key, ranges: sel.ranges.map((r) => ({ anchor: r.anchor, head: r.head })), main: sel.mainIndex }
  const top = nav[navIdx]
  if (top && top.key === key && sameRanges(top, e)) return
  nav.length = navIdx + 1 // moving after going back drops the forward entries
  // Moves within one line replace each other, so the history is not one entry per keystroke.
  if (top && !userEvent.startsWith("select.search") && minorMove(state.doc, top, e)) nav[navIdx] = e
  else {
    nav.push(e)
    if (nav.length > 500) nav.shift()
    navIdx = nav.length - 1
  }
}

async function navGo(delta: -1 | 1): Promise<void> {
  navigating = true
  try {
    for (let idx = navIdx + delta; idx >= 0 && idx < nav.length; idx += delta) {
      const e = nav[idx]
      const inFocused = focused.buffers.find((b) => b.key === e.key)
      const other = groups.find((g) => g.buffers.some((b) => b.key === e.key))
      if (inFocused) activate(focused, inFocused)
      else if (other) {
        setFocused(other)
        activate(other, other.buffers.find((b) => b.key === e.key)!)
      } else if (e.key.startsWith("untitled:")) continue // that buffer was closed
      else await openPath(e.key)
      navIdx = idx
      const view = focused.view
      const len = view.state.doc.length
      const ranges = e.ranges.map((r) => EditorSelection.range(Math.min(r.anchor, len), Math.min(r.head, len)))
      const head = ranges[e.main].head
      view.dispatch({
        selection: EditorSelection.create(ranges, e.main),
        effects: inMiddleOfViewport(view, head) ? [] : EditorView.scrollIntoView(head, { y: "center" }),
      })
      view.focus()
      return
    }
  } finally {
    navigating = false
  }
}

configureTerminals(
  () => workspace ?? "",
  () => focused.view.focus(),
)
// CodeMirror's tab-focus mode (Ctrl+M, or Escape for two seconds) makes it ignore Tab, +Tab, ^Tab and ^+Tab, so they stop
// indenting and switching tabs. This editor never wants that: switch it off before the key reaches CodeMirror.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Tab") for (const g of groups) g.view.setTabFocusMode(false)
  },
  true,
)

window.addEventListener(
  "keydown",
  (e) => {
    if (!e.ctrlKey || e.altKey) return
    const stop = () => (e.preventDefault(), e.stopPropagation())
    if (e.code === "Backquote") (stop(), void toggleTerminal())
    else if (e.code === "Backslash" && terminalHasFocus()) (stop(), void newTerminal())
    else if (e.code === "KeyJ" && e.shiftKey) (stop(), toggleTerminalMaximized()) // throws (and is shown) when no terminal is open
  },
  true,
)

// ---- App shortcuts: not tied to one file pane, so they work wherever the focus is (an editor, a terminal, nowhere) -----
const CHORD_PREFIX = "Mod-k "
/** How long a terminal waits for the key after Ctrl+K before giving the Ctrl+K to the shell after all. */
const CHORD_TIMEOUT_MS = 2000
/** When Ctrl+K was pressed and the key that completes the chord is awaited; 0 when no chord is pending. */
let chordStartedAt = 0

/** Does the keydown `e` match one key of a CodeMirror style binding such as "Mod-Shift-p", "Ctrl-Tab" or "o"? */
function stepMatches(e: KeyboardEvent, step: string): boolean {
  const parts = step.split("-")
  const key = parts.pop()!
  const mods = new Set(parts)
  const ctrl = mods.has("Mod") || mods.has("Ctrl")
  if (e.ctrlKey !== ctrl || e.shiftKey !== mods.has("Shift") || e.altKey !== mods.has("Alt") || e.metaKey) return false
  return e.key.toLowerCase() === key.toLowerCase() || e.code === key
}

/** Handles `e` as an app shortcut. True when it was one (and so must reach neither the editor nor the shell). */
function runAppShortcut(e: KeyboardEvent): boolean {
  if (e.key === "Control" || e.key === "Shift" || e.key === "Alt" || e.key === "Meta") return false
  const stop = () => (e.preventDefault(), e.stopPropagation())
  if (chordStartedAt !== 0) {
    const fresh = Date.now() - chordStartedAt <= CHORD_TIMEOUT_MS
    chordStartedAt = 0
    const second = appShortcuts.find((s) => s.keys.startsWith(CHORD_PREFIX) && stepMatches(e, s.keys.slice(CHORD_PREFIX.length)))
    if (fresh && second) return (stop(), void second.run(), true)
    // Not a chord after all: a shell gets the Ctrl+K it was denied, then this key as it normally would.
    if (fresh && terminalHasFocus()) sendToFocusedTerminal("\x0b")
    return false
  }
  if (stepMatches(e, "Mod-k")) {
    stop()
    const startedAt = (chordStartedAt = Date.now())
    setTimeout(() => {
      if (chordStartedAt !== startedAt) return
      chordStartedAt = 0
      if (terminalHasFocus()) sendToFocusedTerminal("\x0b")
    }, CHORD_TIMEOUT_MS)
    return true
  }
  const hit = appShortcuts.find((s) => !s.keys.includes(" ") && stepMatches(e, s.keys))
  if (!hit) return false
  stop()
  void hit.run()
  return true
}

// The picker's own input handles its keys itself.
window.addEventListener("keydown", (e) => void (!paletteEl.contains(e.target as Node) && runAppShortcut(e)), true)

// ---- Focus: some pane (an editor or a terminal) always has it --------------------------------------------------------
// Clicking something that cannot take focus (the status bar, the empty tab bar, ...) must not take it away from the pane.
document.addEventListener("mousedown", (e) => {
  if ((e.target as Element).closest("input, textarea, .cm-editor, .term-pane, #palette")) return
  e.preventDefault()
})
let lastPaneIsTerminal = false
document.addEventListener("focusin", (e) => {
  const t = e.target as Element
  if (t.closest(".term-pane")) lastPaneIsTerminal = true
  else if (t.closest(".cm-editor")) lastPaneIsTerminal = false
})
/** True when the page's text selection is inside a tooltip (hover info, diagnostics). */
function selectionInTooltip(): boolean {
  const node = getSelection()?.anchorNode
  if (node === null || node === undefined) return false
  return (node instanceof Element ? node : node.parentElement)?.closest(".cm-tooltip") != null
}
// With the focus left on a tooltip's text, Ctrl+C copies it; any other key goes back to the editor it was meant for.
window.addEventListener(
  "keydown",
  (e) => {
    if (document.activeElement !== document.body || !selectionInTooltip()) return
    if (e.key === "Control" || e.key === "Shift" || e.key === "Alt" || e.key === "Meta") return
    if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") return
    getSelection()!.removeAllRanges()
    if (lastPaneIsTerminal && terminalVisible()) focusTerminal()
    else focused.view.focus()
  },
  true,
)
// If the focus still ends up nowhere (while this window is active and no picker is open), give it back.
document.addEventListener("focusout", (e) => {
  if (e.relatedTarget !== null) return
  requestAnimationFrame(() => {
    if (!document.hasFocus() || !paletteEl.hidden || document.activeElement !== document.body) return
    if (selectionInTooltip()) return // text is being selected in a hover tooltip to copy it: giving the editor the focus would drop that
    if (lastPaneIsTerminal && terminalVisible()) focusTerminal()
    else focused.view.focus()
  })
})

// Tooltips (hover info, completions) scroll exactly like the editor does: no smooth or kinetic scrolling.
document.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey) return
    const tip = (e.target as Element).closest(".cm-tooltip")
    if (tip === null) return
    for (let el = e.target as HTMLElement | null; el !== null && tip.contains(el); el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue
      const overflow = getComputedStyle(el)
      if (!/auto|scroll/.test(overflow.overflowY + overflow.overflowX)) continue
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? el.clientHeight : 1
      const speed = e.altKey ? 4 : 1
      el.scrollTop += e.deltaY * unit * speed
      el.scrollLeft += e.deltaX * unit * speed
      return
    }
  },
  { passive: false, capture: true },
)

// Browser back / forward keys (XF86Back / XF86Forward, evdev 158 / 159) and their legacy key codes.
window.addEventListener(
  "keydown",
  (e) => {
    const back = e.key === "BrowserBack" || e.code === "BrowserBack" || e.key === "XF86Back" || e.keyCode === 166
    const fwd = e.key === "BrowserForward" || e.code === "BrowserForward" || e.key === "XF86Forward" || e.keyCode === 167
    if (!back && !fwd) return
    e.preventDefault()
    void navGo(back ? -1 : 1)
  },
  true,
)

for (const type of ["mousedown", "mouseup", "auxclick"] as const) {
  window.addEventListener(type, (e) => {
    if (e.button !== 3 && e.button !== 4) return
    e.preventDefault() // keep the webview from doing its own history navigation
    if (type === "mousedown") void navGo(e.button === 3 ? -1 : 1)
  })
}

const NEEDS_PATH = "save the file or pick its language (^k m) first: language servers need it"

async function lspLookup(method: "textDocument/definition" | "textDocument/references", at?: number): Promise<void> {
  const path = lspPathOf(focused.active)
  if (path === null) throw new Error(NEEDS_PATH)
  const pos = lspPosition(focused.view)
  if (at !== undefined) {
    const line = focused.view.state.doc.lineAt(at)
    pos.line = line.number - 1
    pos.character = at - line.from
  }
  const locs = await lsp.locations(method, path, lspRoot(path), pos)
  const onSelf = (l: LspLocation) =>
    l.path === path &&
    (l.range.start.line < pos.line || (l.range.start.line === pos.line && l.range.start.character <= pos.character)) &&
    (l.range.end.line > pos.line || (l.range.end.line === pos.line && l.range.end.character >= pos.character))
  // Already on the definition: show the references instead of jumping to itself.
  if (method === "textDocument/definition" && locs.length > 0 && locs.some(onSelf)) return lspLookup("textDocument/references")
  if (locs.length === 0) return showErrorToUser(method === "textDocument/definition" ? "No definition found" : "No references found")
  if (locs.length === 1) return gotoLocation(locs[0])
  const rel = (p: string) => (workspace !== null && p.startsWith(workspace + "/") ? p.slice(workspace.length + 1) : p)
  const textOf = async (l: LspLocation) => {
    const open = bufferOfLspPath(l.path)
    const text = open ? (open === focused.active ? focused.view.state : open.state).doc.toString() : await invoke<string>("read_text", { path: l.path })
    return text.split("\n")[l.range.start.line].trim()
  }
  const items: Item[] = []
  for (const l of locs) {
    items.push({ label: `${rel(l.path)}:${l.range.start.line + 1}  ${await textOf(l)}`, path: l.path, run: () => gotoLocation(l) })
  }
  showPicker(items, method === "textDocument/definition" ? "Definitions" : "References")
}

const SYMBOL_KINDS = [
  "", "File", "Module", "Namespace", "Package", "Class", "Method", "Property", "Field", "Constructor", "Enum", "Interface",
  "Function", "Variable", "Constant", "String", "Number", "Boolean", "Array", "Object", "Key", "Null", "EnumMember",
  "Struct", "Event", "Operator", "TypeParameter",
]

/** Ctrl+Shift+O: pick one of the file's symbols (functions, classes, ...) to jump to. */
async function gotoSymbol(): Promise<void> {
  const path = lspPathOf(focused.active)
  if (path === null) throw new Error(NEEDS_PATH)
  const symbols = await lsp.documentSymbols(path, lspRoot(path))
  if (symbols.length === 0) return showErrorToUser("No symbols found")
  showPicker(
    symbols.map((sym) => ({
      label: `${sym.container === "" ? "" : sym.container + "."}${sym.name}  ${SYMBOL_KINDS[sym.kind]}  :${sym.range.start.line + 1}`,
      run: () => gotoLocation({ path, range: sym.range }),
    })),
    "Go to symbol",
  )
}

// ---- Hover, completion, rename ----------------------------------------------------
function docPos(view: EditorView, p: { line: number; character: number }): number {
  return lspOffset(view.state.doc, p)
}

function hoverText(contents: any): string {
  if (typeof contents === "string") return contents
  if (Array.isArray(contents)) return contents.map(hoverText).join("\n\n")
  if (typeof contents.value === "string") {
    return contents.language ? "```\n" + contents.value + "\n```" : contents.value
  }
  throw new Error("unsupported hover contents: " + JSON.stringify(contents))
}

/** Tiny markdown subset: ``` fenced code, everything else plain text. */
function renderHover(text: string): HTMLElement {
  const root = document.createElement("div")
  root.className = "hover-info"
  text.split("```").forEach((part, i) => {
    if (i % 2 === 1) {
      const pre = document.createElement("pre")
      pre.replaceChildren(...owoNodes(part.replace(/^[^\n]*\n/, "").trimEnd()))
      root.append(pre)
    } else if (part.trim() !== "") {
      const p = document.createElement("div")
      p.className = "hover-text"
      p.replaceChildren(...owoNodes(part.trim().replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")))
      root.append(p)
    }
  })
  return root
}

const lspHover = hoverTooltip(async (view, pos) => {
  const path = lspPathOf(groupOfView(view).active)
  if (path === null || !lsp.handles(path)) return null
  const line = view.state.doc.lineAt(pos)
  const answers = await lsp.callAll("textDocument/hover", path, lspRoot(path), {
    textDocument: { uri: pathToUri(path) },
    position: { line: line.number - 1, character: pos - line.from },
  })
  // Every server that has something to say; the first one's range marks the hovered token.
  const hovers = answers.map((a) => a.result).filter((r) => r !== null && hoverText(r.contents).trim() !== "")
  if (hovers.length === 0) return null
  const text = hovers.map((h) => hoverText(h.contents)).join("\n\n---\n\n")
  const res = hovers.find((h) => h.range) ?? hovers[0]
  const word = view.state.wordAt(pos)
  const from = res.range ? docPos(view, res.range.start) : (word?.from ?? pos)
  const to = res.range ? docPos(view, res.range.end) : (word?.to ?? pos)
  return { pos: from, end: to, above: true, create: () => ({ dom: renderHover(text) }) }
}, { hideOnChange: true })

const COMPLETION_TYPES: Record<number, string> = {
  2: "method", 3: "function", 4: "function", 5: "property", 6: "variable", 7: "class", 8: "interface",
  9: "namespace", 10: "property", 13: "enum", 14: "keyword", 20: "enum", 21: "constant", 22: "class", 25: "type",
}

async function lspComplete(ctx: CompletionContext) {
  const path = lspPathOf(groupOfView(ctx.view!).active)
  if (path === null || !lsp.handles(path)) return null
  const word = ctx.matchBefore(/\w*/)!
  const prev = word.from > 0 ? ctx.state.sliceDoc(word.from - 1, word.from) : ""
  if (!ctx.explicit && word.from === word.to && prev !== ".") return null
  const line = ctx.state.doc.lineAt(ctx.pos)
  const answers = await lsp.callAll("textDocument/completion", path, lspRoot(path), {
    textDocument: { uri: pathToUri(path) },
    position: { line: line.number - 1, character: ctx.pos - line.from },
    context: { triggerKind: 1 },
  })
  const lists = answers.map((a) => a.result).filter((r) => r !== null)
  const items: any[] = lists.flatMap((r) => (Array.isArray(r) ? r : r.items))
  const incomplete = lists.some((r) => !Array.isArray(r) && r.isIncomplete)
  if (items.length === 0) return null
  const first = items.find((i) => i.textEdit?.range)
  const from = first ? docPos(ctx.view!, (first.textEdit.range ?? first.textEdit.insert).start) : word.from
  // Servers differ: gopls filters by the typed prefix itself, typescript-language-server sends everything.
  // So filter here, and use the server's sortText as the tie-break order.
  const ranked = [...items].sort((a, b) => (a.sortText ?? a.label).localeCompare(b.sortText ?? b.label))
  const options: Completion[] = ranked.map((i, n) => ({
    label: i.label,
    detail: i.detail,
    type: COMPLETION_TYPES[i.kind],
    apply: i.textEdit?.newText ?? i.insertText ?? i.label,
    boost: Math.max(-99, 50 - n),
  }))
  // A complete list can be narrowed locally while typing; an incomplete one must be asked for again.
  return { from, options, validFor: incomplete ? undefined : /^\w*$/ }
}

async function promptText(placeholder: string, initial: string): Promise<string | null> {
  return new Promise((resolve) => {
    rememberFocusBeforePicker()
    promptResolve = resolve
    pickerItems = []
    paletteInput.placeholder = placeholder
    paletteEl.hidden = false
    paletteInput.value = initial
    renderPicker()
    paletteInput.focus()
    paletteInput.select()
  })
}

/** Apply an LSP WorkspaceEdit (`changes` or `documentChanges`); edited files stay open as unsaved buffers. */
async function applyWorkspaceEdit(edit: any): Promise<void> {
  const perFile: [string, any[]][] = []
  if (edit.changes) for (const [uri, edits] of Object.entries<any[]>(edit.changes)) perFile.push([uriToPath(uri), edits])
  for (const dc of edit.documentChanges ?? []) {
    if (!dc.textDocument) throw new Error(`workspace edit operation "${dc.kind}" is not supported`)
    perFile.push([uriToPath(dc.textDocument.uri), dc.edits])
  }
  const origin = focused.active
  for (const [path, edits] of perFile) {
    const shown = groups.find((g) => lspPathOf(g.active) === path)
    if (!shown) await showLspPath(path)
    const v = (shown ?? focused).view
    v.dispatch({
      changes: edits.map((e) => ({ from: docPos(v, e.range.start), to: docPos(v, e.range.end), insert: e.newText })),
    })
  }
  if (focused.active !== origin && focused.buffers.includes(origin)) activate(focused, origin)
}

lsp.onStartFailed = (id, e) => showErrorToUser(`Language server ${id} did not start: ${e instanceof Error ? e.message : String(e)}`)

lsp.onApplyEdit = async (edit) => {
  try {
    await applyWorkspaceEdit(edit)
  } catch (e) {
    showErrorToUser(errorText(e))
    throw e
  }
}

/** Replaces the whole match behind an auto-regex diagnostic (now at `from`..`to`) with what `fix` makes of it. */
function applyAutoRegexFix(view: EditorView, fix: Fix, from: number, to: number): void {
  const matchFrom = from - fix.before
  const matchTo = to + fix.after
  view.dispatch({ changes: { from: matchFrom, to: matchTo, insert: fixText(view.state.doc.toString(), fix, matchFrom, matchTo) }, userEvent: "input.fix" })
}

async function codeActions(): Promise<void> {
  const view = focused.view
  const path = lspPathOf(focused.active)
  const sel = view.state.selection.main
  // The @replace fixes of the auto-regex diagnostics under the selection come first; they need no language server.
  const ruleFixes: Item[] = []
  forEachDiagnostic(view.state, (d, from, to) => {
    if (from > sel.to || to < sel.from) return
    for (const a of d.actions ?? []) ruleFixes.push({ label: a.name, run: () => a.apply(view, from, to) })
  })
  if (ruleFixes.length > 0 && (path === null || !lsp.handles(path))) return showPicker(ruleFixes, "Code actions")
  if (path === null) throw new Error(NEEDS_PATH)
  const pos = (offset: number) => {
    const l = view.state.doc.lineAt(offset)
    return { line: l.number - 1, character: offset - l.from }
  }
  const range = { start: pos(sel.from), end: pos(sel.to) }
  const before = (a: { line: number; character: number }, b: { line: number; character: number }) =>
    a.line < b.line || (a.line === b.line && a.character <= b.character)
  // Each server is sent its own diagnostics, and an action is run by the server that offered it.
  const published = lsp.diagnosticsByServer(path, lspRoot(path))
  const answers = await lsp.callAll("textDocument/codeAction", path, lspRoot(path), (server: string) => ({
    textDocument: { uri: pathToUri(path) },
    range,
    context: {
      diagnostics: (published.find((p) => p.server === server)?.items ?? []).filter(
        (d) => before(d.range.start, range.end) && before(range.start, d.range.end),
      ),
      triggerKind: 1,
    },
  }))
  const actions = answers.flatMap(({ server, result }) => ((result as any[] | null) ?? []).map((action) => ({ server, action })))
  if (actions.length === 0 && ruleFixes.length === 0) return showErrorToUser("No code actions here")
  const run = async (server: string, action: any) => {
    if (typeof action.command === "string") return execServerCommand(path, action, server) // a bare Command
    let a = action
    if (!a.edit && a.data !== undefined) a = await lsp.call("codeAction/resolve", path, lspRoot(path), a, server)
    if (a.edit) await applyWorkspaceEdit(a.edit)
    if (a.command) await execServerCommand(path, a.command, server)
  }
  showPicker(
    [...ruleFixes, ...actions.map(({ server, action }): Item => ({ label: action.title, run: () => run(server, action) }))],
    "Code actions",
  )
}

/**
 * Commands the *client* has to carry out: the server offers them in code actions but does not implement
 * workspace/executeCommand for them (the VS Code extension does it, so we do too).
 */
const CLIENT_COMMANDS: Record<string, (path: string, server: string) => Promise<void>> = {
  // vscode-json-languageserver "Sort JSON": ask it for the sorted text as edits, then apply them.
  "json.sort": async (path, server) => {
    const edits = await lsp.call("json/sort", path, lspRoot(path), {
      uri: pathToUri(path),
      options: { tabSize: Math.abs(indentOfLspPath(path)), insertSpaces: indentOfLspPath(path) > 0 },
    }, server)
    await applyWorkspaceEdit({ changes: { [pathToUri(path)]: edits } })
  },
}

async function execServerCommand(path: string, cmd: { command: string; arguments?: unknown[] }, server: string): Promise<void> {
  const clientSide = CLIENT_COMMANDS[cmd.command]
  if (clientSide) return clientSide(path, server)
  await lsp.call("workspace/executeCommand", path, lspRoot(path), { command: cmd.command, arguments: cmd.arguments }, server)
}

async function renameSymbol(): Promise<void> {
  const view = focused.view
  const path = lspPathOf(focused.active)
  if (path === null) throw new Error(NEEDS_PATH)
  const word = view.state.wordAt(view.state.selection.main.head)
  if (!word) return showErrorToUser("Put the cursor on a token to rename it")
  // Ask the server first, so a token that cannot be renamed is reported before a name is typed, not after.
  const prepared = await lsp.prepareRename(path, lspRoot(path), lspPosition(view))
  if (prepared === null) return showErrorToUser("Cannot rename here")
  const current = prepared === undefined ? view.state.sliceDoc(word.from, word.to) : (prepared.placeholder ?? view.state.sliceDoc(docPos(view, prepared.range.start), docPos(view, prepared.range.end)))
  const name = await promptText("New name", current)
  if (name === null || name === "" || name === current) return
  const res = await lsp.rename(path, lspRoot(path), {
    textDocument: { uri: pathToUri(path) },
    position: lspPosition(view),
    newName: name,
  })
  if (res === null) return showErrorToUser("Cannot rename here")
  await applyWorkspaceEdit(res)
}

// ---- Choosing a file's language (^k m) ----------------------------------------
/** Takes away colours and diagnostics that came from servers which no longer handle the buffers of `key`. */
function clearServerDecorations(key: string, servers: string[]): void {
  const effects = [setSemantic.of(Decoration.none), ...servers.map((server) => setDiags.of({ server, diags: [] }))]
  for (const g of groups) {
    for (const b of g.buffers) {
      if (b.key !== key) continue
      if (b === g.active) {
        g.view.dispatch({ effects })
        forceLinting(g.view)
      } else b.state = b.state.update({ effects }).state
    }
  }
}

/** Closes the made-up document of an untitled buffer in its language servers. */
function forgetUntitled(buf: Buffer): void {
  if (buf.path !== null) return
  const path = untitledPaths.get(buf.key)
  if (path !== undefined) {
    clearTimeout(semanticTimers.get(path))
    lsp.setMode(path, lspRoot(path), null, () => "")
    lsp.close(path, lspRoot(path))
  }
  untitledPaths.delete(buf.key)
  chosenModes.delete(buf.key)
}

/** `mode` null goes back to choosing by the file's name and "#!" line. */
function setLanguage(buf: Buffer, mode: Mode | null): void {
  const text = () => bufferText(buf)
  let removed: string[] = []
  if (buf.path === null) {
    const old = untitledPaths.get(buf.key)
    if (old !== undefined) {
      clearTimeout(semanticTimers.get(old))
      removed = lsp.close(old, lspRoot(old))
      lsp.setMode(old, lspRoot(old), null, text)
      untitledPaths.delete(buf.key)
    }
  }
  if (mode === null) chosenModes.delete(buf.key)
  else chosenModes.set(buf.key, mode)
  if (buf.path === null && mode !== null) {
    untitledPaths.set(buf.key, `${workspace ?? "/tmp"}/void-${buf.key.replace(":", "-")}.${mode.ext}`)
  }

  for (const g of groups) {
    for (const b of g.buffers) {
      if (b.key !== buf.key) continue
      const firstLine = (b === g.active ? g.view.state : b.state).doc.line(1).text
      const effects = [languageSlot.reconfigure(languageFor(b.path, b.key, firstLine)), indentSlot.reconfigure(indentExtension(indentTable, kindPath(b.path, b.key), firstLine))]
      if (b === g.active) g.view.dispatch({ effects })
      else b.state = b.state.update({ effects }).state
    }
  }

  const path = lspPathOf(buf)
  if (path !== null) {
    clearTimeout(semanticTimers.get(path))
    removed = [...removed, ...lsp.setMode(path, lspRoot(path), mode, text)]
  }
  clearServerDecorations(buf.key, removed)
  if (path !== null && lsp.handles(path)) {
    if (!lsp.isOpen(path)) lsp.open(path, lspRoot(path), text())
    applyDiagnostics(path)
    scheduleSemantic(path)
  }
  groups.forEach(renderTabs)
  setFocused(focused)
}

/** A buffer is being saved under a new name: a chosen language only goes along to a name without an extension. */
function moveChosenMode(buf: Buffer, path: string, contents: string): void {
  const mode = chosenModes.get(buf.key)
  const old = lspPathOf(buf)
  if (old !== null) {
    clearTimeout(semanticTimers.get(old))
    if (buf.path === null) {
      clearServerDecorations(buf.key, lsp.close(old, lspRoot(old)))
      lsp.setMode(old, lspRoot(old), null, () => contents)
      untitledPaths.delete(buf.key)
    }
    if (mode !== undefined) chosenModes.delete(buf.key)
  } else chosenModes.delete(buf.key)
  const keep = mode !== undefined && extOf(path) === ""
  if (keep) chosenModes.set(path, mode)
  else chosenModes.delete(path)
  lsp.setMode(path, lspRoot(path), keep ? mode : null, () => contents)
}

function pickLanguage(): void {
  const buf = focused.active
  const current = chosenModes.get(buf.key)
  const items: Item[] = [
    { label: `${current === undefined ? "● " : ""}Auto (by file name)`, run: () => setLanguage(buf, null) },
    ...allModes(lsp.extensions()).map((mode): Item => {
      const servers = lsp.serversForMode(mode)
      return {
        label: `${current?.ext === mode.ext ? "● " : ""}${mode.label} (.${mode.ext})${servers.length ? "  —  " + servers.join(", ") : ""}`,
        run: () => setLanguage(buf, mode),
      }
    }),
  ]
  showPicker(items, `Language of ${nameOf(buf)}`)
}

// ---- Search toggles (Alt+R / Alt+W / Alt+C) ---------------------------------
function toggleSearch(flag: "caseSensitive" | "regexp" | "wholeWord") {
  return (v: EditorView): boolean => {
    const q = getSearchQuery(v.state)
    v.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: q.search,
          replace: q.replace,
          caseSensitive: flag === "caseSensitive" ? !q.caseSensitive : q.caseSensitive,
          regexp: flag === "regexp" ? !q.regexp : q.regexp,
          wholeWord: flag === "wholeWord" ? !q.wholeWord : q.wholeWord,
        }),
      ),
    })
    return true
  }
}

// ---- Commands ----------------------------------------------------------------
interface Item {
  label: string
  run: () => unknown
  path?: string // absolute path, for file icons
}

const run = (fn: () => unknown) => () => (void fn(), true)

const panelScope = "editor search-panel"

/**
 * Shortcuts that are not tied to one file pane. They work in the editors and, through runTerminalAppShortcut, while a
 * terminal has the focus. Keys are in CodeMirror's syntax ("Mod-k o" is the chord Ctrl+K, then o).
 */
const appShortcuts: { keys: string; run: () => unknown }[] = [
  { keys: "Mod-n", run: newFile },
  { keys: "Mod-o", run: openFile },
  { keys: "Mod-k Mod-o", run: openFolder },
  { keys: "Mod-k u", run: closeAll },
  { keys: "Mod-k m", run: pickLanguage },
  { keys: "Mod-p", run: quickOpen },
  { keys: "Mod-Shift-p", run: () => showPicker(commands, "Type a command") },
  { keys: "Mod-Shift-Alt-f", run: () => searchPanel.open() },
  { keys: "Mod-,", run: openSettingsFile },
  { keys: "Mod-Shift-t", run: reopenClosedTab },
  { keys: "Ctrl-Tab", run: () => cycle(1) },
  { keys: "Ctrl-Shift-Tab", run: () => cycle(-1) },
]

const vscodeKeys: KeyBinding[] = [
  { key: "Mod-d", run: deleteLines },
  { key: "Mod-x", run: cutOrDeleteLines },
  { key: "Mod-c", run: copyLines },
  { key: "Mod-v", run: pasteClipboard },
  { key: "Mod-Shift-v", run: pasteClipboard },
  { key: "Mod-e", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-Shift-l", run: selectAllOccurrences, preventDefault: true },
  { key: "Shift-Alt-i", run: cursorsAtLineEnds, preventDefault: true },
  { key: "Shift-Alt-o", run: run(revealActiveFile), preventDefault: true },
  { key: "Mod-Shift-\\", run: cursorMatchingBracket },
  { key: "Mod-ArrowUp", run: indentJumpUp, shift: selectIndentJumpUp },
  { key: "Mod-ArrowDown", run: indentJumpDown, shift: selectIndentJumpDown },
  { key: "Alt-ArrowUp", run: moveLineUp, preventDefault: true },
  { key: "Alt-ArrowDown", run: moveLineDown, preventDefault: true },
  { key: "Shift-Alt-ArrowUp", run: copyLineUp, preventDefault: true },
  { key: "Shift-Alt-ArrowDown", run: copyLineDown, preventDefault: true },
  // Same as the browser back / forward keys and the mouse side buttons (the split focus commands are in the palette).
  { key: "Alt-ArrowLeft", run: run(() => navGo(-1)), preventDefault: true },
  { key: "Alt-ArrowRight", run: run(() => navGo(1)), preventDefault: true },
  { key: "Mod-Alt-ArrowLeft", run: run(() => moveTab(-1)), preventDefault: true },
  { key: "Mod-Alt-ArrowRight", run: run(() => moveTab(1)), preventDefault: true },
  { key: "Mod-\\", run: run(splitRight), preventDefault: true },
  { key: "Shift-Alt-ArrowRight", run: expandBracketSection },
  { key: "Shift-Alt-ArrowLeft", run: shrinkBracketSection },
  { key: "F4", run: () => (searchPanel.step(1, true), true), preventDefault: true },
  { key: "Shift-F4", run: () => (searchPanel.step(-1, true), true), preventDefault: true },
  { key: "Mod-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Mod-Alt-Enter", run: replaceAll, scope: "search-panel", preventDefault: true },
  { key: "Mod-Shift-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Alt-r", run: toggleSearch("regexp"), scope: panelScope },
  { key: "Alt-w", run: toggleSearch("wholeWord"), scope: panelScope },
  { key: "Alt-c", run: toggleSearch("caseSensitive"), scope: panelScope },
  { key: "Mod-s", run: run(() => saveFile()), preventDefault: true },
  { key: "Mod-Shift-s", run: run(() => saveFile(true)), preventDefault: true },
  { key: "Mod-w", run: run(() => closeBuffer(focused, focused.active)), preventDefault: true },
  { key: "Shift-Alt-g", run: run(formatDocument), preventDefault: true },
  { key: "Mod-Shift-i", run: formatPython },
  { key: "Mod-l", run: selectLine },
  { key: "Mod-Shift-Enter", run: insertLineAbove, preventDefault: true },
  // Without a comment syntax toggleComment does nothing and the browser's own Ctrl+/ (select all in GTK) would run.
  { key: "Mod-/", run: toggleCommentOrError, preventDefault: true },
  { key: "Mod-Shift-m", run: run(runMathOnSelections), preventDefault: true },
  { key: "Mod-'", run: (v) => (toggleQuotes(v), true), preventDefault: true },
  { key: "Alt-s Alt-a", run: (v) => (sortSelectedLines(v, false), true), preventDefault: true },
  { key: "Alt-s Alt-d", run: (v) => (sortSelectedLines(v, true), true), preventDefault: true },
  { key: "F8", run: nextDiagnostic, preventDefault: true },
  { key: "Alt-F8", run: previousDiagnostic, preventDefault: true },
  { key: "Mod-g", run: gotoLine, preventDefault: true },
  { key: "Insert", run: () => (toggleOvertype(), true), preventDefault: true },
  { key: "Mod-u", run: run(() => navGo(-1)), preventDefault: true },
  { key: "Mod-Shift-u", run: run(() => navGo(1)), preventDefault: true },
  { key: "Mod-.", run: run(codeActions), preventDefault: true },
  { key: "F2", run: run(renameSymbol), preventDefault: true },
  { key: "F12", run: run(() => lspLookup("textDocument/definition")), preventDefault: true },
  { key: "Shift-F12", run: run(() => lspLookup("textDocument/references")), preventDefault: true },
  { key: "Mod-Shift-o", run: run(gotoSymbol), preventDefault: true },
]

const commands: Item[] = [
  { label: "File: Open...", run: openFile },
  { label: "File: Open Folder...", run: openFolder },
  { label: "File: Quick Open", run: quickOpen },
  { label: "File: Save", run: () => saveFile() },
  { label: "File: Save As...", run: () => saveFile(true) },
  { label: "File: Close", run: () => closeBuffer(focused, focused.active) },
  { label: "File: Close All", run: closeAll },
  { label: "Change Language Mode (Ctrl+K M)", run: pickLanguage },
  { label: "File: Next", run: () => cycle(1) },
  { label: "File: Previous", run: () => cycle(-1) },
  { label: "View: Split Right", run: splitRight },
  { label: "View: Move Tab Left", run: () => moveTab(-1) },
  { label: "View: Move Tab Right", run: () => moveTab(1) },
  { label: "View: Focus Left Split", run: () => focusGroup(-1) },
  { label: "View: Focus Right Split", run: () => focusGroup(1) },
  { label: "Owoify: Toggle", run: toggleOwo },
  { label: "Terminal: Toggle (Ctrl+`)", run: toggleTerminal },
  { label: "Terminal: Toggle Maximize (Ctrl+Shift+J)", run: toggleTerminalMaximized },
  { label: "Terminal: New", run: newTerminal },
  { label: "Terminal: Kill", run: killTerminal },
  { label: "New File (Ctrl+N)", run: newFile },
  { label: "Navigate Back", run: () => navGo(-1) },
  { label: "Navigate Forward", run: () => navGo(1) },
  { label: "Code Actions (Ctrl+.)", run: codeActions },
  { label: "Open Settings (Ctrl+,)", run: openSettingsFile },
  { label: "Rename Symbol (F2)", run: renameSymbol },
  { label: "Go to Definition (F12)", run: () => lspLookup("textDocument/definition") },
  { label: "Find All References (Shift+F12)", run: () => lspLookup("textDocument/references") },
  { label: "Go to Symbol in File (Ctrl+Shift+O)", run: gotoSymbol },
  { label: "Reopen Closed Tab (Ctrl+Shift+T)", run: reopenClosedTab },
  { label: "Text Replace: Reload textreplace.json", run: loadTextReplace },
  { label: "Text Replace: Open / Create textreplace.json", run: openTextReplaceFile },
  { label: "Format Document", run: formatDocument },
  { label: "Format: pybrace blank lines only", run: () => formatPython(focused.view) },
  { label: "Find", run: () => openSearchPanel(focused.view) },
  { label: "Find and Replace in All Files (Ctrl+Shift+Alt+F)", run: () => searchPanel.open() },
  { label: "Select All", run: () => selectAll(focused.view) },
  { label: "Math on Selections (Ctrl+Shift+M)", run: runMathOnSelections },
  { label: "Sort Lines Ascending (natural) (!s,!a)", run: () => void sortSelectedLines(focused.view, false) },
  { label: "Sort Lines Descending (natural) (!s,!d)", run: () => void sortSelectedLines(focused.view, true) },
  { label: "Toggle Quote Style (Ctrl+')", run: () => toggleQuotes(focused.view) },
  ...CASES.map((c) => ({ label: `Format Selection as Case: ${c.label}`, run: () => changeCase(focused.view, c.id) })),
  { label: "Delete Line", run: () => deleteLines(focused.view) },
  { label: "Reveal Active File in File Manager (Shift+Alt+O)", run: revealActiveFile },
  { label: "Go to Next Error", run: () => gotoNextDiagnostic("error") },
  { label: "Go to Next Warning", run: () => gotoNextDiagnostic("warning") },
  { label: "Go to Next Info", run: () => gotoNextDiagnostic("info") },
  { label: "Add Cursors to Line Ends (Shift+Alt+I)", run: () => cursorsAtLineEnds(focused.view) },
  { label: "Expand Selection to Next Brackets", run: () => expandBracketSection(focused.view) },
  { label: "Shrink Selection", run: () => shrinkBracketSection(focused.view) },
]

// ---- Editor state per buffer --------------------------------------------------
function makeState(doc: string, path: string | null, key: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      Prec.highest(keymap.of(vscodeKeys)),
      lineNumbers(),
      scrollPastEnd(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      dropCursor(),
      indentSlot.of(indentExtension(indentTable, kindPath(path, key), doc.split("\n", 1)[0])),
      overtypeInput,
      indentOnInput(),
      bracketMatching(),
      highlightSelectionMatches(),
      search({
        top: false,
        // Find jumps like go to definition: stay put while the match is in the middle 66%, otherwise centre it.
        scrollToMatch: (range, view) =>
          EditorView.scrollIntoView(range.head, { y: inMiddleOfViewport(view, range.head) ? "nearest" : "center" }),
      }),
      EditorState.allowMultipleSelections.of(true),
      // Ctrl+click (and drag) adds a new cursor / selection range.
      EditorView.clickAddsSelectionRange.of((e) => e.ctrlKey),
      // Middle button (drag): a cursor on every line from the press to the release, like VS Code. Never pastes the selection.
      rectangularSelection({ eventFilter: (e) => e.button === 1 }),
      Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
      autocompletion({ override: [lspComplete] }),
      lspHover,
      // defaultKeymap's Ctrl+M switches CodeMirror's tab-focus mode on, which stops Tab and ^Tab from working.
      keymap.of([indentWithTab, ...closeBracketsKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap.filter((b) => b.key !== "Ctrl-m")]),
      voidTheme,
      languageSlot.of(languageFor(path, key, doc.split("\n", 1)[0])),
      lintGutter(),
      lspDecoField,
      surroundSelection,
      closeBrackets(),
      // An exception in an update listener or plugin would only reach the console; show it like every other error.
      EditorView.exceptionSink.of((e) => showErrorToUser(e instanceof Error ? e.message : String(e))),
      pasteCopiedLines,
      textReplaceExtension,
      owoExtension,
      colorsExtension,
      linter(
        async (view) => {
          const active = groupOfView(view).active
          const res = await runAutoRegex(view.state.doc.toString(), kindPath(active.path, active.key), workspace, true)
          reportRuleErrors(res.errors)
          const out: Diagnostic[] = res.diagnostics.map((d) => ({
            from: d.from,
            to: d.to,
            severity: d.severity,
            message: d.message,
            renderMessage: () => owoMessage(d.message),
            // Each @replace of the rule is its own fix (buttons in the tooltip, and entries of the code actions list).
            actions: d.fixes.map((f) => ({ name: `Replace with "${f.replace}"`, apply: (v: EditorView, from: number, to: number) => applyAutoRegexFix(v, f, from, to) })),
          }))
          const sev = [undefined, "error", "warning", "info", "hint"] as const
          // Server diagnostics live in the editor state, already mapped through every edit since they arrived.
          for (const d of view.state.field(lspDecoField).diags) {
            if (d.tags?.includes(1) && d.severity === 4) continue // unused-code hint: shown dimmed, not underlined
            const message = d.source ? `${d.message} (${d.source})` : d.message
            out.push({ from: d.from, to: d.to, severity: sev[d.severity] as "error", message, renderMessage: () => owoMessage(message) })
          }
          return out
        },
        {
          delay: 300,
          // Diagnostics from the server arrive on their own, not with an edit; without this the linter (and the
          // forceLinting after them, which only runs a lint that is already scheduled) would show them one run late.
          needsRefresh: (update) => update.transactions.some((tr) => tr.effects.some((e) => e.is(setDiags))),
        },
      ),
      EditorView.domEventHandlers({
        // Alt+click = go to definition at the clicked position.
        mousedown: (e, v) => {
          // Every click from the second on: quick repeated double clicks arrive as clicks 3, 4, ... and must keep selecting the range.
          if (e.detail >= 2 && e.button === 0 && !e.altKey && pairSelectOnDoubleClick(e, v)) {
            e.preventDefault()
            return true
          }
          if (!e.altKey || e.button !== 0) return false
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
          if (pos === null) return false
          e.preventDefault()
          setFocused(groupOfView(v))
          v.dispatch({ selection: { anchor: pos } })
          // Ask about the start of the identifier: positions at a token's far edge or inside a widget are unreliable.
          lspLookup("textDocument/definition", v.state.wordAt(pos)?.from ?? pos).catch((err) => showErrorToUser(errorText(err)))
          return true
        },
        focus: (_e, v) => {
          setFocused(groupOfView(v))
        },
        // The webview pastes the primary selection on a middle button release; the press is taken by rectangularSelection.
        mouseup: (e) => e.button === 1,
        auxclick: (e) => e.button === 1,
      }),
      EditorView.updateListener.of(onUpdate),
      inputLog,
    ],
  })
}

/** A buffer for `text`. Without `key` it is a new buffer whose text is what is on disk (or empty); with `key` it is another view of that buffer. */
function makeBuffer(path: string | null, text: string, key?: string): Buffer {
  const k = key ?? path ?? `untitled:${++untitledCount}`
  const state = makeState(text, path, k)
  if (key === undefined) diskDocs.set(k, state.doc)
  return { key: k, path, state, dirty: false, scroll: null, interpreter: shebangInterpreter(state.doc.line(1).text) }
}

/**
 * Brings the language servers up to date with `doc`, the new text of `path`: a change for a file they have, the whole file
 * for one they did not have yet (its "#!" line may just have started to select a server). True when some server handles it.
 */
function lspSync(path: string, doc: Text, edit: { before: Text; changes: ChangeSet } | null): boolean {
  const root = lspRoot(path)
  const setChanged = lsp.setFirstLine(path, root, doc.line(1).text, () => doc.toString())
  if (!lsp.handles(path)) return false
  if (lsp.isOpen(path)) lsp.change(path, root, () => doc.toString(), edit === null ? null : contentChanges(edit.before, edit.changes))
  else lsp.open(path, root, doc.toString())
  if (setChanged) applyDiagnostics(path)
  return true
}

function onUpdate(u: ViewUpdate): void {
  const g = groupOfView(u.view)
  if (u.docChanged) {
    const buf = g.active
    const lspPath = lspPathOf(buf)
    if (lspPath !== null && !u.transactions.some((t) => t.annotation(synced))) {
      if (lspSync(lspPath, u.state.doc, { before: u.startState.doc, changes: u.changes })) scheduleSemantic(lspPath)
    }
    // Keep every other view of the same file identical.
    if (!u.transactions.some((t) => t.annotation(synced))) {
      for (const og of groups) {
        if (og === g) continue
        for (const b of og.buffers) {
          if (b.key !== buf.key) continue
          const spec = {
            changes: u.changes,
            annotations: [synced.of(true), Transaction.addToHistory.of(false)],
          }
          if (b === og.active) og.view.dispatch(spec)
          else {
            b.state = b.state.update(spec).state
            if (b.scroll !== null) b.scroll = b.scroll.map(u.changes) ?? null
          }
        }
      }
    }
    updateDirty(buf.key, u.state.doc)
    if (!u.transactions.some((t) => t.annotation(synced))) searchPanel.textsChanged(buf.key, u.changes)
  }
  if (u.docChanged && !u.transactions.some((t) => t.annotation(synced))) {
    // Keep history positions pointing at the same text after edits.
    for (const e of nav) {
      if (e.key !== g.active.key) continue
      for (const r of e.ranges) {
        r.anchor = u.changes.mapPos(r.anchor)
        r.head = u.changes.mapPos(r.head)
      }
    }
  } else if (u.selectionSet && !u.docChanged) {
    const ev = u.transactions.find((t) => t.selection !== undefined)?.annotation(Transaction.userEvent) ?? ""
    navRecord(g.active.key, u.state, ev)
  }
  if (u.docChanged && u.startState.doc.line(1).text !== u.state.doc.line(1).text) {
    // The "#!" line changed: the language and indent may have to change. Not allowed to dispatch from inside an update.
    queueMicrotask(() => syncFileKind(g))
  }
  const expanding = u.transactions.some((t) => t.isUserEvent("select.expand"))
  if ((u.selectionSet || u.docChanged) && !expanding) resetExpandHistory()
  if (g === focused) refreshStatus(u.state)
}

/** Marks every buffer of `key` as unsaved or not by comparing `doc` (the text they all show) with the file on disk. */
function updateDirty(key: string, doc: Text): void {
  const onDisk = diskDocs.get(key)
  if (onDisk === undefined) throw new Error(`no disk text is recorded for ${key}`)
  const dirty = !doc.eq(onDisk)
  const bufs = allBuffers().filter((b) => b.key === key)
  if (bufs.every((b) => b.dirty === dirty)) return
  for (const b of bufs) b.dirty = dirty
  groups.forEach(renderTabs)
}

function refreshStatus(state: EditorState): void {
  const err = state.field(pybraceField, false)?.error ?? null
  if (err) {
    if (shownError !== err) showErrorToUser(err) // not again for the same error: that would restamp its time
  } else if (shownError.startsWith("pybrace:")) showErrorToUser("")
  const sel = state.selection
  const line = state.doc.lineAt(sel.main.head)
  const counts = { error: 0, warning: 0, info: 0 }
  forEachDiagnostic(state, (d) => {
    if (d.severity === "error" || d.severity === "warning" || d.severity === "info") counts[d.severity]++
  })
  const count = (cls: keyof typeof counts) => {
    const el = document.createElement("span")
    el.className = `diag-count diag-${cls}${counts[cls] === 0 ? " zero" : ""}`
    el.title = `${counts[cls]} ${cls}${counts[cls] === 1 ? "" : "s"} in this file`
    // Drawn, not typed: the font glyphs for these come from different fallback fonts and sit at different heights.
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 16 16")
    svg.setAttribute("class", "diag-icon")
    const shape = {
      error: '<circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" stroke="#000" stroke-width="1.8" stroke-linecap="round"/>',
      warning: '<path d="M8 1.2L15.2 14H0.8z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/><path d="M8 6v4" stroke="#000" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="12" r="1" fill="#000"/>',
      info: '<circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M8 7.2v4.2" stroke="#000" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="4.6" r="1.1" fill="#000"/>',
    }[cls]
    svg.innerHTML = shape
    const num = document.createElement("span")
    num.textContent = String(counts[cls])
    el.append(svg, num)
    return el
  }
  const pos = document.createElement("span")
  pos.textContent = `Ln ${line.number}, Col ${sel.main.head - line.from + 1}${
    sel.ranges.length > 1 ? `  ${sel.ranges.length} cursors` : ""
  }`
  infoEl.replaceChildren(count("error"), count("warning"), count("info"), pos)
}

/** Folder icon (if the folder has a .foldericon.png) followed by the file type icon. */
function fileIcons(path: string | null): HTMLImageElement[] {
  if (path === null) return []
  // (an untitled buffer with a chosen language passes a bare "untitled.ext": no folder, just the file icon)
  const out: HTMLImageElement[] = []
  const folder = folderIconUrlFor(path)
  if (folder) out.push(iconImg(folder))
  const file = fileIconUrl(baseName(path))
  if (file) out.push(iconImg(file))
  return out
}

function renderTabs(g: Group): void {
  g.tabsEl.replaceChildren(
    ...g.buffers.map((b) => {
      const tab = document.createElement("div")
      tab.className = "tab" + (b === g.active ? " active" : "")
      tab.title = (b.path ?? "untitled") + (chosenModes.has(b.key) ? `  (${chosenModes.get(b.key)!.label})` : "")
      const label = document.createElement("span")
      label.replaceChildren(b.dirty ? "● " : "", ...owoNodes(nameOf(b)))
      const icons = fileIcons(kindPath(b.path, b.key))
      const close = document.createElement("span")
      close.className = "tab-close"
      close.textContent = "x"
      close.onmousedown = (e) => {
        e.preventDefault()
        e.stopPropagation()
        void closeBuffer(g, b)
      }
      tab.onmousedown = (e) => {
        e.preventDefault()
        if (e.button === 1) {
          void closeBuffer(g, b)
        } else {
          setFocused(g)
          activate(g, b)
        }
      }
      tab.append(...icons, label, close)
      return tab
    }),
  )
  g.tabsEl.querySelector(".active")!.scrollIntoView({ block: "nearest", inline: "nearest" })
}

function setFocused(g: Group): void {
  focused = g
  groups.forEach((x) => x.el.classList.toggle("focused", x === g))
  document.title = `${nameOf(g.active)}${workspace ? " - " + baseName(workspace) : ""} - Void`
  refreshStatus(g.view.state)
}

/** Show `buf` in group `g`. */
function activate(g: Group, buf: Buffer, takeFocus = true): void {
  // Leaving a tab saves it. Not when it was just closed or moved away (it is no longer one of the group's tabs): that
  // is the user discarding it.
  if (g.active !== buf && g.buffers.includes(g.active)) void autosaveBuffer(g, g.active)
  g.active.state = g.view.state
  g.active.scroll = g.view.scrollSnapshot()
  g.active = buf
  g.view.setState(buf.state)
  syncFileKind(g) // the file may have got or lost its "#!" line while it was in the background
  if (buf.scroll !== null) g.view.dispatch({ effects: buf.scroll })
  navRecord(buf.key, buf.state)
  renderTabs(g)
  if (g === focused) setFocused(g)
  if (takeFocus) g.view.focus()
}

/** Show an already open buffer, wherever it lives. */
function activateBuffer(buf: Buffer): void {
  const g = groups.find((x) => x.buffers.includes(buf))!
  setFocused(g)
  activate(g, buf)
}

// Wheel scrolling moves exactly by the wheel delta (no smooth or kinetic scrolling);
// holding Alt makes it 4x faster.
function exactWheel(el: HTMLElement, lineHeight: number): void {
  el.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? lineHeight : e.deltaMode === 2 ? el.clientHeight : 1
      const speed = e.altKey ? 4 : 1
      el.scrollTop += e.deltaY * unit * speed
      el.scrollLeft += e.deltaX * unit * speed
    },
    { passive: false },
  )
}

function createGroup(index: number, buf: Buffer): Group {
  const el = document.createElement("div")
  el.className = "group"
  const tabsEl = document.createElement("div")
  tabsEl.className = "tabs"
  const editorEl = document.createElement("div")
  editorEl.className = "editor"
  el.append(tabsEl, editorEl)
  editorsEl.insertBefore(el, editorsEl.children[index] ?? null)
  const view = new EditorView({ parent: editorEl, state: buf.state })
  exactWheel(view.scrollDOM, view.defaultLineHeight)
  const g: Group = { buffers: [buf], active: buf, view, el, tabsEl }
  groups.splice(index, 0, g)
  renderTabs(g)
  // Autosave when the focus leaves this editor for anything outside it (another split, a terminal, the picker, another window).
  view.dom.addEventListener("focusout", (e) => {
    if (e.relatedTarget instanceof Node && view.dom.contains(e.relatedTarget)) return
    void autosaveBuffer(g, g.active)
  })
  // The tab bar has no scrollbar: the wheel moves it sideways.
  tabsEl.addEventListener("wheel", (e) => {
    e.preventDefault()
    tabsEl.scrollLeft += (e.deltaX + e.deltaY) * (e.deltaMode === 1 ? view.defaultLineHeight : 1)
  }, { passive: false })
  tabsEl.addEventListener("mousedown", (e) => {
    if (e.target !== tabsEl) return
    setFocused(g)
    g.view.focus()
  })
  // Focus follows the mouse (but never steals focus from the picker).
  el.addEventListener("mouseenter", () => {
    if (!paletteEl.hidden || (focused === g && g.view.hasFocus)) return
    setFocused(g)
    g.view.focus()
  })
  return g
}

function removeGroup(g: Group): void {
  const i = groups.indexOf(g)
  g.view.destroy()
  g.el.remove()
  groups.splice(i, 1)
  if (focused === g) {
    const next = groups[Math.min(i, groups.length - 1)]
    setFocused(next)
    next.view.focus()
  }
}

// ---- Splits -----------------------------------------------------------------------
/** Ctrl+\: show the current file in a new split on the right. */
function splitRight(): void {
  const g = focused
  const buf = g.active
  g.active.state = g.view.state
  const text = g.view.state.doc.toString()
  const copy = makeBuffer(buf.path, text, buf.key)
  copy.dirty = buf.dirty
  copy.state = copy.state.update({ selection: g.view.state.selection }).state
  const ng = createGroup(groups.indexOf(g) + 1, copy)
  setFocused(ng)
  ng.view.focus()
}

/** Ctrl+Alt+Left/Right: move the active tab one split over, creating or removing splits as needed. */
function moveTab(dir: 1 | -1): void {
  const g = focused
  const buf = g.active
  g.active.state = g.view.state
  const i = groups.indexOf(g)
  const j = i + dir
  const index = g.buffers.indexOf(buf)
  g.buffers.splice(index, 1)

  let target: Group
  if (j < 0 || j >= groups.length) {
    target = createGroup(dir > 0 ? i + 1 : i, buf)
  } else {
    target = groups[j]
    const twin = target.buffers.find((b) => b.key === buf.key)
    if (twin) {
      activate(target, twin, false)
    } else {
      target.buffers.push(buf)
      activate(target, buf, false)
    }
  }

  if (g.buffers.length === 0) {
    removeGroup(g)
  } else {
    activate(g, g.buffers[Math.min(index, g.buffers.length - 1)], false)
  }
  setFocused(target)
  target.view.focus()
}

/** Alt+Left/Right: focus the split in that direction. */
function focusGroup(dir: 1 | -1): void {
  const j = groups.indexOf(focused) + dir
  if (j < 0 || j >= groups.length) return
  setFocused(groups[j])
  groups[j].view.focus()
}

// ---- File operations -----------------------------------------------------------
async function openPath(path: string): Promise<void> {
  const g = focused
  const existing = g.buffers.find((b) => b.path === path)
  if (existing) return activate(g, existing)
  const other = allBuffers().find((b) => b.path === path)
  const text = other ? liveDoc(other).toString() : await invoke<string>("read_text", { path })
  // Reuse an untouched empty untitled buffer instead of leaving it behind.
  const pristine = g.buffers.find(
    (b) => b.path === null && !b.dirty && (b === g.active ? g.view.state : b.state).doc.length === 0,
  )
  if (pristine && groups.every((x) => x.buffers.every((b) => b === pristine || b.key !== pristine.key))) {
    g.buffers.splice(g.buffers.indexOf(pristine), 1)
  }
  if (!other) await noteMtime(path)
  const buf = makeBuffer(path, text, other?.key)
  buf.dirty = other?.dirty ?? false
  g.buffers.push(buf)
  activate(g, buf)
  // Open it in the language server only once the buffer exists, so nothing the server publishes can arrive before it.
  if (!other) lsp.setFirstLine(path, lspRoot(path), text.split("\n", 1)[0], () => text)
  if (!other && lsp.handles(path)) lsp.open(path, lspRoot(path), text)
  if (lsp.handles(path)) {
    applyDiagnostics(path)
    scheduleSemantic(path)
  }
}

function newFile(): void {
  const buf = makeBuffer(null, "")
  focused.buffers.push(buf)
  activate(focused, buf)
}

async function openFile(): Promise<void> {
  const path = await open({ multiple: false, directory: false, defaultPath: workspace ?? undefined })
  if (path !== null) await openPath(path)
}

async function openFolder(): Promise<void> {
  const dir = await open({ multiple: false, directory: true, defaultPath: await homeDir() })
  if (dir === null) return
  workspace = dir
  await listWorkspaceFiles(dir)
  const dirSettings = await loadSettings(dir)
  await applyBackground(dirSettings, showErrorToUser)
  lsp.configure(dirSettings.lsp)
  setFocused(focused)
  await loadTextReplace()
  showPicker(await workspaceItems(), "Go to file in " + baseName(dir))
}

/** Save the focused file, or `target` (a buffer of group `g`, shown or not) when given. */
async function saveFile(forceAs = false, target?: { g: Group; buf: Buffer }): Promise<void> {
  const g = target?.g ?? focused
  const buf = target?.buf ?? g.active
  let path = buf.path
  if (path === null || forceAs) {
    const chosen = await save({ defaultPath: path ?? (workspace === null ? nameOf(buf) : `${workspace}/${nameOf(buf)}`) })
    if (chosen === null) return
    path = chosen
  }
  // Taken before the first await: an autosave on a tab switch runs while the tab is still the one shown.
  const taken = (g.active === buf ? g.view.state : buf.state).doc
  let contents = taken.toString()
  // A broken settings file must never stop you saving (it may be the very file you are fixing).
  let autoRegexOnSave = false
  try {
    autoRegexOnSave = (await loadSettings(workspace))["autoregex.onSave"]
  } catch (e) {
    showErrorToUser(`${errorText(e)} (saved without auto-regex)`)
  }
  if (autoRegexOnSave) {
    const res = await runAutoRegex(contents, path === buf.path ? kindPath(path, buf.key) : path, workspace, false)
    reportRuleErrors(res.errors)
    if (res.text !== contents) {
      // the positions in res.text belong to `taken`; applying them to newer text scrambles it
      if ((g.active === buf ? g.view.state : buf.state).doc !== taken) throw new Error("auto-regex: the text changed while it ran, so nothing was saved")
      replaceInBuffer(g, buf, contents, res.text)
      contents = res.text
    }
  }
  await invoke("write_text", { path, contents })
  await noteMtime(path)
  if (path !== buf.path) moveChosenMode(buf, path, contents)
  if (path !== buf.path) lsp.setFirstLine(path, lspRoot(path), contents.split("\n", 1)[0], () => contents) // a new name: not known yet
  if (lsp.handles(path)) {
    if (path !== buf.path) lsp.open(path, lspRoot(path), contents)
    else lsp.save(path, lspRoot(path), contents)
  }
  const oldKey = buf.key
  diskDocs.delete(oldKey)
  diskDocs.set(path, Text.of(contents.split("\n")))
  for (const e of nav) if (e.key === oldKey) e.key = path
  for (const og of groups) {
    for (const b of og.buffers) {
      if (b.key !== oldKey) continue
      b.key = path
      b.path = path
      const firstLine = (b === og.active ? og.view.state : b.state).doc.line(1).text
      b.interpreter = shebangInterpreter(firstLine)
      const effects = [languageSlot.reconfigure(languageFor(path, path, firstLine)), indentSlot.reconfigure(indentExtension(indentTable, kindPath(path, path), firstLine))]
      if (b === og.active) og.view.dispatch({ effects })
      else b.state = b.state.update({ effects }).state
    }
  }
  updateDirty(path, liveDoc(buf))
  groups.forEach(renderTabs)
  if (g === focused) setFocused(g) // an autosave of another split must not move the focus
  if (baseName(path) === "textreplace.json") await loadTextReplace()
  if (path === (await configSettingsPath()) || path === `${await configDir()}/settings.json` || /\/\.void\/settings\.jsonc?$/.test(path)) await applySettings()
}

async function confirmDiscard(count: number): Promise<boolean> {
  return ask(`${count} file${count === 1 ? " has" : "s have"} unsaved changes. Close anyway?`, {
    title: "Void",
    kind: "warning",
  })
}

async function closeBuffer(g: Group, buf: Buffer): Promise<void> {
  // Unsaved work is only at risk when no other split shows the same file.
  const shownElsewhere = allBuffers().some((b) => b !== buf && b.key === buf.key)
  if (buf.dirty && !shownElsewhere && !(await confirmDiscard(1))) return
  rememberClosed(g, buf)
  const i = g.buffers.indexOf(buf)
  g.buffers.splice(i, 1)
  if (!shownElsewhere) {
    diskDocs.delete(buf.key)
    forgetUntitled(buf)
  }
  searchPanel.textsChanged()
  if (g.buffers.length === 0) {
    if (groups.length > 1) return removeGroup(g)
    g.buffers.push(makeBuffer(null, ""))
    return activate(g, g.buffers[0])
  }
  if (buf === g.active) activate(g, g.buffers[Math.min(i, g.buffers.length - 1)])
  else renderTabs(g)
}

/** Files closed most recently last, for Ctrl+Shift+T. */
const closedTabs: { path: string; anchor: number; head: number }[] = []

/** Notes that `buf` (a tab of `g`) is being closed. `everythingCloses`: the other splits are closing too, so a copy there does not count as "still open". */
function rememberClosed(g: Group, buf: Buffer, everythingCloses = false): void {
  if (buf.path === null) return
  if (everythingCloses ? closedTabs.some((c) => c.path === buf.path) : allBuffers().some((b) => b !== buf && b.path === buf.path)) return
  const sel = (buf === g.active ? g.view.state : buf.state).selection.main
  closedTabs.push({ path: buf.path, anchor: sel.anchor, head: sel.head })
  if (closedTabs.length > 50) closedTabs.shift()
}

/** Ctrl+Shift+T: opens the most recently closed file again, with its cursor where it was. */
async function reopenClosedTab(): Promise<void> {
  for (;;) {
    const c = closedTabs.pop()
    if (c === undefined) throw new Error("no closed tab to reopen")
    if (allBuffers().some((b) => b.path === c.path)) continue // opened again some other way since
    await openPath(c.path)
    const len = focused.view.state.doc.length
    revealSelection(focused.view, Math.min(c.anchor, len), Math.min(c.head, len))
    return
  }
}

async function closeAll(): Promise<void> {
  const dirty = new Set(allBuffers().filter((b) => b.dirty).map((b) => b.key)).size
  if (dirty > 0 && !(await confirmDiscard(dirty))) return
  for (const g of groups) for (const b of g.buffers) rememberClosed(g, b, true)
  diskDocs.clear()
  for (const b of allBuffers()) forgetUntitled(b)
  searchPanel.textsChanged()
  while (groups.length > 1) removeGroup(groups[groups.length - 1])
  const g = groups[0]
  g.buffers = [makeBuffer(null, "")]
  setFocused(g)
  activate(g, g.buffers[0])
}

function cycle(dir: 1 | -1): void {
  const g = focused
  if (g.buffers.length < 2) return
  const i = g.buffers.indexOf(g.active)
  activate(g, g.buffers[(i + dir + g.buffers.length) % g.buffers.length])
}

/** Replace `before` with `after` in the view, touching only what changed so the cursors and the scroll position stay put. */
function replaceChanged(view: EditorView, before: string, after: string): void {
  const changes = view.state.changes(textChanges(before, after))
  view.dispatch({ changes, effects: view.scrollSnapshot().map(changes), userEvent: "input.format" })
}

/** replaceChanged for a buffer of group `g`: through the view while it is shown, in its stored state otherwise. */
function replaceInBuffer(g: Group, buf: Buffer, before: string, after: string): void {
  if (g.active === buf) return replaceChanged(g.view, before, after)
  buf.state = buf.state.update({ changes: textChanges(before, after), userEvent: "input.format" }).state
}

// ---- Autosave: when the window loses focus, and when a tab is switched away from -------------
/** Save `buf` (a tab of `g`) if it has unsaved changes. A buffer without a file is left alone: saving it would need a dialog. */
async function autosaveBuffer(g: Group, buf: Buffer): Promise<void> {
  if (!buf.dirty || buf.path === null || autosaving.has(buf.key)) return
  autosaving.add(buf.key)
  try {
    await saveFile(false, { g, buf })
  } finally {
    autosaving.delete(buf.key)
  }
}

window.addEventListener("blur", () => {
  for (const g of groups) void autosaveBuffer(g, g.active)
})

function reportRuleErrors(errors: string[]): void {
  if (errors.length) showErrorToUser(errors.map((e) => e.replaceAll("\n", " ")).join("  |  "))
}

/** Alt+Shift+G: every formatter configured for this file type, in the configured order. */
async function formatDocument(): Promise<void> {
  const g = focused
  const buf = g.active
  const path = kindPath(buf.path, buf.key) ?? "untitled.py"
  const taken = g.view.state.doc
  const before = taken.toString()
  const settings = await loadSettings(workspace)
  const after = await runFormatters(before, path, settings, async (t) => {
    const res = await runAutoRegex(t, kindPath(buf.path, buf.key), workspace, false)
    reportRuleErrors(res.errors)
    return res.text
  })
  if (after === before) return
  if ((g.active === buf ? g.view.state : buf.state).doc !== taken) throw new Error("format: the text changed while the formatter ran, so it was not applied")
  replaceInBuffer(g, buf, before, after)
}

// ---- textreplace.json and owoify ---------------------------------------------------
function refreshAllViews(): void {
  for (const g of groups) g.view.dispatch({ effects: refreshDecorations.of(null) })
}

/** textreplace.json from the config folder, then the workspace root (workspace wins). */
async function loadTextReplace(): Promise<void> {
  const files = [`${await configDir()}/textreplace.json`]
  if (workspace !== null) files.push(`${workspace}/textreplace.json`)
  const merged: Record<string, unknown> = {}
  for (const path of files) {
    const text = await invoke<string | null>("read_text_if_exists", { path })
    if (text === null) continue
    try {
      Object.assign(merged, JSON.parse(text))
    } catch (e) {
      throw new Error(`${path}: ${(e as Error).message}`)
    }
  }
  setTextReplace(merged)
  refreshAllViews()
}

const configSettingsPath = async () => `${await configDir()}/settings.jsonc`

async function openSettingsFile(): Promise<void> {
  const path = await configSettingsPath()
  if ((await invoke<string | null>("read_text_if_exists", { path })) === null) {
    // Carry over a settings.json from before the move to .jsonc (the old file stays where it is).
    const legacy = await invoke<string | null>("read_text_if_exists", { path: `${await configDir()}/settings.json` })
    await invoke("write_text", { path, contents: legacy ?? "{\n}\n" })
  }
  await openPath(path)
}

async function applySettings(): Promise<void> {
  const settings = await loadSettings(workspace)
  await applyBackground(settings, showErrorToUser)
  lsp.configure(settings.lsp)
  indentTable = settings.indent
  reconfigureIndent()
  // Files opened before their language server was configured (e.g. while the settings were broken).
  for (const b of allBuffers()) {
    const path = lspPathOf(b)
    if (path !== null && lsp.handles(path) && !lsp.isOpen(path)) {
      lsp.open(path, lspRoot(path), bufferText(b))
      scheduleSemantic(path)
    }
  }
  setOwoEnabled(settings["owoify.enabled"])
  refreshAllViews()
  refreshOwoUi()
}

// ---- Files changed by other programs ------------------------------------------------
const diskMtime = new Map<string, number>()
let checkingDisk = false

async function noteMtime(path: string): Promise<void> {
  const [m] = await invoke<(number | null)[]>("file_mtimes", { paths: [path] })
  if (m !== null) diskMtime.set(path, m)
}

async function reloadFromDisk(path: string): Promise<void> {
  const disk = await invoke<string>("read_text", { path })
  const bufs = allBuffers().filter((b) => b.path === path)
  const shown = groups.find((g) => g.active.path === path)
  const current = liveDoc(bufs[0]).toString()
  // The editor holds lines split on \n, \r\n and \r alike, so compare it with the file the same way.
  const diskDoc = Text.of(disk.split(/\r\n?|\n/))
  diskDocs.set(bufs[0].key, diskDoc)
  if (diskDoc.toString() === current) return updateDirty(bufs[0].key, liveDoc(bufs[0]))
  if (bufs[0].dirty) {
    const yes = await ask(`${baseName(path)} changed on disk, but it has unsaved edits here. Reload it and discard them?`, {
      title: "File changed",
      kind: "warning",
    })
    if (!yes) return
  }
  if (shown) replaceChanged(shown.view, current, diskDoc.toString()) // other views of the file follow through onUpdate
  else {
    for (const b of bufs) {
      const tr = b.state.update({ changes: textChanges(current, diskDoc.toString()) })
      b.state = tr.state
      if (b.scroll !== null) b.scroll = b.scroll.map(tr.changes) ?? null
    }
    lspSync(path, diskDoc, null)
  }
  updateDirty(bufs[0].key, liveDoc(bufs[0]))
}

async function checkExternalChanges(): Promise<void> {
  if (checkingDisk) return
  checkingDisk = true
  try {
    const paths = [...new Set(allBuffers().flatMap((b) => (b.path === null ? [] : [b.path])))]
    if (paths.length === 0) return
    const times = await invoke<(number | null)[]>("file_mtimes", { paths })
    for (let i = 0; i < paths.length; i++) {
      const t = times[i]
      if (t === null) continue // deleted or moved: keep the text in the editor
      const prev = diskMtime.get(paths[i])
      diskMtime.set(paths[i], t)
      if (prev !== undefined && prev !== t) await reloadFromDisk(paths[i])
    }
  } finally {
    checkingDisk = false
  }
}
setInterval(() => void checkExternalChanges(), 1000)

async function openTextReplaceFile(): Promise<void> {
  if (workspace === null) throw new Error("Open a folder first (^k o): textreplace.json lives in the project root")
  const path = `${workspace}/textreplace.json`
  if ((await invoke<string | null>("read_text_if_exists", { path })) === null) {
    await invoke("write_text", { path, contents: "{\n}\n" })
  }
  await openPath(path)
}

function toggleOwo(): void {
  setOwoEnabled(!owoEnabled())
  refreshAllViews()
  refreshOwoUi()
}

// ---- Quick open ----------------------------------------------------------------
/** Lists the workspace (settings are read every time, so files.exclude edits apply at once) and loads its folder icons. */
async function listWorkspaceFiles(root: string): Promise<{ files: string[]; exclude: Record<string, boolean> }> {
  const exclude = (await loadSettings(root))["files.exclude"]
  const files = await invoke<string[]>("list_files", { root, skip: prunableNames(exclude) })
  await loadFolderIcons(root, files)
  groups.forEach(renderTabs)
  return { files, exclude }
}

async function workspaceItems(): Promise<Item[]> {
  const seen = new Set<string>()
  const items: Item[] = []
  for (const b of allBuffers()) {
    if (seen.has(b.key)) continue
    seen.add(b.key)
    items.push({
      label: `${b.dirty ? "● " : ""}${b.path ? relative(b.path) : nameOf(b)}`,
      run: () => activateBuffer(b),
      path: b.path ?? undefined,
    })
  }
  if (workspace === null) return items
  const root = workspace
  const { files, exclude } = await listWorkspaceFiles(root)
  const excluded = makeExcluder(exclude)
  const openPaths = new Set(allBuffers().map((b) => b.path))
  for (const rel of files) {
    const abs = `${root}/${rel}`
    if (baseName(rel) === ".foldericon.png" || excluded(rel) || openPaths.has(abs)) continue
    items.push({ label: rel, run: () => openPath(abs), path: abs })
  }
  return items
}

function relative(path: string): string {
  return workspace && path.startsWith(workspace + "/") ? path.slice(workspace.length + 1) : path
}

async function quickOpen(): Promise<void> {
  if (workspace === null) showErrorToUser("No folder open: press ^k then o to open one")
  showPicker(await workspaceItems(), "Go to file")
}

// ---- Find and replace in all files (^+!f) ------------------------------------
/** The text of an open buffer, including edits that are not saved yet. */
function bufferText(b: Buffer): string {
  return liveDoc(b).toString()
}

/** Every open buffer, once. */
function openTargets(): SearchTarget[] {
  const seen = new Set<string>()
  const out: SearchTarget[] = []
  for (const b of allBuffers()) {
    if (seen.has(b.key)) continue
    seen.add(b.key)
    out.push({ key: b.key, path: b.path, label: b.path ? relative(b.path) : nameOf(b), doc: liveDoc(b) })
  }
  return out
}

/** The buffer showing a search target, preferring one that is on screen. */
function bufferOfTarget(target: SearchTarget): Buffer | undefined {
  return groups.find((g) => g.active.key === target.key)?.active ?? allBuffers().find((b) => b.key === target.key)
}

async function showSearchHit(target: SearchTarget, from: number, to: number, focusEditor: boolean): Promise<void> {
  const inFocused = focused.buffers.find((b) => b.key === target.key)
  const other = bufferOfTarget(target)
  if (inFocused) activate(focused, inFocused, focusEditor)
  else if (other) {
    const g = groups.find((x) => x.buffers.includes(other))!
    setFocused(g)
    activate(g, other, focusEditor)
  } else if (target.path !== null) await openPath(target.path)
  else throw new Error(`${target.label} was closed`)
  const view = focused.view
  const len = view.state.doc.length
  const head = Math.min(to, len)
  view.dispatch({
    selection: { anchor: Math.min(from, len), head },
    effects: inMiddleOfViewport(view, head) ? [] : EditorView.scrollIntoView(head, { y: "center" }),
    userEvent: "select.search",
  })
  if (focusEditor) view.focus()
}

/** Replaces in one file and saves it. An open buffer is edited (so it can be undone), an unopened file is rewritten. */
async function replaceInTarget(target: SearchTarget, compute: (doc: Text) => Replacement[]): Promise<number> {
  const buf = bufferOfTarget(target)
  if (buf === undefined) {
    if (target.path === null) throw new Error("it was closed")
    const disk = await invoke<string>("read_text", { path: target.path })
    const changes = compute(textOf(disk))
    if (changes.length > 0) await invoke("write_text", { path: target.path, contents: replaceInDiskText(disk, changes) })
    return changes.length
  }
  const changes = compute(liveDoc(buf))
  if (changes.length === 0) return 0
  const g = groups.find((x) => x.buffers.includes(buf))!
  if (g.active === buf) g.view.dispatch({ changes, userEvent: "input.replace" }) // other views follow through onUpdate
  else {
    // Not on screen anywhere: change every split's copy of it.
    for (const b of allBuffers()) {
      if (b.key !== buf.key) continue
      const tr = b.state.update({ changes, userEvent: "input.replace" })
      b.state = tr.state
      if (b.scroll !== null) b.scroll = b.scroll.map(tr.changes) ?? null
    }
    const lspPath = lspPathOf(buf)
    if (lspPath !== null) lspSync(lspPath, buf.state.doc, null)
    updateDirty(buf.key, buf.state.doc)
  }
  if (buf.path !== null) await saveFile(false, { g, buf })
  return changes.length
}

const searchPanel = new SearchPanel({
  io: {
    scan: (root, skip) => invoke("scan_files", { root, skip }),
    read: (paths) => invoke("read_texts", { paths }),
  },
  openTargets,
  workspace: () => workspace,
  excludes: async (root) => {
    const exclude = (await loadSettings(root))["files.exclude"]
    const excluded = makeExcluder(exclude)
    return { skip: prunableNames(exclude), excluded: (rel) => baseName(rel) === ".foldericon.png" || excluded(rel) }
  },
  show: showSearchHit,
  replace: replaceInTarget,
  confirm: (message) => ask(message, { title: "Replace All", kind: "warning" }),
  showError: showErrorToUser,
  errorText,
  owoNodes,
  icons: fileIcons,
  selectionText: () => {
    const { main } = focused.view.state.selection
    return focused.view.state.sliceDoc(main.from, main.to)
  },
  focusEditor: () => focused.view.focus(),
})

// ---- Picker (command palette and quick open) -----------------------------------
const paletteEl = document.getElementById("palette")!
const paletteInput = document.getElementById("palette-input") as HTMLInputElement
const paletteList = document.getElementById("palette-list")!
let pickerItems: Item[] = []
let pickerMatches: Item[] = []
let promptResolve: ((v: string | null) => void) | null = null
let pickerIndex = 0

/** Subsequence match; higher is better, -1 means no match. */
function fuzzy(q: string, s: string): number {
  const query = q.toLowerCase()
  const text = s.toLowerCase()
  let qi = 0
  let score = 0
  let prev = -2
  for (let i = 0; i < text.length && qi < query.length; i++) {
    if (text[i] !== query[qi]) continue
    score += (i === prev + 1 ? 5 : 1) + (i === 0 || "/._- ".includes(text[i - 1]) ? 3 : 0)
    prev = i
    qi++
  }
  return qi === query.length ? score - text.length * 0.01 : -1
}

/** Like fuzzy, but a match inside the file name itself ranks above a match in the folders. */
function fuzzyPath(q: string, label: string): number {
  const full = fuzzy(q, label)
  const base = fuzzy(q, label.split("/").pop()!)
  return base >= 0 ? Math.max(full, base + 20) : full
}

function renderPicker(): void {
  const q = paletteInput.value
  pickerMatches = (
    q === ""
      ? pickerItems
      : pickerItems
          // What is typed may be the real text or the owoified text that is shown.
          .map((item) => ({ item, score: Math.max(fuzzyPath(q, item.label), fuzzyPath(q, owoText(item.label))) }))
          .filter((m) => m.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((m) => m.item)
  ).slice(0, 100)
  pickerIndex = Math.min(pickerIndex, Math.max(0, pickerMatches.length - 1))
  paletteList.replaceChildren(
    ...pickerMatches.map((item, i) => {
      const li = document.createElement("li")
      // One element for the label: the row is a flex box with a gap, and every loose piece of owoified text would be spaced out.
      const label = document.createElement("span")
      label.append(...owoNodes(item.label))
      li.append(...fileIcons(item.path ?? null), label)
      if (i === pickerIndex) li.className = "active"
      li.onmousedown = (e) => {
        e.preventDefault()
        runPicker(item)
      }
      return li
    }),
  )
  paletteList.querySelector(".active")?.scrollIntoView({ block: "nearest" })
}
exactWheel(paletteList, 20)

/** Whether the picker was opened from a terminal, so closing it must give the focus back there. */
let pickerReturnsToTerminal = false
const rememberFocusBeforePicker = () => {
  if (paletteEl.hidden) pickerReturnsToTerminal = terminalHasFocus()
}

function showPicker(items: Item[], placeholder: string): void {
  rememberFocusBeforePicker()
  pickerItems = items
  paletteInput.placeholder = placeholder
  paletteEl.hidden = false
  paletteInput.value = ""
  pickerIndex = 0
  renderPicker()
  paletteInput.focus()
}

function hidePicker(): void {
  paletteEl.hidden = true
  if (pickerReturnsToTerminal && terminalVisible()) focusTerminal()
  else focused.view.focus()
  pickerReturnsToTerminal = false
}

function runPicker(item: Item): void {
  hidePicker()
  void Promise.resolve(item.run())
}

paletteInput.addEventListener("input", () => {
  if (promptResolve) return
  pickerIndex = 0
  renderPicker()
})
paletteInput.addEventListener("keydown", (e) => {
  if (promptResolve) {
    const done = promptResolve
    if (e.key === "Enter" || e.key === "Escape") {
      promptResolve = null
      const value = e.key === "Enter" ? paletteInput.value : null
      hidePicker()
      done(value)
      e.preventDefault()
    }
    return
  }
  if (e.key === "Escape") hidePicker()
  else if (e.key === "ArrowDown") {
    pickerIndex = Math.min(pickerIndex + 1, pickerMatches.length - 1)
    renderPicker()
    e.preventDefault()
  } else if (e.key === "ArrowUp") {
    pickerIndex = Math.max(pickerIndex - 1, 0)
    renderPicker()
    e.preventDefault()
  } else if (e.key === "Enter") {
    if (pickerMatches.length > 0) runPicker(pickerMatches[pickerIndex]) // nothing listed (yet): leave the picker open
    e.preventDefault()
  }
})
paletteInput.addEventListener("blur", () => {
  if (promptResolve) {
    const done = promptResolve
    promptResolve = null
    done(null)
  }
  paletteEl.hidden = true
})

// ---- Start -----------------------------------------------------------------------
installOwoCopy()
void initIconTheme().then(() => groups.forEach(renderTabs))
exactWheel(searchPanel.list, 20)
const firstGroup = createGroup(0, makeBuffer(null, ""))
setFocused(firstGroup)
firstGroup.view.focus()

interface LaunchPath {
  path: string
  is_dir: boolean
}

/** Open the files and the folder given on the command line, then load settings that depend on them. */
async function startup(): Promise<void> {
  // Files from `e file…` run in one of this editor's terminals.
  await listen<string[]>("open-files", async (e) => {
    for (const p of e.payload) await openPath(p)
  })
  const paths = await invoke<LaunchPath[]>("launch_paths")
  const dirs = paths.filter((p) => p.is_dir)
  if (dirs.length > 1) showErrorToUser(`Only one folder can be opened; ignoring ${dirs.slice(1).map((d) => d.path).join(", ")}`)
  // Files that are all in one folder open that folder: `void-editor a/x a/y` is `void-editor a a/x a/y`.
  workspace = dirs.length > 0 ? dirs[0].path : sharedFolder(paths.map((p) => p.path))
  try {
    await applySettings()
  } catch (e) {
    // A broken settings file must not stop the editor from opening what you asked for (you may be here to fix it).
    showErrorToUser(errorText(e))
  }
  await loadTextReplace()
  for (const p of paths.filter((p) => !p.is_dir)) await openPath(p.path)
  setFocused(focused)
  refreshAllViews()
  // After the files are on screen: listing a big folder (only needed here for its folder icons) takes a while.
  if (workspace !== null) await listWorkspaceFiles(workspace)
}
void startup()
window.addEventListener("focus", () => void loadTextReplace())

// Exposed so tests can inspect the editor.
;(window as unknown as { __editor: unknown }).__editor = {
  summary: () => ({
    focused: groups.indexOf(focused),
    groups: groups.map((g) => ({
      tabs: g.buffers.map((b) => nameOf(b) + (b.dirty ? "*" : "")),
      active: nameOf(g.active),
      doc: g.view.state.doc.toString(),
      head: g.view.state.selection.main.head,
      ranges: g.view.state.selection.ranges.length,
    })),
  }),
  view: () => focused.view,
}
