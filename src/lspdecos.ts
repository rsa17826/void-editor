import { StateEffect, StateField } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view"

// Decorations that come from the language server: semantic colours and dimmed unused code.
export interface LspDecos {
  sem: DecorationSet
  dim: DecorationSet
}
export const setSemantic = StateEffect.define<DecorationSet>()
export const setDim = StateEffect.define<DecorationSet>()
export const lspDecoField = StateField.define<LspDecos>({
  create: () => ({ sem: Decoration.none, dim: Decoration.none }),
  update(v, tr) {
    let { sem, dim } = v
    if (tr.docChanged) {
      sem = sem.map(tr.changes)
      dim = dim.map(tr.changes)
    }
    for (const e of tr.effects) {
      if (e.is(setSemantic)) sem = e.value
      else if (e.is(setDim)) dim = e.value
    }
    return sem === v.sem && dim === v.dim ? v : { sem, dim }
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.sem), EditorView.decorations.from(f, (v) => v.dim)],
})

