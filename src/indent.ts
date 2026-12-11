import { indentUnit } from "@codemirror/language"
import { EditorState } from "@codemirror/state"

/** File extension -> indent: n > 0 is n spaces, n < 0 is a tab character shown n wide. "*" is every other extension. */
export type IndentTable = Record<string, number>

/** The extension the indent table is looked up by; a buffer without a path is treated as python, like the language is. */
export function extOf(path: string | null): string {
  if (path === null) return "py"
  return path.includes(".") ? path.split(".").pop()!.toLowerCase() : ""
}

/** Throws a readable error for an indent table that cannot be used. */
export function checkIndentTable(table: IndentTable): void {
  if (table["*"] === undefined) throw new Error(`settings "indent" needs a "*" entry for the extensions not listed`)
  for (const [ext, n] of Object.entries(table)) {
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 16) {
      throw new Error(`settings "indent": ${JSON.stringify(ext)} is ${JSON.stringify(n)}; use 1..16 for spaces or -1..-16 for a tab shown that wide`)
    }
  }
}

/** Extensions that share the indent of another one unless they have their own entry. */
const SAME_AS: Record<string, string> = { jsonc: "json" }

export function indentFor(table: IndentTable, path: string | null): number {
  const ext = extOf(path)
  return table[ext] ?? table[SAME_AS[ext]] ?? table["*"]
}

/** What Tab / Shift+Tab / ^] / ^[ and auto indent use, and how wide a tab character is drawn. */
export function indentExtension(table: IndentTable, path: string | null) {
  const n = indentFor(table, path)
  return [indentUnit.of(n < 0 ? "\t" : " ".repeat(n)), EditorState.tabSize.of(Math.abs(n))]
}
