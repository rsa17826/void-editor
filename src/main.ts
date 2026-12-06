import "./style.css"
import { Compartment, EditorState, Prec } from "@codemirror/state"
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type KeyBinding,
} from "@codemirror/view"
import {
  cursorMatchingBracket,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentWithTab,
  selectAll,
  selectLine,
} from "@codemirror/commands"
import {
  bracketMatching,
  indentOnInput,
  indentUnit,
} from "@codemirror/language"
import {
  SearchQuery,
  getSearchQuery,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches,
  setSearchQuery,
} from "@codemirror/search"
import { python } from "@codemirror/lang-python"
import { invoke } from "@tauri-apps/api/core"
import { open, save } from "@tauri-apps/plugin-dialog"
import { formatText } from "./formatters.ts"
import { voidTheme } from "./theme.ts"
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
const nameEl = document.getElementById("file-name")!

function showErrorToUser(msg: string): void {
  errorEl.textContent = msg
}
window.addEventListener("error", (e) => showErrorToUser(e.message))
window.addEventListener("unhandledrejection", (e) =>
  showErrorToUser(String(e.reason?.message ?? e.reason)),
)

// ---- File state ------------------------------------------------------------
let currentPath: string | null = null
let dirty = false

function updateTitle(): void {
  const name = currentPath ? currentPath.split(/[\\/]/).pop() : "untitled.py"
  nameEl.textContent = `${dirty ? "● " : ""}${name}`
  document.title = `${name} - Void`
}

async function openFile(): Promise<boolean> {
  const path = await open({ multiple: false, directory: false })
  if (path === null) return true
  const text = await invoke<string>("read_text", { path })
  currentPath = path
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    userEvent: "input.open",
  })
  dirty = false
  setLanguage(path)
  updateTitle()
  return true
}

async function saveFile(forceAs = false): Promise<boolean> {
  let path = currentPath
  if (path === null || forceAs) {
    path = await save({ defaultPath: currentPath ?? "untitled.py" })
    if (path === null) return true
  }
  await invoke("write_text", { path, contents: view.state.doc.toString() })
  currentPath = path
  dirty = false
  setLanguage(path)
  updateTitle()
  return true
}

async function formatDocument(): Promise<boolean> {
  const before = view.state.doc.toString()
  const after = await formatText(before, currentPath ?? "untitled.py")
  if (after === before) return true
  // Replace only the part that changed so cursors and scroll position stay put.
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let endB = before.length
  let endA = after.length
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--
    endA--
  }
  view.dispatch({
    changes: { from: start, to: endB, insert: after.slice(start, endA) },
    userEvent: "input.format",
  })
  return true
}

// ---- Language (python gets the pybrace decorations) -----------------------
const languageSlot = new Compartment()

function languageFor(path: string | null) {
  if (path === null || path.endsWith(".py")) return [python(), pybraceExtension]
  return []
}

