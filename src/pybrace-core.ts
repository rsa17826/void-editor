// Pure port of the pybrace logic (no editor API), so it can be unit tested.

export const DEFAULT_COLORS = [
  "#e06c75",
  "#61afef",
  "#98c379",
  "#c678dd",
  "#d19a66",
  "#56b6c2",
]

/** A colon that opens a block; shown as "{ ". Lines and columns are 0-based. */
export interface OpenBrace {
  line: number
  col: number
  depth: number
}

/**
 * A virtual "}" closing a block.
 * - "indent": drawn at column `col` of a code line with the block's indent
 * - "start": drawn at the start of the line, pushed right by `indent` columns
 * - "end": drawn at the end of the last line, pushed right by `indent` columns
 */
export interface CloseBrace {
  line: number
  col: number
  kind: "indent" | "start" | "end"
  indent: number
  depth: number
  order: number
}

interface StackFrame {
  indent: number
  line: number
  lastBodyLine: number
  depth: number
}

function stripTrailingComment(s: string): string {
  const idx = s.indexOf("#")
  return idx === -1 ? s : s.slice(0, idx).trim()
}

function indentOf(text: string): number {
  return text.length - text.trimStart().length
}

export function analyze(lines: string[]): {
  opens: OpenBrace[]
  closes: CloseBrace[]
} {
  const opens: OpenBrace[] = []
  const closes: CloseBrace[] = []
  const stack: StackFrame[] = []
  let order = 0

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue

    const indent = indentOf(text)

    let lineUseCount = 0
    let lastUsedLine = 0
    while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
      const frame = stack.pop()!
      let l = frame.lastBodyLine + 1
      if (l === lastUsedLine) {
        l += ++lineUseCount
      } else {
        lineUseCount = 0
      }
      lastUsedLine = frame.lastBodyLine + 1
      if (l > i) {
        throw new Error(
          `pybrace: close line ${l + 1} past dedent line ${i + 1} (block opened on line ${frame.line + 1})`,
        )
      }
      const closeText = lines[l]
      const closeTrimmed = closeText.trim()
      if (closeTrimmed.length > 0 && indentOf(closeText) === frame.indent) {
        closes.push({
          line: l,
          col: frame.indent,
          kind: "indent",
          indent: frame.indent,
          depth: frame.depth,
          order: order++,
        })
      } else {
        closes.push({
          line: l,
          col: 0,
          kind: "start",
          indent: frame.indent,
          depth: frame.depth,
          order: order++,
        })
      }
    }

    for (const frame of stack) frame.lastBodyLine = i

    if (stripTrailingComment(trimmed).endsWith(":")) {
      const depth = stack.length
      opens.push({ line: i, col: text.lastIndexOf(":"), depth })
      stack.push({ indent, line: i, lastBodyLine: i, depth })
    }
  }

  let lineUseCount = 0
  let lastUsedLine = 0
  while (stack.length > 0) {
    const frame = stack.pop()!
    let l = frame.lastBodyLine + 1
    if (l === lastUsedLine) {
      l += ++lineUseCount
    } else {
      lineUseCount = 0
    }
    lastUsedLine = frame.lastBodyLine + 1
    const target = Math.min(l, lines.length - 1)
    closes.push({
      line: target,
      col: lines[target].length,
      kind: "end",
      indent: frame.indent,
      depth: frame.depth,
      order: order++,
    })
  }

  return { opens, closes }
}

/** Blank lines to insert before line `line` so every closed block gets its own "}" line. */
export interface FormatEdit {
  line: number
  newlines: number
}

export function formatEdits(lines: string[]): FormatEdit[] {
  const edits: FormatEdit[] = []
  const lineCount = lines.length
  const stack: { indent: number; lastBodyLine: number }[] = []

  for (let i = 0; i < lineCount; i++) {
    const text = lines[i]
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue

    const indent = indentOf(text)

    let popCount = 0
    let lastBodyLine = -1
    while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
      const frame = stack.pop()!
      popCount++
      lastBodyLine = frame.lastBodyLine
    }

    if (popCount > 0 && lastBodyLine !== -1) {
      const target = lastBodyLine + 1
      if (target < lineCount) {
        let nextTrimmed = lines[target].trim()
        let existingEmpty = 0
        for (let j = lastBodyLine + 1; j < lineCount; j++) {
          if (lines[j].trim().length === 0) {
            existingEmpty++
          } else {
            nextTrimmed = lines[j].trim()
            break
          }
        }
        let pc = popCount
        if (nextTrimmed === "else:" || nextTrimmed.startsWith("elif ")) pc -= 1
        const needed = pc - existingEmpty
        if (needed > 0) edits.push({ line: target, newlines: needed })
      }
    }

    for (const frame of stack) frame.lastBodyLine = i

    if (stripTrailingComment(trimmed).endsWith(":")) {
      stack.push({ indent, lastBodyLine: i })
    }
  }

  let popCount = 0
  let lastBodyLine = -1
  while (stack.length > 0) {
    const frame = stack.pop()!
    popCount++
    lastBodyLine = frame.lastBodyLine
  }
  if (popCount > 0 && lastBodyLine !== -1) {
    const target = lastBodyLine + 1
    if (target < lineCount) {
      let existingEmpty = 0
      for (let j = lastBodyLine + 1; j < lineCount; j++) {
        if (lines[j].trim().length === 0) existingEmpty++
        else break
      }
      const needed = popCount - existingEmpty
      if (needed > 0) edits.push({ line: target, newlines: needed })
    }
  }

  return edits
}

/** Apply `formatEdits` to a whole text and return the result. */
export function padBlankLines(text: string): string {
  const lines = text.split("\n")
  const out: string[] = []
  const byLine = new Map(formatEdits(lines).map((e) => [e.line, e.newlines]))
  lines.forEach((l, i) => {
    const n = byLine.get(i)
    if (n) for (let k = 0; k < n; k++) out.push("")
    out.push(l)
  })
  return out.join("\n")
}
