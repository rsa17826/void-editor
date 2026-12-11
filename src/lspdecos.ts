import { type Text, Prec, StateEffect, StateField } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view"

// State that comes from the language server: semantic colours, diagnostics, and dimmed unused code.
// Everything is stored as offsets in this state's document and mapped through every edit, so it can never
// point outside the text, and a publish that arrives late only replaces it once it is known to be current.

export interface LspDiag {
  from: number
  to: number
  /** 1 error, 2 warning, 3 info, 4 hint */
  severity: 1 | 2 | 3 | 4
  message: string
  source?: string
  /** 1 = unnecessary (unused code), 2 = deprecated */
  tags?: number[]
  /** The language server (its id) the diagnostic is from; each server's set is replaced on its own. */
  server: string
}

export interface LspDecos {
  sem: DecorationSet
  dim: DecorationSet
  diags: LspDiag[]
}

export const setSemantic = StateEffect.define<DecorationSet>()
export const setDiags = StateEffect.define<{ server: string; diags: LspDiag[] }>()

export const isUnused = (d: { tags?: number[]; message: string }) =>
  d.tags?.includes(1) || /declared and not used|imported and not used/.test(d.message)

const dimMark = Decoration.mark({ class: "lsp-unused" })
const buildDim = (diags: LspDiag[]) =>
  Decoration.set(diags.filter(isUnused).map((d) => dimMark.range(d.from, d.to)), true)

export const lspDecoField = StateField.define<LspDecos>({
  create: () => ({ sem: Decoration.none, dim: Decoration.none, diags: [] }),
  update(v, tr) {
    let { sem, dim, diags } = v
    let diagsChanged = false
    if (tr.docChanged) {
      sem = sem.map(tr.changes)
      diags = diags.flatMap((d) => {
        if (d.from === d.to) {
          const p = tr.changes.mapPos(d.from, 1)
          return [{ ...d, from: p, to: p }]
        }
        const from = tr.changes.mapPos(d.from, 1)
        const to = tr.changes.mapPos(d.to, -1)
        return from < to ? [{ ...d, from, to }] : [] // the text it was about is gone
      })
      diagsChanged = true
    }
    for (const e of tr.effects) {
      if (e.is(setSemantic)) sem = e.value
      else if (e.is(setDiags)) {
        const { server, diags: fresh } = e.value
        diags = [...diags.filter((d) => d.server !== server), ...fresh].sort((a, b) => a.from - b.from)
        diagsChanged = true
      }
    }
    if (diagsChanged) dim = buildDim(diags)
    return sem === v.sem && dim === v.dim && diags === v.diags ? v : { sem, dim, diags }
  },
  provide: (f) => [
    // The syntax highlighter is Prec.high and a higher-precedence mark becomes the inner element, whose colour wins.
    // Below it the semantic colour would only show where no syntax style applies (i.e. on the text overlay widgets).
    Prec.highest(EditorView.decorations.from(f, (v) => v.sem)),
    EditorView.decorations.from(f, (v) => v.dim),
  ],
})

/** Offset of an LSP position; a column past the end of the line means the end of the line (as the spec says). */
export function lspOffset(doc: Text, pos: { line: number; character: number }): number {
  const line = doc.line(Math.min(pos.line, doc.lines - 1) + 1)
  return line.from + Math.min(pos.character, line.length)
}
