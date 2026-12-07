import { type Extension, type Range, StateEffect } from "@codemirror/state"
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
  constructor(
    readonly text: string,
    readonly cls: string,
  ) {
    super()
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.cls === this.cls
  }
  toDOM() {
    const el = document.createElement("span")
    el.className = this.cls
    el.textContent = this.text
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

/** True if a rebuild is needed after this update. */
export function needsRebuild(u: ViewUpdate): boolean {
  return (
    u.docChanged ||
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
        Decoration.replace({ widget: new TextWidget(r.text, "textreplace-text") }).range(line.from + r.from, line.from + r.to),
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
