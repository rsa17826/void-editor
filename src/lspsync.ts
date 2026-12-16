import type { ChangeSet, Text } from "@codemirror/state"
import type { LspRange } from "./lsp.ts"

/** One entry of `contentChanges` in textDocument/didChange: `range` of the text before this change is replaced by `text`. */
export interface LspContentChange {
  range: LspRange
  text: string
}

/**
 * The incremental didChange events for `changes`, which were made to `oldDoc`. LSP applies the events one after the
 * other, each to the text the one before left, so they are listed from the end of the document backwards: a change
 * never moves the text in front of it, and every range can be read from the old document.
 */
export function contentChanges(oldDoc: Text, changes: ChangeSet): LspContentChange[] {
  const pos = (offset: number) => {
    const line = oldDoc.lineAt(offset)
    return { line: line.number - 1, character: offset - line.from }
  }
  const out: LspContentChange[] = []
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    out.push({ range: { start: pos(fromA), end: pos(toA) }, text: inserted.toString() })
  })
  return out.reverse()
}