function setLanguage(path: string | null): void {
  view.dispatch({ effects: languageSlot.reconfigure(languageFor(path)) })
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

// ---- Commands (also listed in the palette) --------------------------------
interface Cmd {
  name: string
  run: (v: EditorView) => boolean | Promise<boolean>
}

const commands: Cmd[] = [
  { name: "File: Open...", run: () => openFile() },
  { name: "File: Save", run: () => saveFile() },
  { name: "File: Save As...", run: () => saveFile(true) },
  { name: "Format Document", run: formatDocument },
  { name: "Format: pybrace blank lines only", run: formatPython },
  { name: "Find", run: openSearchPanel },
  { name: "Select All", run: selectAll },
  { name: "Delete Line", run: deleteLine },
  { name: "Expand Selection to Next Brackets", run: expandBracketSection },
  { name: "Shrink Selection", run: shrinkBracketSection },
]

// ---- Keymap (VS Code style) --------------------------------------------------
const panelScope = "editor search-panel"

const vscodeKeys: KeyBinding[] = [
  { key: "Mod-d", run: deleteLine },
  { key: "Mod-e", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
  { key: "Mod-Shift-\\", run: cursorMatchingBracket },
  { key: "Mod-ArrowUp", run: indentJumpUp, shift: selectIndentJumpUp },
  { key: "Mod-ArrowDown", run: indentJumpDown, shift: selectIndentJumpDown },
  { key: "Alt-ArrowUp", run: indentJumpUp, shift: selectIndentJumpUp },
  { key: "Alt-ArrowDown", run: indentJumpDown, shift: selectIndentJumpDown },
  { key: "Shift-Alt-ArrowRight", run: expandBracketSection },
  { key: "Shift-Alt-ArrowLeft", run: shrinkBracketSection },
  { key: "Mod-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Mod-Shift-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Alt-r", run: toggleSearch("regexp"), scope: panelScope },
  { key: "Alt-w", run: toggleSearch("wholeWord"), scope: panelScope },
  { key: "Alt-c", run: toggleSearch("caseSensitive"), scope: panelScope },
  { key: "Mod-s", run: () => (void saveFile(), true), preventDefault: true },
  { key: "Mod-Shift-s", run: () => (void saveFile(true), true), preventDefault: true },
  { key: "Mod-o", run: () => (void openFile(), true), preventDefault: true },
  { key: "Shift-Alt-g", run: () => (void formatDocument(), true), preventDefault: true },
  { key: "Mod-Shift-i", run: formatPython },
  { key: "Mod-Shift-p", run: () => (showPalette(), true), preventDefault: true },
  { key: "Mod-l", run: selectLine },
]

// ---- Editor ------------------------------------------------------------------
const view = new EditorView({
  parent: document.getElementById("editor")!,
  state: EditorState.create({
    doc: "def greet(name):\n    if name:\n        print(name)\n    else:\n        print('nobody')\n\n    return 1\n\n\nclass A:\n    def go(self):\n        pass\n",
    extensions: [
      Prec.highest(keymap.of(vscodeKeys)),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      dropCursor(),
      indentUnit.of("    "),
      indentOnInput(),
      bracketMatching(),
      highlightSelectionMatches(),
      search({ top: false }),
      EditorState.allowMultipleSelections.of(true),
      // Ctrl+click (and drag) adds a new cursor / selection range.
      EditorView.clickAddsSelectionRange.of((e) => e.ctrlKey),
      keymap.of([indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      voidTheme,
      languageSlot.of(languageFor(null)),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          dirty = true
          updateTitle()
        }
        const expanding = u.transactions.some((t) => t.isUserEvent("select.expand"))
        if ((u.selectionSet || u.docChanged) && !expanding) resetExpandHistory()
        const err = u.state.field(pybraceField, false)?.error ?? null
        if (err) showErrorToUser(err)
        else if (errorEl.textContent?.startsWith("pybrace:")) showErrorToUser("")
        const sel = u.state.selection
        const line = u.state.doc.lineAt(sel.main.head)
        infoEl.textContent = `Ln ${line.number}, Col ${sel.main.head - line.from + 1}${
          sel.ranges.length > 1 ? `  ${sel.ranges.length} cursors` : ""
        }`
      }),
    ],
  }),
})
view.focus()
updateTitle()

// ---- Command palette ---------------------------------------------------------
const paletteEl = document.getElementById("palette")!
const paletteInput = document.getElementById("palette-input") as HTMLInputElement
const paletteList = document.getElementById("palette-list")!
let paletteIndex = 0
let paletteMatches: Cmd[] = commands

function renderPalette(): void {
  const q = paletteInput.value.toLowerCase()
  paletteMatches = commands.filter((c) => c.name.toLowerCase().includes(q))
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteMatches.length - 1))
  paletteList.replaceChildren(
    ...paletteMatches.map((c, i) => {
      const li = document.createElement("li")
      li.textContent = c.name
      if (i === paletteIndex) li.className = "active"
      li.onmousedown = (e) => {
        e.preventDefault()
        runPalette(c)
      }
      return li
    }),
  )
}

function showPalette(): void {
  paletteEl.hidden = false
  paletteInput.value = ""
  paletteIndex = 0
  renderPalette()
  paletteInput.focus()
}

function hidePalette(): void {
  paletteEl.hidden = true
  view.focus()
}

function runPalette(c: Cmd): void {
  hidePalette()
  void Promise.resolve(c.run(view))
}

paletteInput.addEventListener("input", () => {
  paletteIndex = 0
  renderPalette()
})
paletteInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hidePalette()
  else if (e.key === "ArrowDown") {
    paletteIndex = Math.min(paletteIndex + 1, paletteMatches.length - 1)
    renderPalette()
    e.preventDefault()
  } else if (e.key === "ArrowUp") {
    paletteIndex = Math.max(paletteIndex - 1, 0)
    renderPalette()
    e.preventDefault()
  } else if (e.key === "Enter") {
    runPalette(paletteMatches[paletteIndex])
    e.preventDefault()
  }
})
paletteInput.addEventListener("blur", () => {
  paletteEl.hidden = true
})

// Exposed so tests and the palette can drive the editor.
;(window as unknown as { editorView: EditorView }).editorView = view
