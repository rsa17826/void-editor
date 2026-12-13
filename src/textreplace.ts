import { type Extension, type Range, StateEffect } from "@codemirror/state"
import { syntaxTree } from "@codemirror/language"
import { highlightTree } from "@lezer/highlight"
import { voidHighlight } from "./theme.ts"
import { lspDecoField } from "./lspdecos.ts"
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view"

// Port of the textreplace extension: textreplace.json maps literal text to what is shown instead.
// Only the display changes; the document is untouched.

/** Ask every view to rebuild its decorations (after textreplace.json or owoify settings changed). */
export const refreshDecorations = StateEffect.define<null>()

let entries: { key: string; value: string }[] = []

/** Replace the active key -> value map. Longer keys are tried first so they win on overlap. */
export function setTextReplace(map: Record<string, unknown>): void {
  const next: { key: string; value: string }[] = []
  for (const [key, value] of Object.entries(map)) {
    if (key === "") throw new Error("textreplace.json: empty keys are not allowed")
    if (key.includes("\n")) throw new Error(`textreplace.json: key ${JSON.stringify(key)} contains a newline`)
    if (typeof value !== "string") {
      throw new Error(`textreplace.json: value of ${JSON.stringify(key)} must be a string, got ${typeof value}`)
    }
    next.push({ key, value })
  }
  next.sort((a, b) => b.key.length - a.key.length)
  entries = next
}

export interface Replacement {
  from: number
  to: number
  text: string
}

/** Replacements inside one line of text (offsets relative to the line), sorted by position. */
export function replacementsIn(line: string): Replacement[] {
  if (entries.length === 0) return []
  const taken = new Uint8Array(line.length)
  const out: Replacement[] = []
  for (const { key, value } of entries) {
    for (let at = line.indexOf(key); at !== -1; at = line.indexOf(key, at + 1)) {
      let free = true
      for (let i = at; i < at + key.length; i++) {
        if (taken[i]) {
          free = false
          break
        }
      }
      if (!free) continue
      taken.fill(1, at, at + key.length)
      out.push({ from: at, to: at + key.length, text: value })
    }
  }
  return out.sort((a, b) => a.from - b.from)
}

export class TextWidget extends WidgetType {
  /**
   * `cls` styles the whole overlay (including the syntax colour); `semanticCls` is the language server's class for the
   * replaced text. Like the semantic mark around real text it sits inside, so its colour wins where it has one, and
   * where the server has no colour for the token (a keyword, say) the syntax colour shows through.
   */
  constructor(
    readonly text: string,
    readonly cls: string,
    readonly semanticCls: string = "",
  ) {
    super()
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.cls === this.cls && other.semanticCls === this.semanticCls
  }
  /** The overlay stands in for text, so the editor handles clicks on it like clicks on the text itself. */
  ignoreEvent() {
    return false
  }
  toDOM() {
    const el = document.createElement("span")
    el.className = this.cls
    if (this.semanticCls === "") el.textContent = this.text
    else {
      const inner = document.createElement("span")
      inner.className = this.semanticCls
      inner.textContent = this.text
      el.append(inner)
    }
    return el
  }
}

/** Line numbers (1-based) of the lines in the visible ranges, each once. */
export function visibleLines(view: EditorView): number[] {
  const doc = view.state.doc
  const out: number[] = []
  let last = 0
  for (const { from, to } of view.visibleRanges) {
    for (let n = Math.max(doc.lineAt(from).number, last + 1); n <= doc.lineAt(to).number; n++) {
      out.push(n)
      last = n
    }
  }
  return out
}

/** Syntax-highlight class at `pos`, so a widget standing in for text keeps that text's colour. */
export function highlightClassAt(view: EditorView, pos: number): string {
  let cls = ""
  const end = Math.min(pos + 1, view.state.doc.length)
  highlightTree(syntaxTree(view.state), voidHighlight, (from, to, c) => {
    if (from <= pos && pos < to) cls = c
  }, pos, end)
  return cls
}

/** The language server's semantic class for the text at `from` ("" when it has none), for TextWidget's `semanticCls`. */
export function widgetSemanticClass(view: EditorView, from: number): string {
  let semantic = ""
  view.state.field(lspDecoField).sem.between(from, from, (a, b, d) => {
    if (a <= from && from < b) semantic = d.spec.class
  })
  return semantic
}

/** CSS classes for a widget replacing doc[from, to]: base + syntax colour + selection-match highlight. */
export function widgetClass(view: EditorView, from: number, to: number, base: string): string {
  // Keep the replaced text's look: the syntax colour here (the semantic one goes on an inner element, see TextWidget); dimmed if unused.
  const { dim } = view.state.field(lspDecoField)
  let unused = false
  dim.between(from, Math.max(to, from + 1), () => {
    unused = true
    return false
  })
  let cls = `${base} ${highlightClassAt(view, from)}${unused ? " lsp-unused" : ""}`
  const sel = view.state.selection.main
  if (!sel.empty && (to <= sel.from || from >= sel.to)) {
    const selected = view.state.sliceDoc(sel.from, sel.to)
    if (!selected.includes("\n") && view.state.sliceDoc(from, to) === selected) cls += " cm-selectionMatch"
  }
  return cls
}

/** True if a rebuild is needed after this update. */
export function needsRebuild(u: ViewUpdate): boolean {
  return (
    u.docChanged ||
    u.selectionSet ||
    syntaxTree(u.state) !== syntaxTree(u.startState) ||
    u.state.field(lspDecoField) !== u.startState.field(lspDecoField) ||
    u.viewportChanged ||
    u.startState.doc !== u.state.doc ||
    u.transactions.some((t) => t.effects.some((e) => e.is(refreshDecorations)))
  )
}

function build(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = []
  for (const n of visibleLines(view)) {
    const line = view.state.doc.line(n)
    for (const r of replacementsIn(line.text)) {
      ranges.push(
        Decoration.replace({ widget: new TextWidget(r.text, widgetClass(view, line.from + r.from, line.from + r.to, "textreplace-text"), widgetSemanticClass(view, line.from + r.from)) }).range(line.from + r.from, line.from + r.to),
      )
    }
  }
  return Decoration.set(ranges, true)
}

export const textReplaceExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (needsRebuild(u)) this.decorations = build(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)
