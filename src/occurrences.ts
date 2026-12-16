import { EditorSelection, type EditorState, type SelectionRange } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { SearchQuery, getSearchQuery } from "@codemirror/search"

// ^e (next occurrence) and ^+l (all occurrences). They match the way the find box does: its "match case" (Alt+C)
// and "whole word" (Alt+W) switches decide whether `Foo` also finds `foo`, and whether `foo` also finds `foobar`.

const MAX_ALL = 1000

/** A cursor over the matches of the literal `text`, using the find box's case and whole word switches. */
function matches(state: EditorState, text: string, from?: number, to?: number) {
  const { caseSensitive, wholeWord } = getSearchQuery(state)
  return new SearchQuery({ search: text, caseSensitive, wholeWord, literal: true }).getCursor(state, from, to)
}

const sameText = (state: EditorState, a: string, b: string) => (getSearchQuery(state).caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase())

/** Every cursor becomes the word around it (a cursor that is not on a word stays). Null when nothing changes. */
function wordsAtCursors(state: EditorState): EditorSelection | null {
  const sel = EditorSelection.create(
    state.selection.ranges.map((r) => state.wordAt(r.head) ?? EditorSelection.cursor(r.head)),
    state.selection.mainIndex,
  )
  return sel.eq(state.selection) ? null : sel
}

/** The text all selected ranges hold; null when they hold different text (as far as the find box's case switch says). */
function commonText(state: EditorState, ranges: readonly SelectionRange[]): string | null {
  const text = state.sliceDoc(ranges[0].from, ranges[0].to)
  return ranges.every((r) => sameText(state, state.sliceDoc(r.from, r.to), text)) ? text : null
}

/** The first match after the last selected range, wrapping around to the start of the document. Null when there is none. */
function findNext(state: EditorState, text: string): { from: number; to: number } | null {
  const { ranges } = state.selection
  const last = ranges[ranges.length - 1]
  const first = matches(state, text, last.to).next()
  if (!first.done) return first.value
  const before = matches(state, text, 0, Math.max(0, last.from - 1))
  for (let m = before.next(); !m.done; m = before.next()) {
    if (!ranges.some((r) => r.from === m.value.from)) return m.value
  }
  return null
}

/** ^e: with a cursor select the word it is in; with a selection add the next occurrence of it (and make it the main one). */
export function selectNextOccurrence(view: EditorView): boolean {
  const state = view.state
  const { ranges } = state.selection
  if (ranges.some((r) => r.empty)) {
    const sel = wordsAtCursors(state)
    if (sel === null) return false
    view.dispatch({ selection: sel, userEvent: "select.search" })
    return true
  }
  const text = commonText(state, ranges)
  if (text === null) return false
  const next = findNext(state, text)
  if (next === null) return false
  view.dispatch({
    selection: EditorSelection.create([...ranges, EditorSelection.range(next.from, next.to)], ranges.length),
    effects: EditorView.scrollIntoView(next.to),
    userEvent: "select.search",
  })
  return true
}

/**
 * ^+l: select every occurrence of the selected text. With nothing selected it first takes the word around the cursor, so
 * it does in one key what ^e then ^+l did.
 */
export function selectAllOccurrences(view: EditorView): boolean {
  const state = view.state
  let sel = state.selection
  if (sel.ranges.some((r) => r.empty)) {
    const words = wordsAtCursors(state)
    if (words === null) return false
    sel = words
    if (sel.ranges.length > 1) {
      view.dispatch({ selection: sel, userEvent: "select.search" })
      return true
    }
  }
  if (sel.ranges.length > 1 || sel.main.empty) return false
  const { from, to } = sel.main
  const found: SelectionRange[] = []
  let main = 0
  const cur = matches(state, state.sliceDoc(from, to))
  for (let m = cur.next(); !m.done; m = cur.next()) {
    if (found.length >= MAX_ALL) throw new Error(`Select all occurrences: more than ${MAX_ALL} matches, nothing selected`)
    if (m.value.from === from) main = found.length
    found.push(EditorSelection.range(m.value.from, m.value.to))
  }
  view.dispatch({ selection: EditorSelection.create(found, main), userEvent: "select.search" })
  return true
}
