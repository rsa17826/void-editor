import { EditorSelection } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { syntaxTree } from "@codemirror/language"

// Alt+Shift+Right grows the selection by one bracket section, Alt+Shift+Left shrinks it back.

const OPEN = "([{"
const CLOSE = ")]}"

let stack: { anchor: number; head: number }[] = []

/** Matched bracket pairs [open, close] (positions of the bracket characters). */
function bracketPairs(view: EditorView): [number, number][] {
  const text = view.state.doc.toString()
  const tree = syntaxTree(view.state)
  const pairs: [number, number][] = []
  const open: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const isOpen = OPEN.includes(ch)
    const isClose = CLOSE.includes(ch)
    if (!isOpen && !isClose) continue
    const name = tree.resolveInner(i, 1).name
    if (/String|Comment/.test(name)) continue
    if (isOpen) {
      open.push(i)
    } else {
      const o = open.pop()
      if (o === undefined) throw new Error(`Unmatched ${ch} at offset ${i}`)
      if (OPEN.indexOf(text[o]) !== CLOSE.indexOf(ch)) {
        throw new Error(`Mismatched ${text[o]} at ${o} and ${ch} at ${i}`)
      }
      pairs.push([o, i])
    }
  }
  return pairs
}

export function expandBracketSection(view: EditorView): boolean {
  const { from, to, anchor, head } = view.state.selection.main
  let best: [number, number] | null = null
  for (const [o, c] of bracketPairs(view)) {
    for (const cand of [
      [o + 1, c],
      [o, c + 1],
    ] as [number, number][]) {
      const contains = cand[0] <= from && cand[1] >= to
      const bigger = cand[0] < from || cand[1] > to
      if (contains && bigger && (!best || cand[1] - cand[0] < best[1] - best[0])) {
        best = cand
      }
    }
  }
  if (!best) throw new Error("No enclosing brackets")
  stack.push({ anchor, head })
  view.dispatch({
    selection: EditorSelection.single(best[0], best[1]),
    userEvent: "select.expand",
  })
  return true
}

export function shrinkBracketSection(view: EditorView): boolean {
  const prev = stack.pop()
  if (!prev) throw new Error("Nothing to shrink")
  view.dispatch({
    selection: EditorSelection.single(prev.anchor, prev.head),
    userEvent: "select.expand",
  })
  return true
}

/** Forget the expand history once the selection changes any other way. */
export function resetExpandHistory(): void {
  stack = []
}
