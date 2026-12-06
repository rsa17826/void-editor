import { StateField, type Extension, type Range } from "@codemirror/state"
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view"
import {
  analyze,
  DEFAULT_COLORS,
  formatEdits,
  type CloseBrace,
} from "./pybrace-core.ts"

class OpenWidget extends WidgetType {
  constructor(readonly color: string) {
    super()
  }
  eq(other: OpenWidget) {
    return other.color === this.color
  }
  toDOM() {
    const el = document.createElement("span")
    el.className = "pybrace-open"
    el.style.color = this.color
    el.textContent = "{ "
    return el
  }
}

class CloseWidget extends WidgetType {
  constructor(
    readonly color: string,
    readonly indent: number,
    readonly pushed: boolean,
  ) {
    super()
  }
  eq(other: CloseWidget) {
    return (
      other.color === this.color &&
      other.indent === this.indent &&
      other.pushed === this.pushed
    )
  }
  toDOM() {
    const el = document.createElement("span")
    el.className = "pybrace-close"
    el.style.color = this.color
    if (this.pushed) el.style.marginLeft = `${this.indent}ch`
    el.textContent = "} "
    return el
  }
}

const hidden = Decoration.mark({ class: "pybrace-hidden-colon" })

interface PybraceValue {
  decos: DecorationSet
  error: string | null
}

function build(lines: string[], colors: string[]): PybraceValue {
  try {
    const { opens, closes } = analyze(lines)
    return { decos: toDecorations(lines, opens, closes, colors), error: null }
  } catch (e) {
    return { decos: Decoration.none, error: (e as Error).message }
  }
}

function toDecorations(
  lines: string[],
  opens: ReturnType<typeof analyze>["opens"],
  closes: CloseBrace[],
  colors: string[],
): DecorationSet {
  // Absolute offset of the start of each line.
  const starts: number[] = []
  let off = 0
  for (const l of lines) {
    starts.push(off)
    off += l.length + 1
  }

  const ranges: Range<Decoration>[] = []
  for (const o of opens) {
    const from = starts[o.line] + o.col
    const color = colors[o.depth % colors.length]
    ranges.push(hidden.range(from, from + 1))
    ranges.push(
      Decoration.widget({ widget: new OpenWidget(color), side: 1 }).range(
        from + 1,
      ),
    )
  }
  for (const c of closes) {
    const pos = starts[c.line] + c.col
    const color = colors[c.depth % colors.length]
    const pushed = c.kind !== "indent"
    // Distinct sides keep several closes on one spot in pop order.
    const side = c.kind === "end" ? 1 + c.order : -1000 + c.order
    ranges.push(
      Decoration.widget({
        widget: new CloseWidget(color, c.indent, pushed),
        side,
      }).range(pos),
    )
  }
  return Decoration.set(ranges, true)
}

export const pybraceField = StateField.define<PybraceValue>({
  create(state) {
    return build(state.doc.toString().split("\n"), DEFAULT_COLORS)
  },
  update(value, tr) {
    if (!tr.docChanged) return value
    return build(tr.newDoc.toString().split("\n"), DEFAULT_COLORS)
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
})

export const pybraceExtension: Extension = [pybraceField]

/** Error from the last analysis, or null. */
export function pybraceError(view: EditorView): string | null {
  return view.state.field(pybraceField).error
}

/** Insert the blank lines pybrace needs so each closing brace has its own line. */
export function formatPython(view: EditorView): boolean {
  const doc = view.state.doc
  const edits = formatEdits(doc.toString().split("\n"))
  if (edits.length === 0) return true
  view.dispatch({
    changes: edits.map((e) => ({
      from: doc.line(e.line + 1).from,
      insert: "\n".repeat(e.newlines),
    })),
    userEvent: "input.format",
  })
  return true
}
