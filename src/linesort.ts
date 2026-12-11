import { EditorSelection, type ChangeSpec, type Text } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

// Natural line sort ("a2" before "a10", numbers compared as numbers). Ported from the VS Code extension "line-sorter".
// Lines touched by a selection are sorted by the part of the line inside the selection; with nothing selected the
// whole file is sorted. Separate (non adjacent) selections are sorted separately.

/**
 * Tokenize a string into alternating string/number chunks so that
 * embedded integers (including negative ones, e.g. "-7") are compared
 * numerically instead of character-by-character.
 *
 * "a10" -> ["a", 10]
 * "-7"  -> [-7]
 * "a2"  -> ["a", 2]
 */
function tokenize(input: string): (string | number)[] {
  // Matches an optional leading '-' directly attached to digits (no space),
  // followed by digits and an optional decimal part.
  const parts = input.split(/(-?\d+(?:\.\d+)?)/g)
  const tokens: (string | number)[] = []
  for (const part of parts) {
    if (part === "") {
      continue
    }
    if (/^-?\d+(?:\.\d+)?$/.test(part)) {
      tokens.push(parseFloat(part))
    } else {
      tokens.push(part)
    }
  }
  return tokens
}

function compareTokens(
  a: (string | number)[],
  b: (string | number)[],
): number {
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const ta = a[i]
    const tb = b[i]

    if (ta === undefined) return -1
    if (tb === undefined) return 1

    if (typeof ta === "number" && typeof tb === "number") {
      if (ta !== tb) return ta - tb
      continue
    }

    // Mixed types or both strings: compare as strings.
    const sa = String(ta)
    const sb = String(tb)
    if (sa !== sb) {
      return sa.localeCompare(sb)
    }
  }
  return 0
}

function naturalCompare(a: string, b: string): number {
  return compareTokens(tokenize(a), tokenize(b))
}
/**
 * Group touched line numbers into contiguous runs. Non-adjacent selections
 * (e.g. lines 1-3 and 5-7, with line 4 untouched) become separate regions
 * that are sorted independently.
 */
function groupIntoRegions(touchedLines: number[]): number[][] {
  const sorted = [...touchedLines].sort((a, b) => a - b)
  const regions: number[][] = []
  let current: number[] = []

  for (const line of sorted) {
    if (
      current.length === 0 ||
      line === current[current.length - 1] + 1
    ) {
      current.push(line)
    } else {
      regions.push(current)
      current = [line]
    }
  }
  if (current.length > 0) {
    regions.push(current)
  }
  return regions
}

interface LineInfo {
  line: number
  fullText: string
  key: string
}

/** The text the selections cover on each touched line (0-based line numbers), used as the sort key. */
function computeLineKeys(doc: Text, ranges: readonly { from: number; to: number; empty: boolean }[]): Map<number, string> {
  const keys = new Map<number, string>()
  for (const sel of ranges) {
    if (sel.empty) continue // a bare cursor selects nothing
    const start = doc.lineAt(sel.from)
    let end = doc.lineAt(sel.to)
    let endChar = sel.to - end.from
    // "Select whole lines" ends at column 0 of the line after the last one; that line is not part of the selection.
    if (endChar === 0 && end.number > start.number) {
      end = doc.line(end.number - 1)
      endChar = end.length
    }
    for (let n = start.number; n <= end.number; n++) {
      const line = doc.line(n)
      const from = n === start.number ? sel.from - line.from : 0
      const to = n === end.number ? endChar : line.length
      const segment = line.text.substring(from, to)
      const existing = keys.get(n - 1)
      keys.set(n - 1, existing !== undefined ? existing + segment : segment)
    }
  }
  return keys
}

/** Sorts the lines of the selection(s) (or the whole file). Returns false when there was nothing to sort. */
export function sortSelectedLines(view: EditorView, descending: boolean): boolean {
  if (view.state.readOnly) throw new Error("this file is read-only")
  const doc = view.state.doc
  const real = view.state.selection.ranges.some((r) => !r.empty)
  const ranges = real ? view.state.selection.ranges : [{ from: 0, to: doc.length, empty: doc.length === 0 }]
  const keys = computeLineKeys(doc, ranges)
  const regions = groupIntoRegions([...keys.keys()])

  const changes: ChangeSpec[] = []
  // original 0-based line -> the 0-based line its text moves to
  const lineMap = new Map<number, number>()
  // 0-based line -> offset in the sorted document of its start, for the lines that moved
  const newStart = new Map<number, number>()
  for (const region of regions) {
    if (region.length < 2) continue // nothing to reorder
    const infos: LineInfo[] = region.map((line) => ({
      line,
      fullText: doc.line(line + 1).text,
      // Trimmed: a selection that starts mid-line (after the indentation) on the first line but at column 0 on the
      // others would otherwise rank by its incidental whitespace instead of the content.
      key: keys.get(line)!.trim(),
    }))
    infos.sort((a, b) => {
      const cmp = naturalCompare(a.key, b.key)
      return descending ? -cmp : cmp
    })
    const firstLine = region[0]
    const lastLine = region[region.length - 1]
    changes.push({ from: doc.line(firstLine + 1).from, to: doc.line(lastLine + 1).to, insert: infos.map((i) => i.fullText).join("\n") })
    let offset = doc.line(firstLine + 1).from
    infos.forEach((info, index) => {
      lineMap.set(info.line, firstLine + index)
      newStart.set(firstLine + index, offset)
      offset += info.fullText.length + 1
    })
  }
  if (changes.length === 0) return false

  const after = view.state.update({ changes }).newDoc
  const clampedPos = (line0: number, ch: number) => {
    const l = after.line(line0 + 1)
    return Math.min(l.from + ch, l.to)
  }
  // A selection that sits on one line stays on the same characters of that line, wherever the line went;
  // every other selection keeps its line and column.
  const selection = EditorSelection.create(
    view.state.selection.ranges.map((r) => {
      const a = doc.lineAt(r.anchor)
      const h = doc.lineAt(r.head)
      const newLine = lineMap.get(a.number - 1)
      if (a.number === h.number && newLine !== undefined && newLine !== a.number - 1) {
        const base = newStart.get(newLine)!
        return EditorSelection.range(base + (r.anchor - a.from), base + (r.head - h.from))
      }
      return EditorSelection.range(clampedPos(a.number - 1, r.anchor - a.from), clampedPos(h.number - 1, r.head - h.from))
    }),
    view.state.selection.mainIndex,
  )
  view.dispatch({ changes, selection, userEvent: "input", scrollIntoView: true })
  return true
}
