import { EditorSelection } from "@codemirror/state"
import { invoke } from "@tauri-apps/api/core"
import { EditorView } from "@codemirror/view"

// Ctrl+C / Ctrl+X with nothing selected work on the whole line(s) under the cursors, like in VS Code.
// The clipboard is written directly instead of relying on the webview's native copy event: with a bare cursor
// that event is not reliably fired (or can reach us with nothing to copy), which emptied the clipboard.

/** What the last line copy / cut put on the clipboard, so pasting it again can insert it as whole lines. */
let lastLines: string | null = null

/** The line under every cursor (each line once), each ended by a newline. */
export function cursorLinesText(view: EditorView): string {
  const doc = view.state.doc
  const seen = new Set<number>()
  let text = ""
  for (const r of view.state.selection.ranges) {
    const n = doc.lineAt(r.head).number
    if (seen.has(n)) continue
    seen.add(n)
    text += doc.line(n).text + "\n"
  }
  return text
}

export const hasSelection = (view: EditorView) => view.state.selection.ranges.some((r) => !r.empty)

/** Put the cursor lines on the clipboard. The newline also keeps a blank line from becoming an empty clipboard. */
export function copyCursorLines(view: EditorView): void {
  const text = cursorLinesText(view)
  // Only remembered once it is really on the clipboard; a failed write surfaces as an unhandled rejection, which is shown to the user.
  void navigator.clipboard.writeText(text).then(() => {
    lastLines = text
  })
}

/** Ctrl+C: nothing selected copies the cursor line(s); with a selection the browser's normal copy runs. */
export function copyLines(view: EditorView): boolean {
  if (hasSelection(view)) return false
  copyCursorLines(view)
  return true
}

/** Pasting what copyLines / a line cut put on the clipboard inserts the lines above the cursor's line, wherever in it the cursor is. */
function pasteAsLines(view: EditorView, text: string): boolean {
  if (text !== lastLines || hasSelection(view) || view.state.readOnly) return false
  const lines = text.slice(0, -1).split("\n")
  // As many lines as cursors: each cursor gets its own line, otherwise every cursor gets all of them.
  const perCursor = lines.length === view.state.selection.ranges.length
  let next = 0
  let lastLineStart = -1
  view.dispatch(
    view.state.changeByRange((range) => {
      const line = view.state.doc.lineAt(range.from)
      if (line.from === lastLineStart) return { range }
      lastLineStart = line.from
      const insert = perCursor ? lines[next++] + "\n" : text
      return { changes: { from: line.from, insert }, range: EditorSelection.cursor(range.from + insert.length) }
    }),
    { userEvent: "input.paste", scrollIntoView: true },
  )
  return true
}

/** Inserts `text` at every cursor; with as many lines as cursors, each cursor gets its own line. */
function pasteText(view: EditorView, text: string): void {
  if (view.state.readOnly || pasteAsLines(view, text)) return
  const all = view.state.toText(text)
  const perCursor = all.lines === view.state.selection.ranges.length
  let next = 1
  view.dispatch(
    view.state.changeByRange((range) => {
      const insert = perCursor ? view.state.toText(all.line(next++).text) : all
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.cursor(range.from + insert.length) }
    }),
    { userEvent: "input.paste", scrollIntoView: true },
  )
}

/** Ctrl+V: reads the clipboard through GTK, because the webview gives no text for a file copied in a file manager. */
export function pasteClipboard(view: EditorView): boolean {
  void invoke<string>("clipboard_text").then((text) => pasteText(view, text))
  return true
}

/** Pastes that don't come from Ctrl+V (the context menu) still need the whole-line behaviour. */
export const pasteCopiedLines = EditorView.domEventHandlers({
  paste: (event, view) => pasteAsLines(view, event.clipboardData!.getData("text/plain")),
})
