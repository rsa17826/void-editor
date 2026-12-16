import { forEachDiagnostic } from "@codemirror/lint"
import type { EditorView } from "@codemirror/view"

/**
 * Selects the next diagnostic of exactly one severity after the selection (wrapping around), like F8 does for any severity.
 * False (and nothing selected) when the file has none of that severity.
 */
export function nextDiagnosticOfSeverity(view: EditorView, severity: "error" | "warning" | "info"): boolean {
  const found: { from: number; to: number }[] = []
  forEachDiagnostic(view.state, (d, from, to) => {
    if (d.severity === severity) found.push({ from, to })
  })
  if (found.length === 0) return false
  found.sort((a, b) => a.from - b.from || a.to - b.to)
  const sel = view.state.selection.main
  const next = found.find((d) => d.to > sel.to) ?? found[0]
  view.dispatch({ selection: { anchor: next.from, head: next.to }, scrollIntoView: true })
  return true
}
