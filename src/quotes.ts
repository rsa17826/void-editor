import type { EditorView } from "@codemirror/view"

const NEXT: Record<string, string> = { "'": '"', '"': "`", "`": "'" }

export interface Literal {
  /** offsets in the line text of the opening and the closing quote */
  open: number
  close: number
}

/** String literals on one line (a quote is closed by the same quote, backslash escapes the next character). */
export function literalsIn(line: string): Literal[] {
  const out: Literal[] = []
  let i = 0
  while (i < line.length) {
    const q = line[i]
    if (q !== "'" && q !== '"' && q !== "`") {
      i++
      continue
    }
    let j = i + 1
    while (j < line.length && line[j] !== q) j += line[j] === "\\" ? 2 : 1
    if (j < line.length) {
      out.push({ open: i, close: j })
      i = j + 1
    } else i++ // an apostrophe in prose, not a string: skip just this character
  }
  return out
}

/** The edits (offsets in `inner`, which sits between the quotes) that turn a `from` quoted string into a `to` quoted one. */
export function requote(inner: string, from: string, to: string): { at: number; del: number; ins: string }[] {
  const edits: { at: number; del: number; ins: string }[] = []
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (c === "\\" && i + 1 < inner.length) {
      const n = inner[i + 1]
      // an escape the old quote needed and the new one does not
      if (n === from || (from === "`" && n === "$" && inner[i + 2] === "{")) edits.push({ at: i, del: 1, ins: "" })
      i++ // any other escape (including an already escaped new quote) stays as it is
      continue
    }
    if (c === to || (to === "`" && c === "$" && inner[i + 1] === "{")) edits.push({ at: i, del: 0, ins: "\\" })
  }
  return edits
}

/** ^': the string under each cursor goes ' -> " -> ` -> ', re-escaping what is inside. */
export function toggleQuotes(view: EditorView): void {
  if (view.state.readOnly) throw new Error("this file is read-only")
  const doc = view.state.doc
  const changes: { from: number; to: number; insert: string }[] = []
  const done = new Set<number>()
  for (const r of view.state.selection.ranges) {
    const line = doc.lineAt(r.head)
    if (r.from < line.from || r.to > line.to) throw new Error("Quotes: the selection must stay on one line")
    const lit = literalsIn(line.text).find((l) => r.from - line.from >= l.open && r.to - line.from <= l.close + 1)
    if (!lit) throw new Error("Quotes: the cursor is not in a string")
    const start = line.from + lit.open
    if (done.has(start)) continue
    done.add(start)
    const from = line.text[lit.open]
    const to = NEXT[from]
    changes.push({ from: start, to: start + 1, insert: to })
    changes.push({ from: line.from + lit.close, to: line.from + lit.close + 1, insert: to })
    const inner = line.text.slice(lit.open + 1, lit.close)
    for (const e of requote(inner, from, to)) {
      const at = start + 1 + e.at
      changes.push({ from: at, to: at + e.del, insert: e.ins })
    }
  }
  view.dispatch({ changes, userEvent: "input", scrollIntoView: true })
}
