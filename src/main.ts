import "./style.css"
import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state"
import {
  EditorView,
  type ViewUpdate,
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
import { ask, open, save } from "@tauri-apps/plugin-dialog"
import { cursorsAtLineEnds, deleteLines } from "./lines.ts"
import { fileIconUrl, folderIconUrlFor, iconImg, initIconTheme, loadFolderIcons } from "./icons.ts"
import { makeExcluder, prunableNames } from "./glob.ts"
import { configDir, loadSettings } from "./settings.ts"
import { owoEnabled, owoExtension, setOwoEnabled } from "./owo.ts"
import { refreshDecorations, setTextReplace, textReplaceExtension } from "./textreplace.ts"
import { runFormatters } from "./format.ts"
import { runAutoRegex } from "./autoregex-io.ts"
import { forceLinting, linter, lintGutter } from "@codemirror/lint"
import { go } from "@codemirror/lang-go"
import { LspManager, type LspLocation } from "./lsp.ts"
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
const editorsEl = document.getElementById("editors")!

function showErrorToUser(msg: string): void {
  errorEl.textContent = msg
}
window.addEventListener("error", (e) => showErrorToUser(e.message))
window.addEventListener("unhandledrejection", (e) =>
  showErrorToUser(String(e.reason?.message ?? e.reason)),
)

// ---- Buffers, groups (splits) and workspace -------------------------------------
interface Buffer {
  key: string // buffers with the same key are views of one file and stay in sync
  path: string | null // null = untitled
  state: EditorState
  dirty: boolean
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
let workspace: string | null = null
let untitledCount = 0

const baseName = (p: string | null) => (p ? p.split(/[\\/]/).pop()! : "untitled.py")
const allBuffers = () => groups.flatMap((g) => g.buffers)
const groupOfView = (v: EditorView) => groups.find((g) => g.view === v)!

/** Marks changes copied from another view of the same file, so they are not copied back. */
const synced = Annotation.define<boolean>()

// ---- Language (python gets the pybrace decorations) -----------------------
const languageSlot = new Compartment()

function languageFor(path: string | null) {
  if (path === null || path.endsWith(".py")) return [python(), pybraceExtension]
  if (path.endsWith(".go")) return [go()]
  return []
}

// ---- Language servers -------------------------------------------------------------
const lsp = new LspManager()
const lspRoot = (path: string) => workspace ?? path.slice(0, path.lastIndexOf("/"))

lsp.onDiagnostics = (path) => {
  for (const g of groups) if (g.active.path === path) forceLinting(g.view)
}

function lspPosition(view: EditorView) {
  const head = view.state.selection.main.head
  const line = view.state.doc.lineAt(head)
  return { line: line.number - 1, character: head - line.from }
}

async function gotoLocation(loc: LspLocation): Promise<void> {
  await openPath(loc.path)
  const view = focused.view
  const doc = view.state.doc
  const at = (p: { line: number; character: number }) => doc.line(p.line + 1).from + p.character
  view.dispatch({ selection: { anchor: at(loc.range.start), head: at(loc.range.end) }, scrollIntoView: true })
  view.focus()
}

async function lspLookup(method: "textDocument/definition" | "textDocument/references"): Promise<void> {
  const path = focused.active.path
  if (path === null) throw new Error("save the file first: language servers need a file path")
  const locs = await lsp.locations(method, path, lspRoot(path), lspPosition(focused.view))
  if (locs.length === 0) return showErrorToUser(method === "textDocument/definition" ? "No definition found" : "No references found")
  if (locs.length === 1) return gotoLocation(locs[0])
  const rel = (p: string) => (workspace !== null && p.startsWith(workspace + "/") ? p.slice(workspace.length + 1) : p)
  const textOf = async (l: LspLocation) => {
    const open = allBuffers().find((b) => b.path === l.path)
    const text = open ? (open === focused.active ? focused.view.state : open.state).doc.toString() : await invoke<string>("read_text", { path: l.path })
    return text.split("\n")[l.range.start.line].trim()
  }
  const items: Item[] = []
  for (const l of locs) {
    items.push({ label: `${rel(l.path)}:${l.range.start.line + 1}  ${await textOf(l)}`, path: l.path, run: () => gotoLocation(l) })
  }
  showPicker(items, method === "textDocument/definition" ? "Definitions" : "References")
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

const vscodeKeys: KeyBinding[] = [
  { key: "Mod-d", run: deleteLines },
  { key: "Mod-e", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
  { key: "Shift-Alt-i", run: cursorsAtLineEnds, preventDefault: true },
  { key: "Mod-Shift-\\", run: cursorMatchingBracket },
  { key: "Mod-ArrowUp", run: indentJumpUp, shift: selectIndentJumpUp },
  { key: "Mod-ArrowDown", run: indentJumpDown, shift: selectIndentJumpDown },
  { key: "Alt-ArrowUp", run: indentJumpUp, shift: selectIndentJumpUp },
  { key: "Alt-ArrowDown", run: indentJumpDown, shift: selectIndentJumpDown },
  { key: "Alt-ArrowLeft", run: run(() => focusGroup(-1)), preventDefault: true },
  { key: "Alt-ArrowRight", run: run(() => focusGroup(1)), preventDefault: true },
  { key: "Mod-Alt-ArrowLeft", run: run(() => moveTab(-1)), preventDefault: true },
  { key: "Mod-Alt-ArrowRight", run: run(() => moveTab(1)), preventDefault: true },
  { key: "Mod-\\", run: run(splitRight), preventDefault: true },
  { key: "Shift-Alt-ArrowRight", run: expandBracketSection },
  { key: "Shift-Alt-ArrowLeft", run: shrinkBracketSection },
  { key: "Mod-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Mod-Shift-f", run: openSearchPanel, scope: panelScope, preventDefault: true },
  { key: "Alt-r", run: toggleSearch("regexp"), scope: panelScope },
  { key: "Alt-w", run: toggleSearch("wholeWord"), scope: panelScope },
  { key: "Alt-c", run: toggleSearch("caseSensitive"), scope: panelScope },
  { key: "Mod-s", run: run(() => saveFile()), preventDefault: true },
  { key: "Mod-Shift-s", run: run(() => saveFile(true)), preventDefault: true },
  { key: "Mod-o", run: run(openFile), preventDefault: true },
  { key: "Mod-k o", run: run(openFolder), preventDefault: true },
  { key: "Mod-k u", run: run(closeAll), preventDefault: true },
  { key: "Mod-w", run: run(() => closeBuffer(focused, focused.active)), preventDefault: true },
  { key: "Mod-p", run: run(quickOpen), preventDefault: true },
  { key: "Ctrl-Tab", run: () => (cycle(1), true), preventDefault: true },
  { key: "Ctrl-Shift-Tab", run: () => (cycle(-1), true), preventDefault: true },
  { key: "Shift-Alt-g", run: run(formatDocument), preventDefault: true },
  { key: "Mod-Shift-i", run: formatPython },
  { key: "Mod-Shift-p", run: () => (showPicker(commands, "Type a command"), true), preventDefault: true },
  { key: "Mod-l", run: selectLine },
  { key: "F12", run: run(() => lspLookup("textDocument/definition")), preventDefault: true },
  { key: "Shift-F12", run: run(() => lspLookup("textDocument/references")), preventDefault: true },
]

const commands: Item[] = [
  { label: "File: Open...", run: openFile },
  { label: "File: Open Folder...", run: openFolder },
  { label: "File: Quick Open", run: quickOpen },
  { label: "File: Save", run: () => saveFile() },
  { label: "File: Save As...", run: () => saveFile(true) },
  { label: "File: Close", run: () => closeBuffer(focused, focused.active) },
  { label: "File: Close All", run: closeAll },
  { label: "File: Next", run: () => cycle(1) },
  { label: "File: Previous", run: () => cycle(-1) },
  { label: "View: Split Right", run: splitRight },
  { label: "View: Move Tab Left", run: () => moveTab(-1) },
  { label: "View: Move Tab Right", run: () => moveTab(1) },
  { label: "View: Focus Left Split", run: () => focusGroup(-1) },
  { label: "View: Focus Right Split", run: () => focusGroup(1) },
  { label: "Owoify: Toggle", run: toggleOwo },
  { label: "Go to Definition (F12)", run: () => lspLookup("textDocument/definition") },
  { label: "Find All References (Shift+F12)", run: () => lspLookup("textDocument/references") },
  { label: "Text Replace: Reload textreplace.json", run: loadTextReplace },
  { label: "Text Replace: Open / Create textreplace.json", run: openTextReplaceFile },
  { label: "Format Document", run: formatDocument },
  { label: "Format: pybrace blank lines only", run: () => formatPython(focused.view) },
  { label: "Find", run: () => openSearchPanel(focused.view) },
  { label: "Select All", run: () => selectAll(focused.view) },
  { label: "Delete Line", run: () => deleteLines(focused.view) },
  { label: "Add Cursors to Line Ends", run: () => cursorsAtLineEnds(focused.view) },
  { label: "Expand Selection to Next Brackets", run: () => expandBracketSection(focused.view) },
  { label: "Shrink Selection", run: () => shrinkBracketSection(focused.view) },
]

// ---- Editor state per buffer --------------------------------------------------
function makeState(doc: string, path: string | null): EditorState {
  return EditorState.create({
    doc,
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
      languageSlot.of(languageFor(path)),
      lintGutter(),
      textReplaceExtension,
      owoExtension,
      linter(
        async (view) => {
          const res = await runAutoRegex(view.state.doc.toString(), groupOfView(view).active.path, workspace, true)
          reportRuleErrors(res.errors)
          const out = res.diagnostics.map((d) => ({ from: d.from, to: d.to, severity: d.severity, message: d.message }))
          const path = groupOfView(view).active.path
          if (path !== null && lsp.handles(path)) {
            // null = the server has not caught up with the latest text yet; its next publish re-runs the linter.
            const items = lsp.diagnosticsFor(path, lspRoot(path)) ?? []
            const doc = view.state.doc
            const sev = ["error", "error", "warning", "info", "hint"] as const
            for (const d of items) {
              out.push({
                from: doc.line(d.range.start.line + 1).from + d.range.start.character,
                to: doc.line(d.range.end.line + 1).from + d.range.end.character,
                severity: sev[d.severity ?? 1] as "error",
                message: d.source ? `${d.message} (${d.source})` : d.message,
              })
            }
          }
          return out
        },
        { delay: 300 },
      ),
      EditorView.domEventHandlers({
        // Alt+click = go to definition at the clicked position.
        mousedown: (e, v) => {
          if (!e.altKey || e.button !== 0) return false
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
          if (pos === null) return false
          v.dispatch({ selection: { anchor: pos } })
          void lspLookup("textDocument/definition")
          return true
        },
        focus: (_e, v) => {
          setFocused(groupOfView(v))
        },
      }),
      EditorView.updateListener.of(onUpdate),
    ],
  })
}

function makeBuffer(path: string | null, text: string, key?: string): Buffer {
  const k = key ?? path ?? `untitled:${++untitledCount}`
  return { key: k, path, state: makeState(text, path), dirty: false }
}

function onUpdate(u: ViewUpdate): void {
  const g = groupOfView(u.view)
  if (u.docChanged) {
    const buf = g.active
    if (buf.path !== null && lsp.handles(buf.path) && !u.transactions.some((t) => t.annotation(synced))) {
      lsp.change(buf.path, lspRoot(buf.path), u.state.doc.toString())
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
          else b.state = b.state.update(spec).state
        }
      }
    }
    if (!buf.dirty) setDirty(buf.key, true)
  }
  const expanding = u.transactions.some((t) => t.isUserEvent("select.expand"))
  if ((u.selectionSet || u.docChanged) && !expanding) resetExpandHistory()
  if (g === focused) refreshStatus(u.state)
}

function setDirty(key: string, dirty: boolean): void {
  for (const b of allBuffers()) if (b.key === key) b.dirty = dirty
  groups.forEach(renderTabs)
}

function refreshStatus(state: EditorState): void {
  const err = state.field(pybraceField, false)?.error ?? null
  if (err) showErrorToUser(err)
  else if (errorEl.textContent?.startsWith("pybrace:")) showErrorToUser("")
  const sel = state.selection
  const line = state.doc.lineAt(sel.main.head)
  infoEl.textContent = `Ln ${line.number}, Col ${sel.main.head - line.from + 1}${
    sel.ranges.length > 1 ? `  ${sel.ranges.length} cursors` : ""
  }`
}

/** Folder icon (if the folder has a .foldericon.png) followed by the file type icon. */
function fileIcons(path: string | null): HTMLImageElement[] {
  if (path === null) return []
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
      tab.title = b.path ?? "untitled"
      const label = document.createElement("span")
      label.textContent = `${b.dirty ? "● " : ""}${baseName(b.path)}`
      const icons = fileIcons(b.path)
      const close = document.createElement("span")
      close.className = "tab-close"
      close.textContent = "×"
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
}

function setFocused(g: Group): void {
  focused = g
  groups.forEach((x) => x.el.classList.toggle("focused", x === g))
  document.title = `${baseName(g.active.path)}${workspace ? " - " + baseName(workspace) : ""} - Void`
  refreshStatus(g.view.state)
}

/** Show `buf` in group `g`. */
function activate(g: Group, buf: Buffer, takeFocus = true): void {
  g.active.state = g.view.state
  g.active = buf
  g.view.setState(buf.state)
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
  // Focus follows the mouse (but never steals focus from the picker).
  el.addEventListener("mouseenter", () => {
    if (!paletteEl.hidden || focused === g) return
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
  const text = other ? other.state.doc.toString() : await invoke<string>("read_text", { path })
  // Reuse an untouched empty untitled buffer instead of leaving it behind.
  const pristine = g.buffers.find(
    (b) => b.path === null && !b.dirty && (b === g.active ? g.view.state : b.state).doc.length === 0,
  )
  if (pristine && groups.every((x) => x.buffers.every((b) => b === pristine || b.key !== pristine.key))) {
    g.buffers.splice(g.buffers.indexOf(pristine), 1)
  }
  if (!other && lsp.handles(path)) lsp.open(path, lspRoot(path), text)
  const buf = makeBuffer(path, text)
  buf.dirty = other?.dirty ?? false
  g.buffers.push(buf)
  activate(g, buf)
}

async function openFile(): Promise<void> {
  const path = await open({ multiple: false, directory: false, defaultPath: workspace ?? undefined })
  if (path !== null) await openPath(path)
}

async function openFolder(): Promise<void> {
  const dir = await open({ multiple: false, directory: true })
  if (dir === null) return
  workspace = dir
  lsp.configure((await loadSettings(dir)).lsp)
  setFocused(focused)
  await loadTextReplace()
  showPicker(await workspaceItems(), "Go to file in " + baseName(dir))
}

async function saveFile(forceAs = false): Promise<void> {
  const g = focused
  const buf = g.active
  let path = buf.path
  if (path === null || forceAs) {
    const chosen = await save({ defaultPath: path ?? workspace ?? "untitled.py" })
    if (chosen === null) return
    path = chosen
  }
  let contents = g.view.state.doc.toString()
  if ((await loadSettings(workspace))["autoregex.onSave"]) {
    const res = await runAutoRegex(contents, path, workspace, false)
    reportRuleErrors(res.errors)
    if (res.text !== contents) {
      replaceChanged(g.view, contents, res.text)
      contents = res.text
    }
  }
  await invoke("write_text", { path, contents })
  if (lsp.handles(path)) {
    if (path !== buf.path) lsp.open(path, lspRoot(path), contents)
    else lsp.save(path, lspRoot(path), contents)
  }
  const oldKey = buf.key
  for (const og of groups) {
    for (const b of og.buffers) {
      if (b.key !== oldKey) continue
      b.key = path
      b.path = path
      b.dirty = false
      const effects = languageSlot.reconfigure(languageFor(path))
      if (b === og.active) og.view.dispatch({ effects })
      else b.state = b.state.update({ effects }).state
    }
  }
  groups.forEach(renderTabs)
  setFocused(g)
  if (baseName(path) === "textreplace.json") await loadTextReplace()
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
  const i = g.buffers.indexOf(buf)
  g.buffers.splice(i, 1)
  if (g.buffers.length === 0) {
    if (groups.length > 1) return removeGroup(g)
    g.buffers.push(makeBuffer(null, ""))
    return activate(g, g.buffers[0])
  }
  if (buf === g.active) activate(g, g.buffers[Math.min(i, g.buffers.length - 1)])
  else renderTabs(g)
}

async function closeAll(): Promise<void> {
  const dirty = new Set(allBuffers().filter((b) => b.dirty).map((b) => b.key)).size
  if (dirty > 0 && !(await confirmDiscard(dirty))) return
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

/** Replace `before` with `after` in the view, touching only the part that changed so cursors stay put. */
function replaceChanged(view: EditorView, before: string, after: string): void {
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
}

function reportRuleErrors(errors: string[]): void {
  if (errors.length) showErrorToUser(errors.map((e) => e.replaceAll("\n", " ")).join("  |  "))
}

/** Alt+Shift+G: every formatter configured for this file type, in the configured order. */
async function formatDocument(): Promise<void> {
  const g = focused
  const path = g.active.path ?? "untitled.py"
  const before = g.view.state.doc.toString()
  const settings = await loadSettings(workspace)
  const after = await runFormatters(before, path, settings, async (t) => {
    const res = await runAutoRegex(t, g.active.path, workspace, false)
    reportRuleErrors(res.errors)
    return res.text
  })
  if (after !== before) replaceChanged(g.view, before, after)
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
}

// ---- Quick open ----------------------------------------------------------------
async function workspaceItems(): Promise<Item[]> {
  const seen = new Set<string>()
  const items: Item[] = []
  for (const b of allBuffers()) {
    if (seen.has(b.key)) continue
    seen.add(b.key)
    items.push({
      label: `${b.dirty ? "● " : ""}${b.path ? relative(b.path) : "untitled.py"}`,
      run: () => activateBuffer(b),
      path: b.path ?? undefined,
    })
  }
  if (workspace === null) return items
  const root = workspace
  // Settings are read every time, so edits to files.exclude apply on the next ^p.
  const settings = await loadSettings(root)
  const exclude = settings["files.exclude"]
  const files = await invoke<string[]>("list_files", { root, skip: prunableNames(exclude) })
  await loadFolderIcons(root, files)
  groups.forEach(renderTabs)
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

// ---- Picker (command palette and quick open) -----------------------------------
const paletteEl = document.getElementById("palette")!
const paletteInput = document.getElementById("palette-input") as HTMLInputElement
const paletteList = document.getElementById("palette-list")!
let pickerItems: Item[] = []
let pickerMatches: Item[] = []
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
  pickerMatches =
    q === ""
      ? pickerItems
      : pickerItems
          .map((item) => ({ item, score: fuzzyPath(q, item.label) }))
          .filter((m) => m.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((m) => m.item)
  pickerMatches = pickerMatches.slice(0, 100)
  pickerIndex = Math.min(pickerIndex, Math.max(0, pickerMatches.length - 1))
  paletteList.replaceChildren(
    ...pickerMatches.map((item, i) => {
      const li = document.createElement("li")
      li.append(...fileIcons(item.path ?? null), item.label)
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

function showPicker(items: Item[], placeholder: string): void {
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
  focused.view.focus()
}

function runPicker(item: Item): void {
  hidePicker()
  void Promise.resolve(item.run())
}

paletteInput.addEventListener("input", () => {
  pickerIndex = 0
  renderPicker()
})
paletteInput.addEventListener("keydown", (e) => {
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
    runPicker(pickerMatches[pickerIndex])
    e.preventDefault()
  }
})
paletteInput.addEventListener("blur", () => {
  paletteEl.hidden = true
})

// ---- Start -----------------------------------------------------------------------
void initIconTheme().then(() => groups.forEach(renderTabs))
const firstGroup = createGroup(0, makeBuffer(null, ""))
setFocused(firstGroup)
firstGroup.view.focus()

interface LaunchPath {
  path: string
  is_dir: boolean
}

/** Open the files and the folder given on the command line, then load settings that depend on them. */
async function startup(): Promise<void> {
  const paths = await invoke<LaunchPath[]>("launch_paths")
  const dirs = paths.filter((p) => p.is_dir)
  if (dirs.length > 1) showErrorToUser(`Only one folder can be opened; ignoring ${dirs.slice(1).map((d) => d.path).join(", ")}`)
  if (dirs.length > 0) workspace = dirs[0].path
  const settings = await loadSettings(workspace)
  lsp.configure(settings.lsp)
  setOwoEnabled(settings["owoify.enabled"])
  await loadTextReplace()
  for (const p of paths.filter((p) => !p.is_dir)) await openPath(p.path)
  setFocused(focused)
  refreshAllViews()
}
void startup()
window.addEventListener("focus", () => void loadTextReplace())

// Exposed so tests can inspect the editor.
;(window as unknown as { __editor: unknown }).__editor = {
  summary: () => ({
    focused: groups.indexOf(focused),
    groups: groups.map((g) => ({
      tabs: g.buffers.map((b) => baseName(b.path) + (b.dirty ? "*" : "")),
      active: baseName(g.active.path),
      doc: g.view.state.doc.toString(),
      head: g.view.state.selection.main.head,
      ranges: g.view.state.selection.ranges.length,
    })),
  }),
  view: () => focused.view,
}
