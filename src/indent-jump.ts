import { EditorSelection, type SelectionRange } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import type { Text } from "@codemirror/state"

// Port of the indent-jump extension: jump between lines of the same indentation.

function isBlank(text: string): boolean {
  return /^[ \t]*$/.test(text)
}

function indentOf(text: string): number {
  return text.length - text.trimStart().length
}

/** 1-based line number to jump to from `lineNo`, or null. */
function targetLine(doc: Text, lineNo: number, dir: 1 | -1): number | null {
  const level = indentOf(doc.line(lineNo).text)
  const first = lineNo + dir
  if (first < 1 || first > doc.lines) return null
  const firstText = doc.line(first).text

  if (indentOf(firstText) !== level || isBlank(firstText)) {
    // Skip differing / blank lines to the next line at this level.
    for (let n = first; n >= 1 && n <= doc.lines; n += dir) {
      const text = doc.line(n).text
      if (!isBlank(text) && indentOf(text) === level) return n
    }
    return null
  }
  // Inside a same-indent block: go to its last line.
  let last = first
  for (let n = first + dir; n >= 1 && n <= doc.lines; n += dir) {
    const text = doc.line(n).text
    if (isBlank(text) || indentOf(text) !== level) break
    last = n
  }
  return last
}

function jump(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const doc = view.state.doc
  const ranges = view.state.selection.ranges.map((r): SelectionRange => {
    const line = doc.lineAt(r.head)
    const n = targetLine(doc, line.number, dir)
    if (n === null) return r
    const col = r.head - line.from
    const target = doc.line(n)
    const head = target.from + Math.min(col, target.length)
    return extend ? EditorSelection.range(r.anchor, head) : EditorSelection.cursor(head)
  })
  view.dispatch({
    selection: EditorSelection.create(ranges, view.state.selection.mainIndex),
    scrollIntoView: true,
    userEvent: "select",
  })
  return true
}

export const indentJumpDown = (v: EditorView) => jump(v, 1, false)
export const indentJumpUp = (v: EditorView) => jump(v, -1, false)
export const selectIndentJumpDown = (v: EditorView) => jump(v, 1, true)
export const selectIndentJumpUp = (v: EditorView) => jump(v, -1, true)
