import {
  EditorSelection,
  type EditorState,
  type SelectionRange,
} from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

/**
 * First and last (1-based) line numbers a range touches.  A selection that ends at
 * column 0 of a line leaves that line out; for deleting, only when it also starts at
 * column 0 (a whole-line selection), so `{|..|}` still takes the `}` line with it.
 */
function coveredLines(
  state: EditorState,
  r: SelectionRange,
  needWholeLines: boolean,
): { first: number; last: number } {
  const doc = state.doc
  const a = doc.lineAt(r.from)
  const b = doc.lineAt(r.to)
  let last = b.number
  const endsAtLineStart = !r.empty && r.to === b.from && b.number > a.number
  if (endsAtLineStart && (!needWholeLines || r.from === a.from)) last = b.number - 1
  return { first: a.number, last }
}

/** Delete every line touched by each selection; each cursor lands on the same column of the next line. */
export function deleteLines(view: EditorView): boolean {
  const state = view.state
  const doc = state.doc
  view.dispatch(
    state.changeByRange((r) => {
      const { first, last } = coveredLines(state, r, true)
      const firstLine = doc.line(first)
      const lastLine = doc.line(last)
      const col = r.head - doc.lineAt(r.head).from
      if (last < doc.lines) {
        const next = doc.line(last + 1)
        const from = firstLine.from
        return {
          changes: { from, to: lastLine.to + 1 },
          range: EditorSelection.cursor(from + Math.min(col, next.length)),
        }
      }
      // Deleting through the end of the file: take the newline before it instead.
      if (first === 1) {
        return { changes: { from: 0, to: doc.length }, range: EditorSelection.cursor(0) }
      }
      const prev = doc.line(first - 1)
      return {
        changes: { from: prev.to, to: doc.length },
        range: EditorSelection.cursor(prev.from + Math.min(col, prev.length)),
      }
    }),
    { scrollIntoView: true, userEvent: "delete.line" },
  )
  return true
}

/** Alt+Shift+I: replace each multi-line selection with a cursor at the end of every selected line. */
export function cursorsAtLineEnds(view: EditorView): boolean {
  const state = view.state
  const doc = state.doc
  const out: SelectionRange[] = []
  for (const r of state.selection.ranges) {
    if (r.empty) {
      out.push(r)
      continue
    }
    const { first, last } = coveredLines(state, r, false)
    for (let n = first; n <= last; n++) out.push(EditorSelection.cursor(doc.line(n).to))
  }
  view.dispatch({
    selection: EditorSelection.create(out, out.length - 1),
    scrollIntoView: true,
    userEvent: "select",
  })
  return true
}

/** ^+Enter: a new line above each cursor's line, indented like that line, with the cursor on it. */
export function insertLineAbove(view: EditorView): boolean {
  if (view.state.readOnly) return false
  view.dispatch(
    view.state.changeByRange((r) => {
      const line = view.state.doc.lineAt(r.head)
      const indent = /^[ \t]*/.exec(line.text)![0]
      return { changes: { from: line.from, insert: indent + "\n" }, range: EditorSelection.cursor(line.from + indent.length) }
    }),
    { userEvent: "input", scrollIntoView: true },
  )
  return true
}
