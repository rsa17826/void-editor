import { EditorSelection } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

let on = false

export const overtypeOn = (): boolean => on

/** Insert key: typed characters replace the ones after the cursor (never past the end of the line). */
export function toggleOvertype(): boolean {
  on = !on
  // The cursor is drawn by CodeMirror; the class only restyles it (see style.css).
  document.body.classList.toggle("overtype", on)
  return on
}

/** In overtype mode each empty cursor swallows as many characters as are typed; selections are replaced as usual. */
export const overtypeInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (!on || view.composing || from !== to || text.includes("\n")) return false
  const main = view.state.selection.main
  if (!main.empty || main.head !== from) return false
  view.dispatch(
    view.state.changeByRange((r) => {
      if (!r.empty) return { changes: { from: r.from, to: r.to, insert: text }, range: EditorSelection.cursor(r.from + text.length) }
      const end = Math.min(r.head + text.length, view.state.doc.lineAt(r.head).to)
      return { changes: { from: r.head, to: end, insert: text }, range: EditorSelection.cursor(r.head + text.length) }
    }),
    { userEvent: "input.type", scrollIntoView: true },
  )
  return true
})
