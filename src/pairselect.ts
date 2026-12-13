import { matchBrackets } from "@codemirror/language"
import type { EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

const OPEN = "([{"
const CLOSE = ")]}"
const QUOTES = `"'\``

interface Pair {
  open: number // doc offset of the opening token
  close: number // doc offset of the closing token
}

/** Quote pairs on one line (unescaped, same quote char opens and closes). */
function quotePairs(state: EditorState, lineFrom: number, text: string): Pair[] {
  const out: Pair[] = []
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "\\" && quote !== null) i++
    else if (quote === null && QUOTES.includes(c)) (quote = c, (start = i))
    else if (quote !== null && c === quote) {
      out.push({ open: lineFrom + start, close: lineFrom + i })
      quote = null
    }
  }
  return out
}

/** The bracket pair that has a bracket at `at`, or null. */
function bracketPairAt(state: EditorState, at: number): Pair | null {
  const c = state.sliceDoc(at, at + 1)
  const m = OPEN.includes(c) ? matchBrackets(state, at, 1) : CLOSE.includes(c) ? matchBrackets(state, at + 1, -1) : null
  if (!m || !m.end || !m.matched) return null
  return OPEN.includes(c) ? { open: m.start.from, close: m.end.from } : { open: m.end.from, close: m.start.from }
}

/** Innermost bracket pair around `at`, scanning backwards for an unmatched opener. */
function enclosingBrackets(state: EditorState, at: number): Pair | null {
  let depth = 0
  for (let j = at - 1; j >= Math.max(0, at - 100_000); j--) {
    const c = state.sliceDoc(j, j + 1)
    if (CLOSE.includes(c)) depth++
    else if (OPEN.includes(c)) {
      if (depth > 0) depth--
      else {
        const m = matchBrackets(state, j, 1)
        return m && m.end && m.matched ? { open: m.start.from, close: m.end.from } : null
      }
    }
  }
  return null
}

/**
 * Double click on a bracket or quote selects what it encloses: without the two tokens when the click is on
 * the inner half of the token, with them when on the outer half. Double click on whitespace selects the
 * inside of the innermost pair around it. A click past the end of a line that ends in a bracket or quote acts like a
 * click on the right side of that last token. Returns false when the click is not one of those cases.
 * Called for every click from the second one on (repeated double clicks come in as clicks 3, 4, ...).
 */
export function pairSelectOnDoubleClick(e: MouseEvent, view: EditorView): boolean {
  const state = view.state
  const boundary = view.posAtCoords({ x: e.clientX, y: e.clientY })
  if (boundary === null) return false
  const line = state.doc.lineAt(boundary)
  const x0 = view.coordsAtPos(boundary)?.left
  // Which character is under the pointer: the one right of the nearest boundary, or the one left of it.
  let index = x0 !== undefined && e.clientX < x0 ? boundary - 1 : boundary
  // Past the end of the line: the line's last token (if it is a bracket or quote) is what was clicked, on its right side.
  let rightOfToken = false
  if (index >= line.to) {
    const last = line.text.trimEnd()
    if (last.length > 0 && (OPEN + CLOSE + QUOTES).includes(last[last.length - 1])) {
      index = line.from + last.length - 1
      rightOfToken = true
    }
  }
  const beyondLine = index >= line.to || index < line.from
  const ch = beyondLine ? "" : state.sliceDoc(index, index + 1)

  const select = (from: number, to: number) => {
    const apply = () => view.dispatch({ selection: { anchor: from, head: to }, userEvent: "select.pointer" })
    apply()
    // A first click inside an existing selection makes the editor collapse it to a cursor on mouse up; re-apply after that.
    window.addEventListener("mouseup", () => setTimeout(apply, 0), { once: true })
    return true
  }

  // (An empty string is "included" in every string, so beyond the line it must be excluded explicitly.)
  const isBracket = ch !== "" && (OPEN.includes(ch) || CLOSE.includes(ch))
  const isQuote = ch !== "" && QUOTES.includes(ch)
  if (isBracket || isQuote) {
    const pair = isBracket
      ? bracketPairAt(state, index)
      : quotePairs(state, line.from, line.text).find((p) => p.open === index || p.close === index)
    if (!pair) return false
    const a = view.coordsAtPos(index)
    const b = view.coordsAtPos(index + 1)
    const isOpener = index === pair.open
    // Without coordinates (token hidden behind a widget) fall back to the outer side.
    let inner = false
    if (rightOfToken) inner = isOpener
    else if (a && b) {
      const rightHalf = e.clientX >= (a.left + b.left) / 2
      inner = isOpener ? rightHalf : !rightHalf
    }
    return inner ? select(pair.open + 1, pair.close) : select(pair.open, pair.close + 1)
  }

  if (beyondLine || /\s/.test(ch)) {
    const candidates: Pair[] = []
    const b = enclosingBrackets(state, index)
    if (b) candidates.push(b)
    for (const p of quotePairs(state, line.from, line.text)) if (p.open < index && index < p.close) candidates.push(p)
    if (candidates.length === 0) return false
    candidates.sort((x, y) => x.close - x.open - (y.close - y.open))
    return select(candidates[0].open + 1, candidates[0].close)
  }
  return false
}
