import { EditorSelection } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

/** Words of an identifier or phrase: split at separators, at lower->Upper ("fooBar") and at acronym ends ("HTTPServer"). */
export function words(s: string): string[] {
  return s
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== "")
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()

/** Cases that only change letters and keep everything else (spaces, punctuation, line breaks) where it is. */
const inPlace: Record<string, (s: string) => string> = {
  lower: (s) => s.toLowerCase(),
  upper: (s) => s.toUpperCase(),
  title: (s) => s.toLowerCase().replace(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu, (w) => w.charAt(0).toUpperCase() + w.slice(1)),
  sentence: (s) => s.toLowerCase().replace(/(^|[.!?]\s+|\n\s*)(\p{L})/gu, (_, pre: string, c: string) => pre + c.toUpperCase()),
  swap: (s) => [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join(""),
}

/** Cases that rebuild an identifier from its words. Applied to each line, leaving the indentation alone. */
const identifier: Record<string, (w: string[]) => string> = {
  camel: (w) => w.map((x, i) => (i === 0 ? x.toLowerCase() : cap(x))).join(""),
  pascal: (w) => w.map(cap).join(""),
  snake: (w) => w.map((x) => x.toLowerCase()).join("_"),
  constant: (w) => w.map((x) => x.toUpperCase()).join("_"),
  kebab: (w) => w.map((x) => x.toLowerCase()).join("-"),
  train: (w) => w.map(cap).join("-"),
  dot: (w) => w.map((x) => x.toLowerCase()).join("."),
  path: (w) => w.map((x) => x.toLowerCase()).join("/"),
}

export const CASES: { id: string; label: string }[] = [
  { id: "lower", label: "lowercase" },
  { id: "upper", label: "UPPERCASE" },
  { id: "title", label: "Title Case" },
  { id: "sentence", label: "Sentence case" },
  { id: "swap", label: "sWAP cASE" },
  { id: "camel", label: "camelCase" },
  { id: "pascal", label: "PascalCase" },
  { id: "snake", label: "snake_case" },
  { id: "constant", label: "CONSTANT_CASE" },
  { id: "kebab", label: "kebab-case" },
  { id: "train", label: "Train-Case" },
  { id: "dot", label: "dot.case" },
  { id: "path", label: "path/case" },
]

export function convertCase(id: string, text: string): string {
  if (inPlace[id]) return inPlace[id](text)
  const build = identifier[id]
  if (!build) throw new Error(`unknown case "${id}"`)
  return text
    .split("\n")
    .map((line) => {
      const indent = /^\s*/.exec(line)![0]
      const rest = line.slice(indent.length)
      return rest === "" ? line : indent + build(words(rest))
    })
    .join("\n")
}

const IDENT_CHAR = /[\p{L}\p{N}_-]/u

/** Converts the selection(s), or the identifier under each cursor; the converted text ends up selected. */
export function changeCase(view: EditorView, id: string): void {
  if (view.state.readOnly) throw new Error("this file is read-only")
  const doc = view.state.doc
  const ranges = view.state.selection.ranges.map((r) => {
    if (!r.empty) return r
    let from = r.head
    let to = r.head
    while (from > 0 && IDENT_CHAR.test(doc.sliceString(from - 1, from))) from--
    while (to < doc.length && IDENT_CHAR.test(doc.sliceString(to, to + 1))) to++
    return EditorSelection.range(from, to)
  })
  if (ranges.every((r) => r.empty)) throw new Error("Case: put the cursor on a word or select some text")
  const edits = ranges
    .filter((r) => !r.empty)
    .map((r) => ({ from: r.from, to: r.to, insert: convertCase(id, doc.sliceString(r.from, r.to)) }))
  let delta = 0
  const after = edits.map((e) => {
    const r = EditorSelection.range(e.from + delta, e.from + delta + e.insert.length)
    delta += e.insert.length - (e.to - e.from)
    return r
  })
  view.dispatch({ changes: edits, selection: EditorSelection.create(after), userEvent: "input", scrollIntoView: true })
}
